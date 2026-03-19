/ ─── PDF LOGIC ───
let CONCURRENCY = 3;
let pdfDoc=null,results=[],stopFlag=false;
const dropZone=$('dropZone'),pdfInput=$('pdfInput');
dropZone.addEventListener('dragover',e=>{e.preventDefault();dropZone.classList.add('drag-over')});
dropZone.addEventListener('dragleave',()=>dropZone.classList.remove('drag-over'));
dropZone.addEventListener('drop',e=>{e.preventDefault();dropZone.classList.remove('drag-over');if(e.dataTransfer.files[0])loadPDF(e.dataTransfer.files[0])});
pdfInput.addEventListener('change',e=>{if(e.target.files[0])loadPDF(e.target.files[0])});

async function loadPDF(file){
  if(!file.name.endsWith('.pdf')){alert('กรุณาเลือกไฟล์ .pdf เท่านั้น');return}
  log(`📄 โหลดไฟล์: ${file.name}`,'info');
  pdfDoc=await pdfjsLib.getDocument(await file.arrayBuffer()).promise;
  $('fileName').textContent=file.name;$('filePages').textContent=`${pdfDoc.numPages} หน้า`;
  $('fileInfo').classList.add('show');$('processBtn').disabled=false;
  log(`✅ โหลดสำเร็จ ${pdfDoc.numPages} หน้า`,'ok');
}

function parseRange(s,max){
  if(!s||!s.trim())return Array.from({length:max},(_,i)=>i+1);
  const p=new Set();
  s.split(',').forEach(part=>{const m=part.trim().match(/^(\d+)(?:-(\d+))?$/);if(m){const a=+m[1],b=m[2]?+m[2]:a;for(let i=Math.min(a,b);i<=Math.min(Math.max(a,b),max);i++)p.add(i)}});
  return [...p].sort((a,b)=>a-b);
}

// ── Render page to full canvas (kept in memory for cropping) ──
async function renderPage(n, scale=2.4){
  const pg=await pdfDoc.getPage(n),vp=pg.getViewport({scale});
  const cv=document.createElement('canvas');cv.width=vp.width;cv.height=vp.height;
  await pg.render({canvasContext:cv.getContext('2d'),viewport:vp}).promise;
  return cv;
}

// full page → JPEG base64
function canvasToB64(cv,q=0.92){return cv.toDataURL('image/jpeg',q).split(',')[1]}

// ── Validation ──
function validateSerial(serial, model){
  if(!serial) return false;
  const s=serial.toUpperCase().replace(/\s/g,'');
  if(model&&model.includes('M430'))    return /^CNB[A-Z]{2}[A-Z0-9]{5}$/.test(s);
  if(model&&model.includes('M406'))    return /^PHCBG[A-Z0-9]{5}$/.test(s);
  if(model&&model.includes('4003'))    return /^VNM[A-Z0-9]{7}$/.test(s);
  if(model&&model.includes('4103'))    return /^CNCHT[A-Z0-9]{5}$/.test(s);
  // Auto-detect by prefix
  return /^(PHCBG[A-Z0-9]{5}|CNB[A-Z]{2}[A-Z0-9]{5}|VNM[A-Z0-9]{7}|CNCHT[A-Z0-9]{5})$/.test(s);
}

function cleanSerial(s){
  s=(s||'').toUpperCase().trim();
  return (s.startsWith('PRODUCT')||s.length>12||s.includes(' '))?'':s;
}
function normalizeModel(m){
  if(!m) return '';
  if(/M430/i.test(m))  return 'HP LaserJet MFP M430';
  if(/M406/i.test(m))  return 'HP LaserJet M406';
  if(/4103/i.test(m))  return 'HP LaserJet Pro 4103fdn';
  if(/4003/i.test(m))  return 'HP LaserJet Pro 4003dn';
  if(/455/i.test(m))   return 'HP Color LaserJet M455dn';
  if(/454/i.test(m))   return 'HP Color Pro M454dn';
  return m;
}

// sleep helper
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

// ── Crop helpers ──
function cropArea(cv, yStart, yEnd, zoomScale=2.2){
  const top=Math.floor(cv.height*yStart);
  const h=Math.floor(cv.height*(yEnd-yStart));
  const out=document.createElement('canvas');
  out.width=Math.floor(cv.width*zoomScale);
  out.height=Math.floor(h*zoomScale);
  const ctx=out.getContext('2d');
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  ctx.drawImage(cv,0,top,cv.width,h,0,0,out.width,out.height);
  return canvasToB64(out,0.96);
}
// top 22% = Device Info (serial)
const cropSerial = cv => cropArea(cv,0,0.22,2.5);
// 22%-75% = Impressions tables + Equivalent Impressions (numbers)
const cropNumbers = cv => cropArea(cv,0.20,0.78,2.2);

