"""DataShare — real-time relay with per-user panels, files & E2E rooms. Nothing stored.

The server is a dumb relay for *content*: clients send JSON, the server stamps the
sender `id` and broadcasts to the other members of the room. The only server-side
intelligence is per-room metadata (an optional password verifier + salts for client
side key derivation, presence names/colors, and an expiry clock) plus a gate on
connect so wrong-password joins are rejected. All encryption and file reassembly
happen in the browser — the server never sees the password, the key, or plaintext
for protected rooms.
"""
import os
import re
import time
import hmac
import json
import asyncio
import secrets
from pathlib import Path
from contextlib import asynccontextmanager
from dataclasses import dataclass, field

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

# ── Tunables ──────────────────────────────────────────────────────────────────
ROOM_TTL     = 3600        # sliding inactivity window (seconds)
MAX_TTL      = 6 * 3600    # hard cap on a room's lifetime regardless of activity
AUTH_TIMEOUT = 30          # seconds a socket may stay un-authed before we drop it
SWEEP_EVERY  = 5           # seconds between expiry sweeps
MAX_NAME_LEN = 40

_CODE_RE  = re.compile(r"^[0-9]{4}$")
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_DEFAULT_COLOR = "#a78bfa"


# ── Room model ────────────────────────────────────────────────────────────────
@dataclass
class Member:
    ws:    WebSocket
    name:  str
    color: str


@dataclass
class Room:
    members:       dict[str, Member] = field(default_factory=dict)
    verifier:      str | None = None      # hex; None => open (no password) room
    pw_salt:       str | None = None      # base64 salt for client AES-key derivation
    verifier_salt: str | None = None      # base64 salt for the password verifier
    created_at:    float = 0.0
    last_activity: float = 0.0
    expires_at:    float = 0.0

    @property
    def protected(self) -> bool:
        return self.verifier is not None


# room_code -> Room
_ROOMS: dict[str, Room] = {}


# ── Lifespan: background expiry sweeper ───────────────────────────────────────
async def _sweep() -> None:
    while True:
        await asyncio.sleep(SWEEP_EVERY)
        now = time.time()
        for code, room in list(_ROOMS.items()):
            if now < room.expires_at:
                continue
            for m in list(room.members.values()):
                try:
                    await m.ws.close(code=4002)
                except Exception:
                    pass
            _ROOMS.pop(code, None)


@asynccontextmanager
async def lifespan(_: FastAPI):
    task = asyncio.create_task(_sweep())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="DataShare", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _new_code() -> str:
    for _ in range(200):
        code = str(secrets.randbelow(9000) + 1000)
        if code not in _ROOMS:
            return code
    return str(secrets.randbelow(9000) + 1000)


def _clean_name(value: object) -> str:
    name = str(value or "").strip()[:MAX_NAME_LEN]
    return name or "Guest"


def _clean_color(value: object) -> str:
    color = str(value or "")
    return color if _COLOR_RE.match(color) else _DEFAULT_COLOR


def _touch(room: Room) -> float:
    """Register activity; slide the expiry forward, capped at MAX_TTL."""
    now = time.time()
    room.last_activity = now
    room.expires_at = min(now + ROOM_TTL, room.created_at + MAX_TTL)
    return room.expires_at


async def _broadcast(room: Room, msg: dict, exclude: str = "") -> None:
    text = json.dumps(msg)
    for uid, m in list(room.members.items()):
        if uid != exclude:
            try:
                await m.ws.send_text(text)
            except Exception:
                pass


@app.get("/api/code")
def get_code() -> dict:
    return {"code": _new_code()}


@app.get("/api/health")
def health() -> dict:
    return {"ok": True, "active_rooms": len(_ROOMS)}


