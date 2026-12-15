# Stream Aggregator TH

Stremio-compatible Addon สำหรับ **Nuvio (Google TV)** และ **Stremio** ที่รวมแหล่งสตรีมไทย 3 เว็บไว้ใน Addon เดียว:

- `wow-drama.com` — ซีรีส์จีน / เกาหลี / ญี่ปุ่น / ไทย
- `doonungonline.com` — หนัง (Movie) เท่านั้น
- `goseries4k.com` — ซีรีส์จีน / เกาหลี

## ความสามารถหลัก

- **5 Home Catalogs + 2 Search Catalogs**
  - Home: `sat-movies-latest`, `sat-series-cn`, `sat-series-kr`, `sat-series-jp`, `sat-series-th`
  - Search: `sat-movies-search`, `sat-series-search` (ตั้ง `isRequired: true` เพื่อซ่อนจากหน้า Home และยิงค้นหาข้ามทุกเว็บพร้อมกัน)
- **รวมการ์ดซ้ำ (Cross-provider Deduplication)** — เรื่องเดียวกันจากหลายเว็บถูกรวมเป็นการ์ดเดียว โดย normalize ชื่อเรื่อง (ตัด `พากย์ไทย` / `ซับไทย`, `EP`, `HD` / `4K`, ปี, `Season` / ภาค และเทียบชื่อภาษาอังกฤษในวงเล็บ)
- **ID ถาวร** — รูปแบบ `sat:<type>:<hash>` บันทึกลง `data/id-map.json` (debounced write) ทำให้ Continue Watching ไม่หายหลัง restart
- **เรียงพากย์ไทยขึ้นอันแรก** — `/stream` จัดลิงก์ `พากย์ไทย` ก่อน `ซับไทย` เสมอ พร้อมระบุชื่อ Provider ในชื่อสตรีม
- **ป้ายบอกเสียง/ซับบนภาพปก** — Endpoint `/poster` เรนเดอร์ป้าย `พากย์ไทย` / `ซับไทย` ด้วย `sharp` + ฟอนต์ `NotoSansThai-Bold.ttf` และ Fallback กลับภาพปกเดิมทันทีหากผิดพลาด
- **Cache 2 ชั้น** — Memory LRU: Catalog `15m`, Meta `6h`, Stream `30m` · Disk poster cache: `cache/posters/` TTL `7d`, สูงสุด `250 MB` (auto-evict ไฟล์เก่าสุด)
- **ทนทานต่อต้นทางล่ม** — เรียก Provider ผ่าน `Promise.allSettled` พร้อม timeout `5s` หากเว็บใดล่มยังแสดงผลจากเว็บที่เหลือได้

## โครงสร้างโปรเจกต์

```text
stream-aggregator-th/
├── src/
│   ├── index.js            # Express server, mount router ที่ BASE_PATH และ /
│   ├── router.js           # CORS, endpoints, /poster, /health
│   ├── manifest.js         # Stremio manifest (5 Home + 2 Search catalogs)
│   ├── utils/http.js       # fetchText / fetchJson (timeout, CF_COOKIE, FLARESOLVERR_URL)
│   └── services/
│       ├── aggregator.js   # รวมผลจาก providers
│       ├── cache.js        # Memory LRU
│       ├── idMap.js        # data/id-map.json (debounced atomic write)
│       ├── normalize.js    # normalize ชื่อเรื่อง
│       ├── deduplicator.js # รวมการ์ดซ้ำ + แปลง poster URL
│       ├── streamSorter.js # เรียงพากย์ไทยก่อน
│       └── posterBadge.js  # ป้ายบนภาพปก + disk cache
├── providers/
│   ├── index.js            # provider registry + toggle ด้วย env
│   ├── wowdrama.js
│   ├── doonungonline.js
│   └── goseries4k.js
├── assets/fonts/NotoSansThai-Bold.ttf
├── tests/                  # normalize, deduplicator, streamSorter, posterBadge
├── deploy/                 # stream-aggregator-th.service
├── data/                   # id-map.json (runtime, gitignored)
├── cache/posters/          # disk poster cache (runtime, gitignored)
├── .env.example
└── package.json
```

## ความต้องการระบบ

- **Node.js 20+ LTS** (`engines: >=20.0.0`)
- npm
- ไม่มีขั้นตอน build (pure ESM JavaScript, ไม่ใช้ TypeScript)

## ติดตั้งและรันบนเครื่อง

```bash
npm install
cp .env.example .env
npm start          # http://localhost:7000/stream-aggregator-th/manifest.json
```

โหมดพัฒนา (auto-restart):

```bash
npm run dev        # node --watch src/index.js
```

### ตัวแปรใน `.env`

| ตัวแปร | ค่าเริ่มต้น | คำอธิบาย |
| --- | --- | --- |
| `PORT` | `7000` | พอร์ตของ Express server |
| `BASE_PATH` | `/stream-aggregator-th` | subpath ที่ mount router (ใส่ `/` เพื่อเสิร์ฟที่ root) |
| `PUBLIC_BASE_URL` | (ว่าง) | base URL สาธารณะ (เช่น `https://<host>`) ใช้สร้างลิงก์ `/poster` — **ถ้าไม่ตั้ง จะไม่มีการใส่ป้ายบนภาพปก** |
| `ENABLE_WOWDRAMA` | `true` | เปิด/ปิด provider `wowdrama` |
| `ENABLE_DOONUNGONLINE` | `true` | เปิด/ปิด provider `doonungonline` |
| `ENABLE_GOSERIES4K` | `true` | เปิด/ปิด provider `goseries4k` |
| `REQUEST_TIMEOUT_MS` | `5000` | timeout ของ HTTP request ไปต้นทาง |
| `CF_COOKIE` | (ว่าง) | Cookie สำหรับข้าม Cloudflare challenge (ไม่บังคับ) |
| `FLARESOLVERR_URL` | (ว่าง) | URL ของ FlareSolverr (ไม่บังคับ) |

