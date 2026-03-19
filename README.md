# 🖨️ Printer PDF → Excel

ระบบอ่าน **HP Printer Usage Page** จากไฟล์ PDF ด้วย AI แล้วส่งออกเป็น Excel อัตโนมัติ  
พัฒนาโดย **Total IT Solution (TIS)**

---

## ✨ ฟีเจอร์หลัก

| ฟีเจอร์ | รายละเอียด |
|---|---|
| 🤖 AI อ่าน PDF | ใช้ Claude Sonnet ผ่าน Anthropic API |
| 🌏 รองรับ 2 ภาษา | Thai (M406) + English (M430) |
| ⚡ ประมวลผลพร้อมกัน | 5 หน้าพร้อมกัน ลดเวลา ~5x |
| 🗄️ ฐานข้อมูล SN | 11 สถานที่ รวม 1,506 เครื่อง |
| 🔧 DB-first correction | แก้ OCR error ด้วย Levenshtein (4 tier) |
| 📊 ตรวจยอดเดิม | แจ้งเตือนถ้า Grand Total ต่ำกว่ารอบก่อน |
| 👤 ระบบ Login | Admin / User พร้อมจัดการผู้ใช้ |
| 💾 Export Excel | รูปแบบตรงกับ template ภาษาไทย |

---

## 🏥 สถานที่ที่รองรับ

- เกษมราษฎร์ รามคำแหง (105 เครื่อง)
- เกษมราษฎร์ ปทุมธานี (183 เครื่อง)
- เกษมราษฎร์ ฉะเชิงเทรา (97 เครื่อง)
- เกษมราษฎร์ ประชาชื่น (165 เครื่อง)
- เกษมราษฎร์ รัตนาธิเบศร์ (114 เครื่อง)
- เกษมราษฎร์ สระบุรี (159 เครื่อง)
- เกษมราษฎร์อินเตอร์ รัตนาธิเบศร์ (145 เครื่อง)
- รพ.พระพุทธบาท (77 เครื่อง)
- รพ.ศรีธัญญา (190 เครื่อง)
- รพ.ราชธานี หนองแค (73 เครื่อง)
- รพ.สมเด็จเจ้าพระยา (198 เครื่อง)

---

## 🚀 การใช้งาน

### วิธีที่ 1 — เปิดตรง (ไม่ต้องติดตั้ง)

```
เปิดไฟล์ index.html ด้วย Browser โดยตรง
```

> ⚠️ Browser บางตัวจำกัดการโหลด local JS files  
> แนะนำใช้ Live Server extension (VS Code) หรือวิธีที่ 2

### วิธีที่ 2 — รัน Local Server

```bash
# Python
python3 -m http.server 8080

# Node.js
npx serve .

# VS Code: Install "Live Server" extension แล้วกด "Go Live"
```

เปิด http://localhost:8080

### วิธีที่ 3 — Deploy บน GitHub Pages

1. Push โค้ดขึ้น GitHub
2. ไปที่ Settings → Pages → Source: `main` branch
3. เข้าใช้งานผ่าน `https://username.github.io/repo-name`

---

## 🔑 บัญชีเริ่มต้น

| Username | Password | สิทธิ์ |
|---|---|---|
| `admin` | `admin1234` | 👑 Admin (จัดการผู้ใช้ได้) |
| `user1` | `user1234` | 👤 User |

> **แนะนำ:** เปลี่ยนรหัสผ่านหลังใช้งานครั้งแรก ผ่านหน้า "จัดการผู้ใช้"

---

## 🛠️ โครงสร้างไฟล์

```
printer-pdf-excel/
├── index.html          # หน้าหลัก + HTML structure
├── css/
│   └── style.css       # ทุก style
├── js/
│   ├── auth.js         # ระบบ Login/Logout + User management
│   ├── db.js           # ฐานข้อมูล SN + renderDB modal
│   └── app.js          # PDF processing + AI + Export Excel
└── README.md
```

---

## ⚙️ API Key

โปรแกรมใช้ **Anthropic API** ผ่าน claude.ai artifact  
ไม่จำเป็นต้องตั้งค่า API key เพิ่มเติมเมื่อรันผ่าน claude.ai

หากต้องการรันแบบ standalone ให้แก้ไขใน `js/app.js`:

```javascript
// หา callAPI function แล้วเพิ่ม header
headers: {
  'Content-Type': 'application/json',
  'x-api-key': 'YOUR_ANTHROPIC_API_KEY',        // เพิ่ม
  'anthropic-version': '2023-06-01',              // เพิ่ม
  'anthropic-dangerous-direct-browser-access': 'true'  // เพิ่ม
}
```

---

## 📋 วิธีใช้งาน

1. **Login** ด้วยบัญชีที่ได้รับ
2. **เลือกสถานที่** จาก Dropdown
3. **อัปโหลด PDF** (ลากวางหรือคลิก)
4. **กด "เริ่มประมวลผล"** — AI จะอ่านทุกหน้าพร้อมกัน
5. **ตรวจสอบผลลัพธ์** — แถวแดง = ค่าที่ต้องตรวจสอบ
6. **กด "ดาวน์โหลด Excel"**

---

## 📝 License

Internal use — Total IT Solution Co., Ltd.
