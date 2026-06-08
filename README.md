# PrivPad — Private text share (Shrib jaisa)

Ek simple tool: ek pad ka link kholo, text likho, **doosre PC pe wahi link** kholo
aur **Refresh** dabao — text mil jaata hai. Internet ke through kahin se bhi.

- **Sirf text** (abhi files/PDF nahi).
- **Kuch store nahi hota** — text sirf server ki **RAM** me rehta hai. Server restart = sab clear.
- Stack: **React (Vite)** + **FastAPI**.

## Chalao (local dev)

**1) Backend (FastAPI, port 8000):**
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

**2) Frontend (Vite, port 5173):**
```bash
cd frontend
npm install
npm run dev
```

Browser me `http://localhost:5173` kholo → naya pad ban ke `/p/<slug>` pe chala jaayega.
Wahi URL doosre browser/PC pe kholo, **Refresh** dabao → same text.

## Internet pe le jaana (kahin se bhi access)

Aapko hosting clear nahi thi — sabse aasan **Cloudflare Tunnel** (port kholne ki zaroorat nahi):

```bash
# frontend ko build karo aur backend ke through serve karne ke bajaye,
# dev me dono chalao, fir frontend port ko tunnel karo:
cloudflared tunnel --url http://localhost:5173
```
Yeh ek public `https://...trycloudflare.com` URL dega — wahi link doosre PC pe khol lo.

> Production ke liye: frontend `npm run build` karke FastAPI se static serve karna,
> aur ek VPS pe Caddy/nginx + HTTPS — yeh baad me add kar sakte hain.

## Note
Privacy: data sirf aapke chal rahe server ki memory me hai, koi 3rd-party service nahi.
Pad slug random hai (guess karna mushkil). Permanent storage chahiye to baad me
SQLite add karna easy hai.