### ทดสอบและตรวจ syntax

```bash
npm test           # node --test tests/*.test.js
npm run lint       # node --check ทุกไฟล์ใน src/ และ providers/
```

## Endpoints

ทั้งหมดอยู่ภายใต้ `BASE_PATH` (และ mount ที่ `/` ด้วยสำหรับทดสอบในเครื่อง)

| Endpoint | คำอธิบาย |
| --- | --- |
| `GET {BASE_PATH}/manifest.json` | Stremio manifest (catalogs, resources, types) |
| `GET {BASE_PATH}/catalog/:type/:id.json` | รายการ Catalog — `:type` = `movie` / `series` |
| `GET {BASE_PATH}/catalog/:type/:id/:extra.json` | Catalog พร้อม `skip` / `search` (URL-encoded) |
| `GET {BASE_PATH}/meta/:type/:id.json` | รายละเอียดเรื่อง + episodes |
| `GET {BASE_PATH}/stream/:type/:id.json` | ลิงก์สตรีม (พากย์ไทยขึ้นก่อน) |
| `GET {BASE_PATH}/poster?url=<encoded>&tags=dub\|sub\|dub,sub` | ภาพปกพร้อมป้าย (`image/webp`, cache 7 วัน, Fallback `302` ไปภาพเดิม) |
| `GET {BASE_PATH}/health` | สถานะเซิร์ฟเวอร์ + providers ที่เปิดอยู่ |

## Deploy บน Raspberry Pi (systemd + Tailscale Funnel)

### 1. เตรียมโปรเจกต์

```bash
sudo mkdir -p /opt/stream-aggregator-th
sudo chown -R $USER:$USER /opt/stream-aggregator-th
cd /opt/stream-aggregator-th

# clone โปรเจกต์ลงโฟลเดอร์ปัจจุบัน — ห้ามใช้ sudo
git clone https://github.com/Thanatad/stream-aggregator-th.git .

# ติดตั้ง dependencies
npm install --omit=dev
```

> **ห้ามใช้ `sudo` ตอน `git clone`** เพราะไฟล์จะถูกสร้างด้วยสิทธิ์ของ root ทำให้ `git pull`, `npm install` และการแก้ไฟล์ภายหลังติดปัญหา permission

จากนั้นตั้งค่า `.env` ให้เรียบร้อย **ก่อน** เริ่มรัน service:

```bash
cp .env.example .env
nano .env
```

- `PORT=7099`
- `PUBLIC_BASE_URL=https://<your-tailscale-host>` (ไม่ต้องมี `/` ปิดท้าย)

### 2. ติดตั้งและรัน systemd service

แก้ `User=` ใน `deploy/stream-aggregator-th.service` ให้ตรงกับ user บนเครื่อง (ค่าเริ่มต้น `kali`) ก่อน แล้ว:

```bash
sudo cp deploy/stream-aggregator-th.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now stream-aggregator-th

# ตรวจสอบสถานะและ log
sudo systemctl status stream-aggregator-th
journalctl -u stream-aggregator-th -f
```

Service ใช้ `EnvironmentFile=/opt/stream-aggregator-th/.env`, `WorkingDirectory=/opt/stream-aggregator-th`, `ExecStart=/usr/bin/node /opt/stream-aggregator-th/src/index.js` และ `Restart=always`

### 3. เปิดใช้งาน Tailscale Funnel

```bash
sudo tailscale funnel --bg --set-path /stream-aggregator-th http://127.0.0.1:7099/stream-aggregator-th

# ตรวจสอบสถานะ Funnel
sudo tailscale funnel status
```

คำสั่งนี้รันจากโฟลเดอร์ใดก็ได้ เพราะ `--set-path` เป็นการกำหนด URL path ของ Funnel ไม่ใช่โฟลเดอร์ในเครื่อง หากเคยเปิด root path `/` ค้างไว้ ให้ปิดก่อนด้วย:

```bash
sudo tailscale funnel --bg --set-path / off
```

### 4. ทดสอบก่อนติดตั้งใน Nuvio / Stremio

ตรวจสอบว่า Funnel ส่งต่อมาถึง service ได้จริง:

```bash
curl -s https://<your-tailscale-host>/stream-aggregator-th/health
```

ต้องคืนค่า `{"status":"ok","providers":[...]}` ก่อนไปขั้นถัดไป

หลังจากนั้นใช้ URL นี้เป็น Addon:

```text
https://<your-tailscale-host>/stream-aggregator-th/manifest.json
```

> หมายเหตุ: `PORT` ใน `.env` ต้องตรงกับพอร์ตในคำสั่ง `tailscale funnel` และ `PUBLIC_BASE_URL` ต้องเป็น URL สาธารณะเดียวกับที่ Funnel เปิด เพื่อให้ป้ายบนภาพปกทำงาน

### 5. อัปเดตเวอร์ชันใหม่ (Update)

```bash
cd /opt/stream-aggregator-th && git pull && npm install --omit=dev && sudo systemctl restart stream-aggregator-th
```

```bash
# ตรวจสอบว่า service กลับมาทำงาน
sudo systemctl status stream-aggregator-th
```
