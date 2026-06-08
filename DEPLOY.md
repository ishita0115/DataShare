# Deploying DataShare (free, single service on Render)

DataShare deploys as **one service**: the FastAPI backend serves the built React
frontend **and** the `/api` + `/ws` (WebSocket) routes from the same origin. So you only
deploy once, and WebSockets just work on the same domain — no extra config.

Everything is driven by the root **`Dockerfile`** (builds the frontend, then runs the
backend) and **`render.yaml`**.

## One-time: put the code on GitHub

Render deploys from a Git repo. From the project folder:

```bash
git init
git add .
git commit -m "DataShare"
# create an empty repo on github.com first, then:
git remote add origin https://github.com/<you>/datashare.git
git branch -M main
git push -u origin main
```

## Deploy on Render

1. Go to **https://render.com** → sign up (free, **no card**).
2. **New +** → **Blueprint** → connect your GitHub → pick the `datashare` repo.
   (Render reads `render.yaml` and sets everything up automatically.)
   - *Or:* **New +** → **Web Service** → select the repo → Runtime **Docker** → Plan **Free** → Create.
3. Wait for the build (~2–4 min). You'll get a URL like **`https://datashare.onrender.com`**.
4. Open it → create a room → open the **same URL on another PC** → share. Done. 🎉

## Notes

- **Free plan sleeps** after ~15 min of no traffic; the next visit takes ~30–50s to wake
  (cold start). After that it's fast. RAM resets on sleep/restart — fine, since rooms are
  ephemeral by design.
- **Custom domain (optional):** in the Render service → **Settings → Custom Domains**, add
  your domain and point its DNS (CNAME) as shown. A cheap `.xyz`/`.site` from Cloudflare/
  Namecheap (~₹150/yr) works; truly-free custom domains aren't reliable.
- **Same Dockerfile** also works on Koyeb / Hugging Face Spaces / Fly.io if you ever switch.

## Run the production build locally (optional sanity check)

```bash
cd frontend && npm ci && npm run build && cd ..
cd backend && pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
# open http://localhost:8000  (frontend + api + ws all on one port)
```