// ── Validate numbers: grandTotal must be sane ──
function validateNumbers(a5,gt,model){
  if(gt<=0) return false;
  if(gt < a5*0.5) return false;
  // 4003/4103: a5 always 0, gt can be small
  const is4k=model&&(model.includes('4003')||model.includes('4103'));
  if(!is4k && a5>0 && a5<=5 && gt>500) return false; // likely read 0.5 Units instead of Total
  return true;
}

async function callAPI(b64, prompt, maxTok, attempt=0){
  const MAX=6;
  const res=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      model:'claude-sonnet-4-20250514', max_tokens:maxTok,
      system:'Return ONLY a valid JSON object. No preamble, no backticks, no explanation.',
      messages:[{role:'user',content:[
        {type:'image',source:{type:'base64',media_type:'image/jpeg',data:b64}},
        {type:'text',text:prompt}
      ]}]
    })
  });
  if(res.status===429){
    if(attempt>=MAX) throw new Error('Rate limit');
    const ra=parseInt(res.headers.get('retry-after')||'0');
    const w=ra>0?ra*1000:Math.min(1500*(2**attempt)+Math.random()*400,25000);
    log(`⏳ Rate limit — รอ ${(w/1000).toFixed(1)}s...`,'info');
    await sleep(w); return callAPI(b64,prompt,maxTok,attempt+1);
  }
  if(res.status>=500){
    if(attempt>=3) throw new Error(`Server ${res.status}`);
    await sleep(2500*(attempt+1)); return callAPI(b64,prompt,maxTok,attempt+1);
  }
  if(!res.ok){const t=await res.text();throw new Error(`HTTP ${res.status}`);}
  const data=await res.json();
  const raw=(data.content?.find(c=>c.type==='text')?.text||'').trim();
  if(!raw) throw new Error('AI ไม่ส่งข้อมูลกลับมา');
  const clean=raw.replace(/^```[a-z]*/,'').replace(/```$/,'').trim();
  const m=clean.match(/\{[\s\S]*\}/);
  if(!m) throw new Error('ข้อมูลไม่อยู่ในรูป JSON: '+clean.slice(0,60));
  try{return JSON.parse(m[0]);}
  catch(e){throw new Error('JSON parse ล้มเหลว: '+m[0].slice(0,60));}
}

// ── UNIFIED PROMPT — serial + numbers in one shot ──
const UNIFIED_PROMPT = `You are reading an HP printer usage document. It may be a "Usage Page" OR a "Usage Report" — both formats are used, in English or Thai.

━━ FIELD 1: serial ━━
Look for any of these labels:
  "Product Serial Number:" / "Serial Number:" / "หมายเลขผลิตภัณฑ์:" / "หมายเลขประจำเครื่อง:"
Copy the alphanumeric code after the colon ONLY.
Known formats:
  M406:    PHCBG + 5 chars (10 total)   e.g. PHCBG29182 PHCBG30602
  M430:    CNB + 2 letters + 5 (10 total)  e.g. CNBRS650HQ CNBRR7D0M6
  4003dn:  VNM + 7 chars (10 total)     e.g. VNM0275087 VNM0754227
  4103fdn: CNCHT + 5 chars (10 total)   e.g. CNCHT9L0FV CNCHT9L3C8
Confusable: 8↔B  6↔G  0↔O  5↔S  1↔I  C↔0  D↔0

━━ FIELD 2: model ━━
Look for "Product Name:" / "Model:" / "ชื่อเครื่อง:" / "รุ่น:"
Return exactly one of:
  "HP LaserJet M406"
  "HP LaserJet MFP M430"
  "HP LaserJet Pro 4003dn"
  "HP LaserJet Pro 4103fdn"

━━ FIELD 3: a5Print ━━
FORMAT A — Usage Page (M406/M430):
  Section "Impressions"/"การพิมพ์" → sub-table "Print"/"พิมพ์" (NOT Copy/Scan)
  Row with "148x210" or "A5" → Total column (rightmost, NOT the 0.5 Units column) → integer, 0 if absent

FORMAT B — Usage Report (4003dn/4103fdn):
  These models do not print A5 → always return 0

━━ FIELD 4: grandTotal ━━
FORMAT A — Usage Page (M406/M430):
  Section "Equivalent Impressions (Letter/A4)" / "การทำพิมพ์เทียบเท่า (Letter/A4)"
  Row "Grand Total" / "ยอดรวม" in THAT section ONLY (NOT from Scan Counts by Destination)
  Truncate decimals: 152,479.0 → 152479

FORMAT B — Usage Report (4003dn/4103fdn):
  Section "A4 Equivalent Impressions" near the bottom of the page
  Row "Print/CopyFax" → "Total Page Count" column → that integer value
  Example: "Print/CopyFax | 1.0 | 1632" → grandTotal = 1632
  If not found, look for the largest Total Page Count number associated with "A4 Equivalent Impressions"

Numbers may use comma as thousands separator: 13,564 = 13564

Return ONLY valid JSON:
{"serial":"CNCHT9L3C8","model":"HP LaserJet Pro 4103fdn","a5Print":0,"grandTotal":1632}`;