@app.websocket("/ws/{code}")
async def room(ws: WebSocket, code: str):
    if not _CODE_RE.match(code):
        await ws.close(code=4000)
        return

    await ws.accept()
    existing = _ROOMS.get(code)
    is_creator = existing is None

    # Tell the client about the room *before* admitting it, so it can derive a key.
    hello = {"type": "hello", "protected": False, "isCreator": is_creator}
    if existing is not None and existing.protected:
        hello.update(
            protected=True,
            pwSalt=existing.pw_salt,
            verifierSalt=existing.verifier_salt,
        )
    await ws.send_text(json.dumps(hello))

    # Exactly one auth message, or we drop the socket.
    try:
        raw = await asyncio.wait_for(ws.receive_text(), timeout=AUTH_TIMEOUT)
        auth = json.loads(raw)
    except (asyncio.TimeoutError, WebSocketDisconnect, json.JSONDecodeError):
        try:
            await ws.close(code=4003)
        except Exception:
            pass
        return

    name  = _clean_name(auth.get("name"))
    color = _clean_color(auth.get("color"))

    # ── Resolve / create the room (gate protected joins) ──────────────────────
    room_obj = _ROOMS.get(code)
    if room_obj is None:
        # First socket in: this client defines the room (open or protected).
        now = time.time()
        room_obj = Room(created_at=now, last_activity=now, expires_at=now + ROOM_TTL)
        verifier = auth.get("verifier")
        if verifier:
            room_obj.verifier      = str(verifier)
            room_obj.pw_salt       = str(auth.get("pwSalt") or "")
            room_obj.verifier_salt = str(auth.get("verifierSalt") or "")
        _ROOMS[code] = room_obj
    elif room_obj.protected:
        sent = str(auth.get("verifier") or "")
        if not hmac.compare_digest(sent, room_obj.verifier or ""):
            await ws.send_text(json.dumps({"type": "auth-fail", "reason": "badpw"}))
            try:
                await ws.close(code=4001)
            except Exception:
                pass
            return

    uid = secrets.token_hex(4)
    room_obj.members[uid] = Member(ws=ws, name=name, color=color)
    joined = True
    expires_at = _touch(room_obj)

    # Tell this client: its id, the room expiry, and who's already here.
    await ws.send_text(json.dumps({
        "type":      "init",
        "myId":      uid,
        "expiresAt": expires_at,
        "peers":     [
            {"id": pid, "name": m.name, "color": m.color}
            for pid, m in room_obj.members.items() if pid != uid
        ],
    }))

    # Tell everyone else: new user joined.
    await _broadcast(room_obj, {"type": "joined", "id": uid, "name": name, "color": color}, exclude=uid)

    try:
        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            new_expiry = _touch(room_obj)

            # Keep the server's presence copy current so late joiners see real names.
            if msg.get("type") == "rename":
                clean = _clean_name(msg.get("name"))
                room_obj.members[uid].name = clean
                msg["name"] = clean

            msg["id"] = uid          # stamp with sender id
            await _broadcast(room_obj, msg, exclude=uid)

            # Keep everyone's expiry countdown in sync after a slide.
            if new_expiry > expires_at + 1:
                expires_at = new_expiry
                await _broadcast(room_obj, {"type": "expiry", "expiresAt": new_expiry})
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if joined and code in _ROOMS:
            r = _ROOMS[code]
            r.members.pop(uid, None)
            if not r.members:
                _ROOMS.pop(code, None)
            else:
                await _broadcast(r, {"type": "left", "id": uid})


# ── Serve the built frontend (production single-service) ──────────────────────
# In production the FastAPI app also serves the compiled React app, so the
# frontend + API + WebSocket all live on one origin (one free host, one domain).
# Registered LAST so /api/* and /ws/* take precedence; skipped in dev when no
# build exists (Vite serves the frontend then).
_DIST = Path(os.environ.get("FRONTEND_DIST") or (Path(__file__).resolve().parents[2] / "frontend" / "dist"))

if (_DIST / "index.html").exists():
    @app.get("/{full_path:path}")
    async def spa(full_path: str):
        candidate = (_DIST / full_path).resolve()
        if full_path and _DIST in candidate.parents and candidate.is_file():
            return FileResponse(candidate)         # real asset (js/css/favicon)
        return FileResponse(_DIST / "index.html")  # SPA route (e.g. /p/1234)
