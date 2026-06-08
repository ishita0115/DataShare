import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useLocation, useParams } from "react-router-dom";
import Logo from "../Logo";
import { useRoomSocket } from "../useRoomSocket";
import { useTransfers, type Outgoing, type Incoming } from "../transfer";
import { getTheme, toggleTheme, type Theme } from "../theme";
import { addRecent } from "../recent";

const USER_COLORS = ["#8b5cf6", "#ec4899", "#22c55e", "#fb923c", "#38bdf8", "#facc15", "#f472b6", "#2dd4bf"];
const DRAW_COLORS = ["#1a1a2e", "#ef4444", "#f97316", "#eab308", "#22c55e", "#3b82f6", "#a855f7", "#ffffff"];
const SIZES = [3, 6, 12, 20];

function defaultName() { return `Guest-${Math.floor(1000 + Math.random() * 9000)}`; }
function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
function fmtTime(sec: number) {
  if (sec <= 0) return "0:00";
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
function fmtRate(bps: number) {
  if (!bps || bps < 1) return "";
  return bps < 1024 * 1024 ? `${(bps / 1024).toFixed(0)} KB/s` : `${(bps / 1024 / 1024).toFixed(1)} MB/s`;
}
function initials(n: string) {
  const p = n.trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "?";
  return (p.length === 1 ? p[0].slice(0, 2) : p[0][0] + p[1][0]).toUpperCase();
}

function Avatar({ name, color, cls = "" }: { name: string; color: string; cls?: string }) {
  return <span className={`av ${cls}`} style={{ background: color }}>{initials(name)}</span>;
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(getTheme);
  return <button className="icon-btn" title="Toggle theme" onClick={() => setTheme(toggleTheme())}>{theme === "dark" ? "☀️" : "🌙"}</button>;
}

// ── Participant card ──────────────────────────────────────────────────────────
function UserCard(props: {
  me: boolean; name: string; color: string; text: string; img: string | null; typing?: boolean;
  onText?: (v: string) => void; onRename?: (v: string) => void; onPhoto?: (f: File) => void;
  onCopy: (t: string) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className={`ucard${props.me ? " ucard-me" : ""}`}>
      <div className="ucard-head">
        <Avatar name={props.name} color={props.color} cls="av-sm" />
        {props.me && props.onRename
          ? <input className="ucard-name-input" value={props.name} maxLength={40} spellCheck={false}
              onChange={(e) => props.onRename!(e.target.value)} title="Your name" />
          : <span className="ucard-name">{props.name}{props.typing && <span className="typing"> · typing…</span>}</span>}
        <div className="ucard-tools">
          {props.text && <button className="icon-btn btn-sm" title="Copy text" onClick={() => props.onCopy(props.text)}>⧉</button>}
          {props.me && (
            <>
              <input ref={fileRef} type="file" accept="image/*" style={{ display: "none" }}
                onChange={(e) => { const f = e.target.files?.[0]; if (f && props.onPhoto) props.onPhoto(f); e.target.value = ""; }} />
              <button className="icon-btn btn-sm" title="Send photo" onClick={() => fileRef.current?.click()}>📷</button>
            </>
          )}
        </div>
      </div>
      {props.img && <div className="ucard-img"><img src={props.img} alt="shared" /></div>}
      <textarea className="editor" value={props.text} readOnly={!props.me}
        onChange={(e) => props.onText?.(e.target.value)}
        placeholder={props.me ? "Type here — others see it live…" : "Waiting for them to type…"}
        spellCheck={false} />
    </div>
  );
}

function TransferRow(p: { dir: "up" | "down"; name: string; size: number; pct: number; rate: number; status: string; url?: string; preview?: string; from?: string; onCancel?: () => void }) {
  const done = p.status === "done";
  const bad = ["error", "interrupted", "aborted"].includes(p.status);
  const active = !done && !bad;
  const left = p.size * (1 - Math.min(1, p.pct));
  const eta = active && p.rate > 1 ? ` · ETA ${fmtTime(left / p.rate)}` : "";
  return (
    <div className="xfer">
      {p.preview
        ? <a className="xfer-thumb" href={p.url} target="_blank" rel="noreferrer"><img src={p.preview} alt="" /></a>
        : <span className="xfer-icon">{p.dir === "up" ? "⬆️" : "⬇️"}</span>}
      <div className="xfer-info">
        <div className="xfer-name" title={p.name}>{p.name}{p.from && <span className="xfer-from"> · from {p.from}</span>}</div>
        <div className="xfer-bar"><div className={`xfer-fill${bad ? " xfer-fill-bad" : ""}`} style={{ width: `${Math.round(Math.min(1, p.pct) * 100)}%` }} /></div>
        {active && p.rate > 1 && <div className="xfer-sub">{fmtRate(p.rate)}{eta}</div>}
      </div>
      <span className="xfer-meta">{fmtBytes(p.size)}</span>
      {done && p.url ? <a className="btn btn-primary btn-sm" href={p.url} download={p.name}>⬇ Save</a>
        : bad ? <span className="xfer-status bad">{p.status}</span>
        : p.onCancel ? <button className="btn-sm" onClick={p.onCancel}>✕</button>
        : <span className="xfer-status">{Math.round(Math.min(1, p.pct) * 100)}%</span>}
    </div>
  );
}

// ── Main ──────────────────────────────────────────────────────────────────────
export default function Pad() {
  const { slug = "" } = useParams();
  const navigate = useNavigate();
  const loc = useLocation();
  const nav = (loc.state || {}) as { nickname?: string; password?: string; isCreator?: boolean };

  const myColor = useRef(USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)]).current;
  const [myName, setMyName] = useState(nav.nickname || defaultName);
  const [myText, setMyText] = useState("");
  const [myImg, setMyImg]   = useState<string | null>(null);

  const [tab, setTab]             = useState<"text" | "files" | "draw">("text");
  const [sidebarOpen, setSidebar] = useState(false);
  const [dragging, setDragging]   = useState(false);
  const [pwInput, setPwInput]     = useState("");
  const [tick, setTick]           = useState(() => Date.now());

  // draw
  const [drawColor, setDrawColor] = useState("#1a1a2e");
  const [brushSize, setBrushSize] = useState(6);
  const [isEraser, setIsEraser]   = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });

  // toasts
  type Toast = { id: number; text: string; kind: "info" | "good" | "bad" };
  const [toasts, setToasts] = useState<Toast[]>([]);
  const tid = useRef(0);
  const pushToast = useCallback((text: string, kind: Toast["kind"] = "info") => {
    const id = ++tid.current;
    setToasts((t) => [...t, { id, text, kind }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3000);
  }, []);

  const transfersRef = useRef<ReturnType<typeof useTransfers> | null>(null);

  const socket = useRoomSocket(slug, {
    nickname: myName, color: myColor, password: nav.password, isCreator: nav.isCreator,
    onJoin: (_id, name) => pushToast(`${name} joined`, "good"),
    onLeave: (id, name) => { transfersRef.current?.onPeerLeft(id); pushToast(`${name} left`); },
    onFileMsg: (msg, fromName) => transfersRef.current?.handleMessage(msg, fromName),
    onReconnecting: () => pushToast("Connection lost — reconnecting…", "bad"),
    onReconnected: () => pushToast("Reconnected", "good"),
  });

  const transfers = useTransfers(socket.sendRaw, socket.key, socket.getBuffered);
  transfersRef.current = transfers;

  // toast on completed downloads
  const toasted = useRef(new Set<string>());
  useEffect(() => {
    for (const t of Object.values(transfers.incoming)) {
      const k = `${t.from}:${t.fid}`;
      if (t.status === "done" && !toasted.current.has(k)) { toasted.current.add(k); pushToast(`Received "${t.name}"`, "good"); }
    }
  }, [transfers.incoming, pushToast]);

  // clock + typing ticker
  useEffect(() => { const id = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(id); }, []);

  // remember this room for quick-rejoin from the home screen
  useEffect(() => { addRecent(slug); }, [slug]);

  // ── Paste anywhere (Ctrl+V) → instantly share images / files / text ──
  const pasteRef = useRef<(e: ClipboardEvent) => void>(() => {});
  pasteRef.current = (e: ClipboardEvent) => {
    const cd = e.clipboardData;
    if (!cd) return;
    const files: File[] = [];
    for (const it of cd.items) if (it.kind === "file") { const f = it.getAsFile(); if (f) files.push(f); }
    if (files.length) {
      e.preventDefault();
      files.forEach((f) => {
        if (f.type.startsWith("image/")) { const r = new FileReader(); r.onload = (ev) => pushImg(ev.target?.result as string); r.readAsDataURL(f); }
        else transfers.sendFile(f);
      });
      pushToast(files.length === 1 ? `Pasted & sent "${files[0].name || "image"}"` : `Pasted & sent ${files.length} files`, "good");
      return;
    }
    const text = cd.getData("text/plain");
    if (text) {
      const el = document.activeElement as HTMLElement | null;
      const editable = !!el && (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "INPUT");
      if (!editable) {          // not typing somewhere → share it into my panel
        e.preventDefault();
        const next = myText ? `${myText}\n${text}` : text;
        setMyText(next); socket.sendText(next);
        pushToast("Pasted text shared", "good");
      }
    }
  };
  useEffect(() => {
    const fn = (e: ClipboardEvent) => pasteRef.current(e);
    window.addEventListener("paste", fn);
    return () => window.removeEventListener("paste", fn);
  }, []);

  // ── senders ──
  function onText(v: string) { setMyText(v); socket.sendText(v); }
  function onRename(v: string) { setMyName(v); socket.rename(v); }
  function pushImg(dataUrl: string) { setMyImg(dataUrl); socket.sendImg(dataUrl); }
  function onPhoto(file: File) {
    if (!file.type.startsWith("image/")) { transfers.sendFile(file); pushToast(`Sending "${file.name}"`); return; }
    const r = new FileReader(); r.onload = (e) => pushImg(e.target?.result as string); r.readAsDataURL(file);
  }
  function copyText(t: string) { navigator.clipboard.writeText(t).then(() => pushToast("Copied", "good")); }

  const link = `${window.location.origin}/p/${slug}`;
  function copyLink() { navigator.clipboard.writeText(link).then(() => pushToast("Invite link copied", "good")); }
  function copyCode() { navigator.clipboard.writeText(slug).then(() => pushToast("Code copied", "good")); }
  function share() {
    if (navigator.share) navigator.share({ title: "DataShare", text: `Join my DataShare room: ${slug}`, url: link }).catch(() => {});
    else copyLink();
  }
  function leave() { socket.leave(); navigate("/"); }

  // ── files ──
  function onDrop(e: React.DragEvent) {
    e.preventDefault(); setDragging(false);
    Array.from(e.dataTransfer.files).forEach((f) => { transfers.sendFile(f); pushToast(`Sending "${f.name}"`); });
  }
  const fileInRef = useRef<HTMLInputElement>(null);

  // ── canvas ──
  useEffect(() => {
    if (tab !== "draw") return;
    const c = canvasRef.current; if (!c) return;
    c.width = c.offsetWidth; c.height = c.offsetHeight;
    const ctx = c.getContext("2d")!; ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
  }, [tab]);
  function getPos(e: React.MouseEvent | React.TouchEvent) {
    const r = canvasRef.current!.getBoundingClientRect();
    if ("touches" in e) return { x: e.touches[0].clientX - r.left, y: e.touches[0].clientY - r.top };
    return { x: (e as React.MouseEvent).clientX - r.left, y: (e as React.MouseEvent).clientY - r.top };
  }
  function startDraw(e: React.MouseEvent | React.TouchEvent) { e.preventDefault(); drawing.current = true; lastPos.current = getPos(e); }
  function moveDraw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault(); if (!drawing.current) return;
    const ctx = canvasRef.current!.getContext("2d")!; const pos = getPos(e);
    ctx.lineWidth = isEraser ? brushSize * 3 : brushSize; ctx.strokeStyle = isEraser ? "#ffffff" : drawColor;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath(); ctx.moveTo(lastPos.current.x, lastPos.current.y); ctx.lineTo(pos.x, pos.y); ctx.stroke();
    lastPos.current = pos;
  }
  function endDraw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault(); if (!drawing.current) return; drawing.current = false;
    pushImg(canvasRef.current!.toDataURL("image/png"));
  }
  function clearCanvas() { const c = canvasRef.current!; const ctx = c.getContext("2d")!; ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height); }

  // ── derived ──
  const peerEntries = Object.entries(socket.peers);
  const count = (socket.myId ? 1 : 0) + peerEntries.length;
  const remaining = socket.expiresAt !== null ? socket.expiresAt - tick / 1000 : null;
  const outList = Object.values(transfers.outgoing) as Outgoing[];
  const inList = Object.values(transfers.incoming) as Incoming[];
  const someoneTyping = peerEntries.some(([, p]) => p.typingUntil > tick);
  const incomingActive = inList.some((t) => t.status === "receiving");
  const textDot = tab !== "text" && someoneTyping;
  const filesDot = tab !== "files" && incomingActive;

  // ── expired screen ──
  if (socket.expired) {
    return (
      <div className="splash">
        <div className="brand"><Logo size={42} /><span className="brand-name">DataShare</span></div>
        <div className="card error-card">
          <span className="error-icon">⌛</span>
          <h2>Room expired</h2>
          <p>This room closed after its lifetime ended. Nothing was stored.</p>
          <button className="btn-primary" onClick={() => navigate("/")}>← New room</button>
        </div>
      </div>
    );
  }

  const sidebar = (
    <aside className={`sidebar${sidebarOpen ? " open" : ""}`}>
      <a className="side-brand" href="/" title="Home"><Logo size={26} /><span className="brand-name">DataShare</span></a>

      <div className="room-code">
        <p className="code-label">Room code</p>
        <div className="room-code-num">{slug}</div>
        <div className="code-actions">
          <button className="btn-sm" onClick={copyCode}>Code</button>
          <button className="btn-sm" onClick={copyLink}>Link</button>
          <button className="btn-sm" onClick={share}>Share</button>
        </div>
      </div>

      <div className="sec-row">
        <span className={`badge${socket.encrypted ? " badge-on" : ""}`}>{socket.encrypted ? "🔒 Encrypted" : "🌐 Open"}</span>
        {remaining !== null && <span className={`badge clock${remaining < 60 ? " clock-soon" : ""}`}>⌛ {fmtTime(remaining)}</span>}
      </div>

      <div>
        <p className="side-title">People · {count}</p>
        <div className="people">
          {socket.myId && (
            <div className="person">
              <Avatar name={myName} color={myColor} cls="av-sm" />
              <div className="person-meta"><div className="person-name">{myName}<span className="you-tag">YOU</span></div></div>
            </div>
          )}
          {peerEntries.map(([id, p]) => (
            <div className="person" key={id}>
              <Avatar name={p.name} color={p.color} cls="av-sm" />
              <div className="person-meta">
                <div className="person-name">{p.name}</div>
                {p.typingUntil > tick && <div className="typing">typing…</div>}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="side-foot">
        <div className="side-foot-row">
          <ThemeToggle />
          <button className="btn-danger btn-block" onClick={leave}>← Leave</button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="app"
      onDragOver={(e) => { e.preventDefault(); if (!dragging) setDragging(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={onDrop}>

      {sidebar}
      {sidebarOpen && <div className="scrim" onClick={() => setSidebar(false)} />}

      <div className="main">
        <div className="topbar">
          <button className="icon-btn" onClick={() => setSidebar(true)} title="Menu">☰</button>
          <Logo size={22} /><span className="brand-name">DataShare</span>
          <span className="topbar-code">#{slug}</span>
          <span className="topbar-spacer" />
          <div className="avatars">
            {socket.myId && <Avatar name={myName} color={myColor} cls="av-sm" />}
            {peerEntries.slice(0, 3).map(([id, p]) => <Avatar key={id} name={p.name} color={p.color} cls="av-sm" />)}
          </div>
          <ThemeToggle />
        </div>

        {socket.conn === "reconnecting" && <div className="conn-banner conn-reconnecting"><span className="conn-dot" />Connection lost — reconnecting…</div>}
        {socket.conn === "connecting" && <div className="conn-banner conn-connecting"><span className="conn-dot" />Connecting…</div>}

        <div className="tabs">
          <div className="seg">
            <button className={`seg-item${tab === "text" ? " active" : ""}`} onClick={() => setTab("text")}>Text{textDot && <span className="seg-dot" />}</button>
            <button className={`seg-item${tab === "files" ? " active" : ""}`} onClick={() => setTab("files")}>Files{filesDot && <span className="seg-dot" />}</button>
            <button className={`seg-item${tab === "draw" ? " active" : ""}`} onClick={() => setTab("draw")}>Draw</button>
          </div>
        </div>

        <div className="tabpanel">
          {tab === "text" && (
            <div className="cards">
              {socket.myId && (
                <UserCard me name={myName} color={myColor} text={myText} img={myImg}
                  onText={onText} onRename={onRename} onPhoto={onPhoto} onCopy={copyText} />
              )}
              {peerEntries.map(([id, p]) => (
                <UserCard key={id} me={false} name={p.name} color={p.color} text={p.text} img={p.img}
                  typing={p.typingUntil > tick} onCopy={copyText} />
              ))}
              {peerEntries.length === 0 && (
                <div className="ucard-ghost">
                  <h3>Waiting for others…</h3>
                  <p>Share code <strong>{slug}</strong> or send the invite link.</p>
                  <button className="btn-primary" onClick={copyLink}>⧉ Copy invite link</button>
                </div>
              )}
            </div>
          )}

          {tab === "files" && (
            <div className="files">
              <input ref={fileInRef} type="file" multiple style={{ display: "none" }}
                onChange={(e) => { Array.from(e.target.files ?? []).forEach((f) => { transfers.sendFile(f); pushToast(`Sending "${f.name}"`); }); e.target.value = ""; }} />
              <div className={`dropzone${dragging ? " dropzone-hot" : ""}`} onClick={() => fileInRef.current?.click()} style={{ cursor: "pointer" }}>
                <span className="dropzone-icon">📎</span>
                <strong>Drop files, click to choose, or paste (Ctrl+V)</strong>
                <span style={{ fontSize: 12 }}>Any file type · {socket.encrypted ? "end-to-end encrypted" : "sent peer-to-peer via the room"}</span>
              </div>
              {outList.length > 0 && (
                <div>
                  <div className="xfer-group-title">Sending</div>
                  <div className="xfer-list">
                    {outList.map((t) => <TransferRow key={t.fid} dir="up" name={t.name} size={t.size} pct={t.sent / t.total} rate={t.rate} status={t.status} onCancel={t.status === "sending" ? () => transfers.abortSend(t.fid) : undefined} />)}
                  </div>
                </div>
              )}
              {inList.length > 0 && (
                <div>
                  <div className="xfer-group-title">Received</div>
                  <div className="xfer-list">
                    {inList.map((t) => <TransferRow key={`${t.from}:${t.fid}`} dir="down" name={t.name} size={t.size} pct={t.received / t.total} rate={t.rate} status={t.status} url={t.url} from={t.fromName} preview={t.status === "done" && t.mime.startsWith("image/") ? t.url : undefined} />)}
                  </div>
                </div>
              )}
              {outList.length === 0 && inList.length === 0 && (
                <p style={{ color: "var(--text-3)", fontSize: 13, textAlign: "center" }}>No transfers yet.</p>
              )}
            </div>
          )}

          {tab === "draw" && (
            <div className="draw-wrap">
              <div className="draw-toolbar">
                <div className="color-palette">
                  {DRAW_COLORS.map((c) => (
                    <button key={c} className={`color-swatch${drawColor === c && !isEraser ? " active" : ""}`}
                      style={{ background: c }} onClick={() => { setDrawColor(c); setIsEraser(false); }} />
                  ))}
                </div>
                <div className="size-picker">
                  {SIZES.map((s) => (
                    <button key={s} className={`size-btn${brushSize === s && !isEraser ? " active" : ""}`} onClick={() => { setBrushSize(s); setIsEraser(false); }}>
                      <span className="size-dot" style={{ width: s, height: s }} />
                    </button>
                  ))}
                </div>
                <button className={`draw-action${isEraser ? " active" : ""}`} onClick={() => setIsEraser((x) => !x)}>🧹 Eraser</button>
                <button className="draw-action" onClick={clearCanvas}>✕ Clear</button>
              </div>
              <canvas ref={canvasRef} className="draw-canvas"
                onMouseDown={startDraw} onMouseMove={moveDraw} onMouseUp={endDraw} onMouseLeave={endDraw}
                onTouchStart={startDraw} onTouchMove={moveDraw} onTouchEnd={endDraw} />
            </div>
          )}
        </div>
      </div>

      {dragging && <div className="drop-overlay">⬇ Drop files to send</div>}

      <div className="toast-wrap">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.kind}`}>{t.text}</div>)}
      </div>

      {socket.needPassword && (
        <div className="modal-scrim">
          <form className="card modal" onSubmit={(e) => { e.preventDefault(); if (pwInput) { socket.submitPassword(pwInput); setPwInput(""); } }}>
            <span className="modal-icon">🔒</span>
            <h2>This room is locked</h2>
            <p>Enter the room password to join. It never leaves your device — it only derives the encryption key locally.</p>
            <input className="field" type="password" placeholder="Room password" autoFocus value={pwInput} onChange={(e) => setPwInput(e.target.value)} />
            {socket.pwError && <span className="pw-error">{socket.pwError}</span>}
            <button className="btn-primary btn-block" type="submit" disabled={!pwInput}>Unlock →</button>
            <button type="button" className="btn-ghost" onClick={leave}>← Back</button>
          </form>
        </div>
      )}
    </div>
  );
}