// ── NUMBERS-ONLY PROMPT for retry on cropped Impressions section ──
const NUMBERS_PROMPT = `This is a cropped image of an HP printer usage document (Usage Page OR Usage Report, English or Thai).

TASK 1 — a5Print:
  Usage Page format (M406/M430):
    Section "Impressions"/"การพิมพ์" → sub-table "Print"/"พิมพ์" (NOT Copy/Scan)
    Row with "148x210" or "A5" → rightmost Total column. NEVER return 0.5 (that is Units).
    Example: "A5 n (148x210mm) | 0.5 | 13,564" → 13564
  Usage Report format (4003dn/4103fdn): → always 0

TASK 2 — grandTotal:
  Usage Page format (M406/M430):
    Section "Equivalent Impressions (Letter/A4)"/"การทำพิมพ์เทียบเท่า" → "Grand Total"/"ยอดรวม" row
    NOT from "Scan Counts by Destination" section (that Grand Total is wrong)
  Usage Report format (4003dn/4103fdn):
    Section "A4 Equivalent Impressions" → row "Print/CopyFax" → "Total Page Count" value
    Example: if Total Page Count = 1632 → grandTotal = 1632

Numbers may use comma as thousand separator: 13,564 = 13564. Truncate decimals.

Return ONLY: {"a5Print":0,"grandTotal":1632}`;

// ── SERIAL RETRY PROMPT ──
const SERIAL_RETRY_PROMPT = `Cropped Device Information section of an HP printer usage document (English or Thai).

Find the serial number from any of these labels:
  "Product Serial Number:" / "Serial Number:" / "หมายเลขผลิตภัณฑ์:" / "หมายเลขประจำเครื่อง:"
Return ONLY the alphanumeric code after the colon.

Formats (all exactly 10 characters):
  M406:    PHCBG + 5  e.g. PHCBG29182  PHCBG28263  PHCBG30602
  M430:    CNB + 2 + 5  e.g. CNBRS650HQ  CNBRS6507G  CNBRR7D0M6
  4003dn:  VNM + 7  e.g. VNM0275087  VNM0274287  VNM0754227
  4103fdn: CNCHT + 5  e.g. CNCHT9L0FV  CNCHT9L09Q  CNCHT9L3C8

Count = exactly 10. Confusable: 8↔B  6↔G  0↔O  5↔S  1↔I  D↔0  C↔0

Also find model from "Product Name:" / "Model:" / "ชื่อเครื่อง:"
Return ONLY: {"serial":"CNCHT9L3C8","model":"HP LaserJet Pro 4103fdn"}`;

// ── Consensus helper: compare two reads, return match or null ──
function pnum(v){
  // Parse number that may have commas as thousands separator
  if(typeof v==='string') v=v.replace(/,/g,'');
  const n=parseInt(v||0,10);
  return isNaN(n)?0:n;
}
function consensusNums(r1, r2, model){
  const a5_1=pnum(r1.a5Print), gt_1=pnum(r1.grandTotal);
  const a5_2=pnum(r2.a5Print), gt_2=pnum(r2.grandTotal);
  if(a5_1===a5_2 && gt_1===gt_2 && validateNumbers(a5_1,gt_1,model))
    return {a5:a5_1, gt:gt_1, confident:true};
  return null;
}
function consensusSN(r1, r2, model){
  const s1=cleanSerial(r1.serial), s2=cleanSerial(r2.serial);
  if(s1 && s1===s2 && validateSerial(s1, model)) return {serial:s1, confident:true};
  return null;
}

