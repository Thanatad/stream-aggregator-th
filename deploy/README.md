# Deployment Guide (Raspberry Pi / Kali Linux + Tailscale Funnel)

## 1. เตรียมโปรเจกต์บน Raspberry Pi
```bash
sudo mkdir -p /opt/stream-aggregator-th
sudo chown -R $USER:$USER /opt/stream-aggregator-th
cd /opt/stream-aggregator-th

# คัดลอกไฟล์โปรเจกต์มาที่ /opt/stream-aggregator-th แล้วติดตั้ง dependencies
npm install --omit=dev

# ตั้งค่า .env (ระบุ PORT=7099 และ PUBLIC_BASE_URL=https://<your-tailscale-host>)
cp .env.example .env
nano .env
```

## 2. ติดตั้งและรัน systemd Service
```bash
# แก้ไข User= ใน deploy/stream-aggregator-th.service ให้ตรงกับ user บนเครื่อง (เช่น kali หรือ pi)
sudo cp deploy/stream-aggregator-th.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now stream-aggregator-th

# ตรวจสอบสถานะและ log
sudo systemctl status stream-aggregator-th
journalctl -u stream-aggregator-th -f
```

## 3. เปิดใช้งาน Tailscale Funnel
```bash
tailscale funnel --bg --set-path /stream-aggregator-th http://127.0.0.1:7099/stream-aggregator-th

# ตรวจสอบสถานะ Funnel
tailscale funnel status
```

หลังจากนั้นนำ URL ด้านล่างไปติดตั้งใน **Nuvio** หรือ **Stremio**:
```text
https://<your-tailscale-host>/stream-aggregator-th/manifest.json
```
