import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { fetchCode } from "../api";
import Logo from "../Logo";
import { getTheme, toggleTheme, type Theme } from "../theme";
import { getRecent } from "../recent";

function defaultName() {
  return `Guest-${Math.floor(1000 + Math.random() * 9000)}`;
}

function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setThemeState] = useState<Theme>(getTheme);
  return (
    <button className={`icon-btn ${className}`} title="Toggle theme"
      onClick={() => setThemeState(toggleTheme())}>
      {theme === "dark" ? "☀️" : "🌙"}
    </button>
  );
}

export default function NewPad() {
  const navigate = useNavigate();
  const started  = useRef(false);
  const [tab, setTab]     = useState<"create" | "join">("create");
  const [code, setCode]   = useState<string | null>(null);
  const [join, setJoin]   = useState("");
  const [name, setName]   = useState(defaultName);
  const [pw, setPw]       = useState("");
  const [error, setError] = useState<string | null>(null);
  const recent = getRecent();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    fetchCode().then(setCode).catch(() => setError("Cannot reach server. Is the backend running?"));
  }, []);

  const nick = () => name.trim() || defaultName();

  function create() {
    if (code) navigate(`/p/${code}`, { state: { nickname: nick(), password: pw, isCreator: true } });
  }
  function joinRoom(e: React.FormEvent) {
    e.preventDefault();
    const c = join.replace(/\D/g, "").slice(0, 4);
    if (c.length === 4) navigate(`/p/${c}`, { state: { nickname: nick() } });
  }

  if (error) {
    return (
      <div className="splash">
        <div className="splash-top"><ThemeToggle /></div>
        <div className="brand"><Logo size={42} /><span className="brand-name">DataShare</span></div>
        <div className="card error-card">
          <span className="error-icon">⚠️</span>
          <h2>Cannot reach server</h2>
          <p>{error}</p>
          <button className="btn-primary" onClick={() => { setError(null); fetchCode().then(setCode).catch(() => setError("Still can't reach server.")); }}>
            ↻ Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="splash">
      <div className="splash-top"><ThemeToggle /></div>

      <div className="brand"><Logo size={44} /><span className="brand-name">DataShare</span></div>
      <p className="tagline">Spin up a private room and share text, files & drawings in real time — across devices, with optional end-to-end encryption.</p>

      <div className="card home-card">
        <div className="seg home-tabs">
          <button className={`seg-item${tab === "create" ? " active" : ""}`} onClick={() => setTab("create")}>Create room</button>
          <button className={`seg-item${tab === "join" ? " active" : ""}`} onClick={() => setTab("join")}>Join room</button>
        </div>

        {tab === "create" ? (
          <>
            <div className="code-box">
              <p className="code-label">Your room code</p>
              {code
                ? <div className="code-digits">{code}</div>
                : <div className="spinner" role="status" aria-label="Loading" style={{ margin: "10px auto" }} />}
              <p className="code-hint">Share this code (or the invite link) with anyone you want in the room.</p>
            </div>

            <div className="stack">
              <input className="field" type="text" placeholder="Your name" maxLength={40}
                value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
              <input className="field" type="password" placeholder="Room password (optional → 🔒 encrypts everything)"
                value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
            </div>

            <button className="btn-primary btn-block" disabled={!code} onClick={create}>
              {pw ? "Create encrypted room 🔒 →" : "Start sharing →"}
            </button>
          </>
        ) : (
          <form className="stack" onSubmit={joinRoom}>
            <p className="code-hint" style={{ textAlign: "center", margin: 0 }}>Enter the 4-digit code someone shared with you.</p>
            <input className="field" type="text" inputMode="numeric" placeholder="0000" maxLength={4}
              value={join} onChange={(e) => setJoin(e.target.value.replace(/\D/g, "").slice(0, 4))}
              autoComplete="off" style={{ textAlign: "center", fontSize: 28, letterSpacing: 10, fontFamily: "'JetBrains Mono', monospace", fontWeight: 700 }} />
            <input className="field" type="text" placeholder="Your name" maxLength={40}
              value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
            <button className="btn-primary btn-block" type="submit" disabled={join.length !== 4}>Join room →</button>
          </form>
        )}

        <div className="privacy">🛡️ Nothing is stored — content lives only in memory while the room is open.</div>
      </div>

      {recent.length > 0 && (
        <div className="recent">
          <span className="recent-label">Recent:</span>
          {recent.map((r) => (
            <button key={r.code} className="recent-chip"
              onClick={() => navigate(`/p/${r.code}`, { state: { nickname: nick() } })}>
              {r.code}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