// ── Process one page — dual-read consensus + targeted retry ──
async function processPage(pageNum){
  // Render once at good resolution (save RAM — avoid OOM on mobile)
  const cv24 = await renderPage(pageNum, 2.2);
  const b64_full = canvasToB64(cv24);

  // ━━ ROUND 1 & 2: Two independent reads in parallel (same image, independent AI calls) ━━
  const [res1, res2] = await Promise.all([
    callAPI(b64_full, UNIFIED_PROMPT, 150),
    callAPI(b64_full, UNIFIED_PROMPT, 150)
  ]);
  // cv32 alias for later use (reuse cv24 to save memory)
  const cv32 = cv24;

  // Normalize both results
  [res1,res2].forEach(r=>{r.serial=cleanSerial(r.serial);r.model=normalizeModel(r.model);});

  // ━━ NUMBERS CONSENSUS ━━
  let a5, gt, numConfident=false;
  const model_hint = normalizeModel(res1.model||res2.model||"");
  const nc = consensusNums(res1, res2, model_hint);
  if(nc){
    a5=nc.a5; gt=nc.gt; numConfident=true;
    log(`✅ หน้า ${pageNum} ตัวเลข consensus (${a5}/${gt})`,'ok');
  } else {
    // Round 1&2 disagree → Round 3: dedicated crop of Impressions section
    log(`🔄 หน้า ${pageNum} ตัวเลขไม่ตรงกัน (${res1.a5Print||0}/${res1.grandTotal||0} vs ${res2.a5Print||0}/${res2.grandTotal||0}) — crop retry...`,'info');
    const res3 = await callAPI(cropNumbers(cv32), NUMBERS_PROMPT, 80);
    const a5_1=parseInt(res1.a5Print||0,10), gt_1=parseInt(res1.grandTotal||0,10);
    const a5_2=parseInt(res2.a5Print||0,10), gt_2=parseInt(res2.grandTotal||0,10);
    const a5_3=parseInt(res3.a5Print||0,10), gt_3=parseInt(res3.grandTotal||0,10);
    // Majority vote: pick whichever 2 agree
    if(a5_1===a5_3 && gt_1===gt_3 && validateNumbers(a5_1,gt_1)){a5=a5_1;gt=gt_1;numConfident=true;log(`✔️  หน้า ${pageNum} majority vote 1&3: A5=${a5} Grand=${gt}`,'ok');}
    else if(a5_2===a5_3 && gt_2===gt_3 && validateNumbers(a5_2,gt_2)){a5=a5_2;gt=gt_2;numConfident=true;log(`✔️  หน้า ${pageNum} majority vote 2&3: A5=${a5} Grand=${gt}`,'ok');}
    else if(a5_1===a5_2 && gt_1===gt_2 && validateNumbers(a5_1,gt_1)){a5=a5_1;gt=gt_1;numConfident=true;log(`✔️  หน้า ${pageNum} majority vote 1&2: A5=${a5} Grand=${gt}`,'ok');}
    else {
      // No majority — pick best valid result
      const candidates=[{a5:a5_1,gt:gt_1},{a5:a5_2,gt:gt_2},{a5:a5_3,gt:gt_3}];
      const valid=candidates.filter(c=>validateNumbers(c.a5,c.gt));
      if(valid.length>0){a5=valid[0].a5;gt=valid[0].gt;}
      else{a5=a5_1;gt=gt_1;}
      log(`⚠️  หน้า ${pageNum} ตัวเลขไม่ตรงกันทั้ง 3 รอบ A5=${a5} Grand=${gt} (กรุณาตรวจสอบ)`,'err');
    }
  }

  // ━━ SERIAL CONSENSUS ━━
  let serial='', model=normalizeModel(res1.model||res2.model), snConfident=false;
  const sc = consensusSN(res1, res2, model);
  if(sc){
    serial=sc.serial; snConfident=true;
    log(`✅ หน้า ${pageNum} SN consensus (${serial})`,'ok');
  } else {
    // Round 1&2 disagree on serial → Round 3: high-zoom serial crop
    log(`🔄 หน้า ${pageNum} SN ไม่ตรงกัน (${res1.serial||'?'} vs ${res2.serial||'?'}) — crop retry...`,'info');
    const res3sn = await callAPI(cropSerial(cv32), SERIAL_RETRY_PROMPT, 80);
    res3sn.serial=cleanSerial(res3sn.serial); res3sn.model=normalizeModel(res3sn.model)||model;
    // Majority vote on serial
    const s1=res1.serial, s2=res2.serial, s3=res3sn.serial;
    if(s1&&s1===s3&&validateSerial(s1,model)){serial=s1;snConfident=true;log(`✔️  หน้า ${pageNum} SN vote 1&3: ${serial}`,'ok');}
    else if(s2&&s2===s3&&validateSerial(s2,model)){serial=s2;snConfident=true;log(`✔️  หน้า ${pageNum} SN vote 2&3: ${serial}`,'ok');}
    else if(s1&&s1===s2&&validateSerial(s1,model)){serial=s1;snConfident=true;log(`✔️  หน้า ${pageNum} SN vote 1&2: ${serial}`,'ok');}
    else {
      // No majority — pick first valid
      [s1,s2,s3].forEach(s=>{if(!serial&&validateSerial(s,model))serial=s;});
      if(!serial) serial=s1||s2||s3||'';
      log(`⚠️  หน้า ${pageNum} SN ไม่ตรงกันทั้ง 3 รอบ: ${serial} (กรุณาตรวจสอบ)`,'err');
    }
    if(res3sn.model) model=res3sn.model;
  }

  // ── DB-first serial resolution ──
  const curLoc2 = $('location')?.value||'';
  const dbCands = dbGetLocation(curLoc2);
  if(dbCands.length){
    const resolved = dbResolveSerial(serial, dbCands);
    if(resolved){
      const {match, dist, tier} = resolved;
      if(dist===0){
        // Exact match — just normalise model
        if(match.model) model=match.model;
      } else {
        // Approximate match — always trust DB over AI when DB location is selected
        const action = tier<=2 ? 'auto' : (dist<=2 ? 'auto' : 'suggest');
        if(action==='auto'){
          log(`🔧 หน้า ${pageNum} DB fix T${tier}: ${serial||'?'} → ${match.serial} (dist=${dist})`,'ok');
          serial=match.serial; if(match.model) model=match.model;
        } else {
          // dist 3-4, tier 3-4 → still apply but warn
          log(`⚠️ หน้า ${pageNum} DB อาจผิด T${tier}: ${serial||'?'} → ${match.serial} (dist=${dist}) — ตรวจสอบด้วย`,'err');
          serial=match.serial; if(match.model) model=match.model;
        }
      }
    } else {
      // No DB match at all
      if(!validateSerial(serial,model))
        log(`❌ หน้า ${pageNum} SN ไม่พบใน DB และไม่ถูกรูปแบบ: ${serial||'?'} — กรุณาตรวจสอบ`,'err');
      else
        log(`⚠️ หน้า ${pageNum} SN ${serial} ถูกรูปแบบ แต่ไม่พบใน DB`,'info');
    }
  }

  // ── Previous-usage validation ──
  const curLoc3=$('location')?.value||'';
  let prevGT=null, prevWarn=false;
  if(serial && curLoc3){
    prevGT = getPrevGT(serial, curLoc3);
    if(prevGT!==null && gt < prevGT * 0.98){ // allow 2% tolerance for minor recalculation
      // Grand Total ต่ำกว่ายอดเดิม → น่าจะอ่านตัวเลขผิด
      log(`⚠️  หน้า ${pageNum} ${serial}: Grand Total ${gt.toLocaleString()} < ยอดเดิม ${prevGT.toLocaleString()} — ตรวจสอบตัวเลข`,'err');
      prevWarn=true;
    }
  }

  const allOk = snConfident && numConfident && !prevWarn;
  if(!allOk) log(`⚠️  หน้า ${pageNum} — มีค่าที่ไม่มั่นใจ ควรตรวจสอบแถวนี้`,'err');

  return {
    serial,
    model,
    a4Print   : Math.max(0, Math.floor(gt - a5*0.5)),
    a5Print   : a5,
    grandTotal: gt,
    prevGT,
    prevWarn,
    confident : allOk,
    page      : pageNum
  };
}

// ── Levenshtein edit distance ──
function editDistance(a,b){
  const m=a.length,n=b.length;
  const dp=Array.from({length:m+1},(_,i)=>
    Array.from({length:n+1},(_,j)=>i===0?j:j===0?i:0));
  for(let i=1;i<=m;i++) for(let j=1;j<=n;j++)
    dp[i][j]=a[i-1]===b[j-1]?dp[i-1][j-1]:1+Math.min(dp[i-1][j],dp[i][j-1],dp[i-1][j-1]);
  return dp[m][n];
}

// ── DB-first serial resolution ──
// Strategy: AI gives us a "hint", DB has the ground truth.
// Find the single best DB candidate using multiple matching tiers.
function dbResolveSerial(aiSerial, candidates){
  if(!candidates||!candidates.length) return null;
  const s=(aiSerial||'').toUpperCase().replace(/\s/g,'');

  // Tier 1: Exact match
  const exact=candidates.find(c=>c.serial.toUpperCase()===s);
  if(exact) return {match:exact, dist:0, tier:1};

  // Tier 2: Match by prefix (first 5 chars) — catches tail OCR errors
  if(s.length>=5){
    const pref5=candidates.filter(c=>c.serial.toUpperCase().slice(0,5)===s.slice(0,5));
    if(pref5.length===1) return {match:pref5[0], dist:editDistance(s,pref5[0].serial.toUpperCase()), tier:2};
    if(pref5.length>1){
      // Multiple with same prefix — pick closest
      let best=null,bd=999;
      pref5.forEach(c=>{const d=editDistance(s,c.serial.toUpperCase());if(d<bd){bd=d;best=c;}});
      if(bd<=3) return {match:best, dist:bd, tier:2};
    }
  }

  // Tier 3: First 3 chars match + minimum edit distance
  if(s.length>=3){
    let best=null,bd=999;
    candidates.forEach(c=>{
      const t=c.serial.toUpperCase();
      if(s.slice(0,3)!==t.slice(0,3)) return; // must share family prefix
      const d=editDistance(s,t);
      if(d<bd){bd=d;best=c;}
    });
    if(bd<=4) return {match:best, dist:bd, tier:3};
  }

  // Tier 4: Any candidate within edit distance 3 (no prefix constraint — last resort)
  let best=null,bd=999;
  candidates.forEach(c=>{
    const d=editDistance(s,c.serial.toUpperCase());
    if(d<bd){bd=d;best=c;}
  });
  if(bd<=3) return {match:best, dist:bd, tier:4};

  return null;
}

// Legacy alias
function dbFuzzyMatch(serial, candidates){
  const r=dbResolveSerial(serial,candidates);
  return r?r.match:null;
}

function fmt(n){return parseInt(n||0,10).toLocaleString()}

function updateTotals(){
  let a4=0,a5=0,g=0,cnt=0;
  document.querySelectorAll('#tableBody tr').forEach(r=>{
    const inps=r.querySelectorAll('input');
    if(inps.length>=4){a5+=parseInt(inps[2].value||0)||0;g+=parseInt(inps[3].value||0)||0;cnt++}
  });
  $('totalA5').textContent=fmt(a5);$('totalGrand').textContent=fmt(g);
  $('statTotal').textContent=cnt+' เครื่อง';$('statGrand').textContent=fmt(g);$('statPrint').textContent=fmt(a5);
  $('rowCount').textContent=`(${cnt} เครื่อง)`;
}

// rowMap: pageNum → <tr> element (เพื่อรักษาลำดับ)
const rowMap={};
function reserveRow(pageNum, rowNum){
  const tr=document.createElement('tr');
  tr.innerHTML=`<td colspan="8" style="color:#94a3b8;font-size:.8rem;padding:.6rem 1rem">⏳ กำลังอ่านหน้า ${pageNum}...</td>`;
  $('tableBody').appendChild(tr);
  rowMap[pageNum]=tr;
}
function fillRow(d, rowNum){
  const tr=rowMap[d.page];
  if(!tr)return;
  // ── DB lookup ──
  const loc=$('location').value||'';
  const dbEntry=dbLookup(d.serial,loc);
  const snOk=validateSerial(d.serial,d.model);
  const dbBadge=dbEntry
    ?`<span class="sn-match" title="ลำดับ ${dbEntry.order}">DB ✓</span>`
    :`<span class="sn-no-match" title="ไม่พบใน DB">DB ✗</span>`;
  const tagMap={
    'M430':'<span class="tag tag-m430">M430</span>',
    'M406':'<span class="tag tag-m406">M406</span>',
    '4003':'<span class="tag" style="background:#fef3c7;color:#92400e">4003dn</span>',
    '4103':'<span class="tag" style="background:#ede9fe;color:#5b21b6">4103fdn</span>',
    '455' :'<span class="tag" style="background:#dcfce7;color:#166534">M455</span>',
    '454' :'<span class="tag" style="background:#dcfce7;color:#166534">M454</span>',
  };
  const modelStr=d.model||'';
  const tag=Object.entries(tagMap).find(([k])=>modelStr.includes(k))?.[1]||'<span class="tag tag-m406">?</span>';
  const snStyle=snOk?'':'border:1.5px solid #fca5a5;background:#fff5f5;';
  const warnBadge=(!d.confident&&!d.error)?'<span class="warn-badge">⚠ ตรวจสอบ</span>':'';
  tr.innerHTML=`
    <td><span class="page-num">${rowNum}</span></td>
    <td><input type="text" value="${d.page}" style="width:50px;text-align:center"></td>
    <td style="white-space:nowrap"><input type="text" value="${d.serial||''}" style="min-width:110px;${snStyle}"> ${dbBadge}</td>
    <td style="white-space:nowrap"><input type="text" value="${d.model||''}" style="min-width:160px"> ${tag}${warnBadge}</td>
    <td class="num"><input type="number" value="${d.a5Print||0}"></td>
    <td class="num" style="position:relative">
      <input type="number" value="${d.grandTotal||0}" ${d.prevWarn?'style="border:1.5px solid #fca5a5;background:#fff5f5;"':''}>
      ${d.prevGT!=null?`<div style="font-size:.68rem;color:${d.prevWarn?'#dc2626':'#94a3b8'};margin-top:1px">${d.prevWarn?'⚠️ ':''}ยอดเดิม: ${d.prevGT.toLocaleString()}</div>`:''}
    </td>
    <td><button class="row-del">🗑</button></td>`;
  tr.querySelectorAll('input').forEach(i=>i.addEventListener('input',updateTotals));
  tr.querySelector('.row-del').addEventListener('click',()=>{tr.remove();updateTotals()});
  if(d.error)tr.classList.add('err-row');
  else if(!d.confident)tr.classList.add('warn-row');
  updateTotals();
}

function log(msg,type='info'){
  const lb=$('logBox'),d=document.createElement('div');
  d.className=`log-line ${type}`;
  d.textContent=`[${new Date().toLocaleTimeString('th-TH')}] ${msg}`;
  lb.appendChild(d);lb.scrollTop=lb.scrollHeight;
}
$('toggleLog').addEventListener('click',()=>$('logBox').classList.toggle('show'));

// ── MAIN: parallel processing ──
$('processBtn').addEventListener('click',async()=>{
  if(!pdfDoc){alert('กรุณาอัปโหลด PDF ก่อน');return}
  const pages=parseRange("",pdfDoc.numPages);
  $('tableBody').innerHTML='';
  Object.keys(rowMap).forEach(k=>delete rowMap[k]);
  results=[];stopFlag=false;
  $('processBtn').disabled=true;$('stopBtn').disabled=false;
  $('progressWrap').classList.add('show');$('resultsCard').style.display='block';
  $('logBox').classList.add('show');$('logBox').innerHTML='';

  // แสดงแถวรอก่อน (รักษาลำดับ)
  pages.forEach((pn,i)=>reserveRow(pn,i+1));

  log(`🚀 เริ่มโดย: ${currentUser?.fullname} — ${pages.length} หน้า (${CONCURRENCY} หน้าพร้อมกัน)`,'info');
  actLog('process', `เริ่มประมวลผล PDF ${pages.length} หน้า`, {location: $('location').value||''});

  let done=0, rowNum=1;
  const rowNums={}; pages.forEach((pn,i)=>rowNums[pn]=i+1);

  // pool: รันทีละ CONCURRENCY
  async function runPool(){
    let idx=0;
    async function next(){
      if(stopFlag||idx>=pages.length)return;
      const pn=pages[idx++];
      const rn=rowNums[pn];
      try{
        log(`📖 หน้า ${pn} กำลังอ่าน...`,'info');
        const d=await processPage(pn);
        done++;
        $('progressFill').style.width=Math.round(done/pages.length*100)+'%';
        $('progressText').textContent=`ประมวลผลแล้ว ${done}/${pages.length} หน้า`;
        if(!d.serial&&!d.model){
          log(`⚠️ หน้า ${pn} ไม่พบข้อมูล (ข้าม)`,'err');
          const tr=rowMap[pn];if(tr)tr.remove();
        } else {
          const ok=validateSerial(d.serial,d.model);
          log(`${ok?'✅':'⚠️'} หน้า ${pn} — ${d.serial} | ${d.model} | A4:${d.a4Print} A5:${d.a5Print} Grand:${d.grandTotal}${ok?'':' ⚠️ SN?'}`,ok?'ok':'err');
          results.push(d);
          fillRow(d,rn);
        }
      }catch(e){
        done++;
        log(`❌ หน้า ${pn}: ${e.message}`,'err');
        const ed={page:pn,serial:'ERROR',model:e.message.slice(0,35),a4Print:0,a5Print:0,grandTotal:0,error:true};
        fillRow(ed,rn);
        $('progressFill').style.width=Math.round(done/pages.length*100)+'%';
        $('progressText').textContent=`ประมวลผลแล้ว ${done}/${pages.length} หน้า`;
      }
      await next();
    }
    await Promise.all(Array.from({length:CONCURRENCY},next));
  }

  await runPool();

  $('progressFill').style.width='100%';
  $('progressText').textContent=`เสร็จสิ้น! ${pages.length} หน้า`;
  $('progressStatus').textContent=`พบข้อมูล ${results.length} เครื่อง`;

  // ── Re-sort table rows by DB order if DB has data ──
  const curLoc=$('location').value||'';
  const dbEntries=dbGetLocation(curLoc);
  if(dbEntries.length){
    const tbody=$('tableBody');
    const trs=[...tbody.querySelectorAll('tr')];
    // Map serial → tr
    const snToTr={};
    trs.forEach(tr=>{
      const inp=tr.querySelectorAll('input');
      if(inp.length>=3) snToTr[inp[1].value.toUpperCase().trim()]=tr;
    });
    // Re-append in DB order
    dbEntries.forEach(e=>{
      const tr=snToTr[e.serial.toUpperCase()];
      if(tr) tbody.appendChild(tr);
    });
    // Append unmatched (not in DB) after
    trs.forEach(tr=>{
      const inp=tr.querySelectorAll('input');
      if(inp.length>=3){
        const sn=inp[1].value.toUpperCase().trim();
        if(!dbEntries.find(e=>e.serial.toUpperCase()===sn)) tbody.appendChild(tr);
      }
    });
    // Renumber #
    tbody.querySelectorAll('tr').forEach((tr,i)=>{
      const pn=tr.querySelector('.page-num');
      if(pn) pn.textContent=i+1;
    });
    log(`📋 จัดเรียงตาม DB "${curLoc}" เรียบร้อย`,'ok');
  }

  $('processBtn').disabled=false;$('stopBtn').disabled=true;
  log(`🎉 เสร็จสิ้น — พบ ${results.length} เครื่อง`,'ok');
  actLog('process', `ประมวลผลเสร็จสิ้น พบ ${results.length} เครื่อง`, {location: $('location').value||'', pages: pages.length});
  // Auto-save baseline for next comparison
  if(results.length) saveBaseline(results, $('location')?.value||'');
});

$('stopBtn').addEventListener('click',()=>{stopFlag=true;$('stopBtn').disabled=true;log('⏹ กำลังหยุด (รอ batch ปัจจุบันเสร็จ)...','err')});
$('addRowBtn').addEventListener('click',()=>{
  const n=document.querySelectorAll('#tableBody tr').length+1;
  const tr=document.createElement('tr');
  const mdlSel=d&&d.model||'';
  const tag2=mdlSel.includes('M430')?'<span class="tag tag-m430">M430</span>':mdlSel.includes('4003')?'<span class="tag" style="background:#fef3c7;color:#92400e">4003dn</span>':mdlSel.includes('4103')?'<span class="tag" style="background:#ede9fe;color:#5b21b6">4103fdn</span>':'<span class="tag tag-m406">M406</span>';
  const tag=tag2;
  tr.innerHTML=`<td><span class="page-num">${n}</span></td>
    <td><input type="text" value="${n}" style="width:50px;text-align:center"></td>
    <td><input type="text" value="" style="min-width:110px"></td>
    <td style="white-space:nowrap"><input type="text" value="" style="min-width:160px"> ${tag}</td>
    <td class="num"><input type="number" value="0"></td>
    <td class="num"><input type="number" value="0"></td>
    <td><button class="row-del">🗑</button></td>`;
  tr.querySelectorAll('input').forEach(i=>i.addEventListener('input',updateTotals));
  tr.querySelector('.row-del').addEventListener('click',()=>{tr.remove();updateTotals()});
  $('tableBody').appendChild(tr);updateTotals();
});

function toThaiDate(s){
  const m=['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'];
  const d=new Date(s+'T12:00:00'),be=d.getFullYear()+543;
  return `${d.getDate()} ${m[d.getMonth()]} ${be} (พ.ศ. ${be})`;
}

$('exportBtn').addEventListener('click',()=>{
  const wb=XLSX.utils.book_new();
  const loc=$('location').value||'';
  const dv=$('reportDate').value||new Date().toISOString().split('T')[0];
  const data=[];
  document.querySelectorAll('#tableBody tr').forEach((tr,i)=>{
    const inp=tr.querySelectorAll('input');
    if(inp.length>=5)data.push([i+1,parseInt(inp[0].value)||i+1,inp[1].value,inp[2].value,parseInt(inp[3].value)||0,parseInt(inp[4].value)||0]);
  });
  let a5=0,g=0;data.forEach(r=>{a5+=r[4];g+=r[5]});
  const ws=XLSX.utils.aoa_to_sheet([
    ['รายงานการใช้งานเครื่องพิมพ์','','','','','',''],
    ['สถานที่',loc,'','','','',''],['วันที่',toThaiDate(dv),'','','','',''],
    ['','','','','','',''],
    ['#','หน้า PDF','Serial Number','รุ่นเครื่องพิมพ์','A5 Print','Grand Total (A4)'],
    ...data,['','','','','','',''],['รวม','','','',a5,g]
  ]);
  ws['!cols']=[{wch:6},{wch:9},{wch:14},{wch:22},{wch:12},{wch:16}];
  ws['!merges']=[{s:{r:0,c:0},e:{r:0,c:6}},{s:{r:1,c:1},e:{r:1,c:6}},{s:{r:2,c:1},e:{r:2,c:6}}];
  XLSX.utils.book_append_sheet(wb,'Printer Usage',ws);
  const d=new Date(dv);
  XLSX.writeFile(wb,`printer_report_${loc.replace(/\s/g,'_')}_${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}.xlsx`);
  log(`💾 Export โดย ${currentUser?.fullname}`,'ok');
  actLog('export', `ส่งออก Excel — ${loc}`, {location: loc, rows: data.length, date: dv});
});