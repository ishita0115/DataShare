// Room WebSocket lifecycle: the hello→auth→init handshake, content decryption,
// presence, and resilient AUTO-RECONNECT with exponential backoff.
//
// File messages are not handled here — they're forwarded to the caller (which
// owns the transfer manager) via onFileMsg, keeping this hook focused on
// presence + text/image content.

import { useCallback, useEffect, useRef, useState } from "react";
import { deriveKeys, encStr, decStr, randomSaltB64 } from "./crypto";

export type Conn = "connecting" | "reconnecting" | "waiting" | "live" | "disconnected";

export type PeerState = { text: string; img: string | null; name: string; color: string; typingUntil: number };

export interface RoomOpts {
  nickname: string;
  color: string;
  password?: string;
  isCreator?: boolean;
  onJoin?: (id: string, name: string) => void;
  onLeave?: (id: string, name: string) => void;
  onFileMsg?: (msg: any, fromName: string) => void;
  onReconnecting?: () => void;
  onReconnected?: () => void;
}

const TYPING_MS = 1600;

export function useRoomSocket(slug: string, opts: RoomOpts) {
  const [conn, setConn]       = useState<Conn>("connecting");
  const [myId, setMyId]       = useState("");
  const [peers, setPeers]     = useState<Record<string, PeerState>>({});
  const [encrypted, setEnc]   = useState(false);
  const [key, setKey]         = useState<CryptoKey | null>(null);
  const [expiresAt, setExp]   = useState<number | null>(null);
  const [expired, setExpired] = useState(false);
  const [needPassword, setNeedPassword] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);

  // refs (avoid stale closures / unnecessary reconnects)
  const wsRef    = useRef<WebSocket | null>(null);
  const genRef   = useRef(0);
  const keyRef   = useRef<CryptoKey | null>(null);
  const pwRef    = useRef<string | undefined>(opts.password);
  const nameRef  = useRef(opts.nickname);
  const colorRef = useRef(opts.color);
  const closedRef   = useRef(false);
  const attemptRef  = useRef(0);
  const wasDownRef  = useRef(false);
  const timerRef    = useRef<number | undefined>(undefined);
  const peersRef    = useRef(peers); peersRef.current = peers;
  const cb = useRef(opts); cb.current = opts;     // latest callbacks

  const sendRaw = useCallback((msg: any) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);
  const getBuffered = useCallback(() => wsRef.current?.bufferedAmount ?? 0, []);

  const connect = useCallback(() => {
    const gen = ++genRef.current;
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${window.location.host}/ws/${slug}`);
    wsRef.current = ws;
    setConn(attemptRef.current > 0 ? "reconnecting" : "connecting");

    ws.onopen = () => { if (gen === genRef.current && attemptRef.current === 0) setConn("waiting"); };

    ws.onmessage = async (e: MessageEvent) => {
      if (gen !== genRef.current) return;
      const msg = JSON.parse(e.data as string);

      if (msg.type === "hello") {
        if (msg.protected) {
          setEnc(true);
          const pw = pwRef.current;
          if (pw) {
            try {
              const { key: k, verifier } = await deriveKeys(pw, msg.pwSalt, msg.verifierSalt);
              keyRef.current = k; setKey(k);
              sendRaw({ type: "auth", name: nameRef.current, color: colorRef.current, verifier });
            } catch { setNeedPassword(true); setPwError("Could not derive key."); }
          } else {
            setNeedPassword(true);
          }
        } else {
          const pw = msg.isCreator ? pwRef.current : "";
          if (pw) {
            const pwSalt = randomSaltB64(), verifierSalt = randomSaltB64();
            const { key: k, verifier } = await deriveKeys(pw, pwSalt, verifierSalt);
            keyRef.current = k; setKey(k); setEnc(true);
            sendRaw({ type: "auth", name: nameRef.current, color: colorRef.current, verifier, pwSalt, verifierSalt });
          } else {
            setEnc(false);
            sendRaw({ type: "auth", name: nameRef.current, color: colorRef.current });
          }
        }
        return;
      }

      if (msg.type === "auth-fail") {
        keyRef.current = null; setKey(null);
        setNeedPassword(true); setPwError("Wrong password. Try again.");
        return;
      }

      if (msg.type === "init") {
        attemptRef.current = 0;
        setMyId(msg.myId);
        setExp(msg.expiresAt ?? null);
        setNeedPassword(false); setPwError(null);
        const obj: Record<string, PeerState> = {};
        for (const p of msg.peers as { id: string; name: string; color: string }[]) {
          obj[p.id] = { text: "", img: null, name: p.name, color: p.color, typingUntil: 0 };
        }
        setPeers(obj);
        setConn(msg.peers.length > 0 ? "live" : "waiting");
        if (wasDownRef.current) { wasDownRef.current = false; cb.current.onReconnected?.(); }
        return;
      }
      if (msg.type === "joined") {
        setPeers((p) => ({ ...p, [msg.id]: { text: "", img: null, name: msg.name, color: msg.color, typingUntil: 0 } }));
        setConn("live");
        cb.current.onJoin?.(msg.id, msg.name);
        return;
      }
      if (msg.type === "left") {
        const nm = peersRef.current[msg.id]?.name ?? "Someone";
        setPeers((p) => { const n = { ...p }; delete n[msg.id]; return n; });
        cb.current.onLeave?.(msg.id, nm);
        return;
      }
      if (msg.type === "expiry") { setExp(msg.expiresAt ?? null); return; }
      if (msg.type === "rename") {
        setPeers((p) => (p[msg.id] ? { ...p, [msg.id]: { ...p[msg.id], name: msg.name } } : p));
        return;
      }

      setConn("live");
      if (msg.type === "text") {
        let text = msg.text ?? "";
        if (msg.iv !== undefined) {
          try { text = await decStr(keyRef.current!, { iv: msg.iv, ct: msg.ct }); }
          catch { text = "🔒 (could not decrypt)"; }
        }
        setPeers((p) => (p[msg.id]
          ? { ...p, [msg.id]: { ...p[msg.id], text, typingUntil: Date.now() + TYPING_MS } }
          : { ...p, [msg.id]: { text, img: null, name: "Peer", color: "#8b5cf6", typingUntil: 0 } }));
        return;
      }
      if (msg.type === "img") {
        let img: string | null = msg.img ?? null;
        if (msg.iv !== undefined) {
          try { img = await decStr(keyRef.current!, { iv: msg.iv, ct: msg.ct }); }
          catch { img = null; }
        }
        setPeers((p) => (p[msg.id]
          ? { ...p, [msg.id]: { ...p[msg.id], img } }
          : { ...p, [msg.id]: { text: "", img, name: "Peer", color: "#8b5cf6", typingUntil: 0 } }));
        return;
      }
      if (typeof msg.type === "string" && msg.type.startsWith("file-")) {
        cb.current.onFileMsg?.(msg, peersRef.current[msg.id]?.name ?? "Peer");
      }
    };

    ws.onclose = (e: CloseEvent) => {
      if (gen !== genRef.current) return;
      if (e.code === 4002) { setExpired(true); setConn("disconnected"); return; }
      if (e.code === 4001) { setConn("disconnected"); return; }   // auth-fail → wait for password
      if (closedRef.current) return;                              // intentional leave/unmount
      // unexpected drop → reconnect with backoff
      if (!wasDownRef.current) { wasDownRef.current = true; cb.current.onReconnecting?.(); }
      setConn("reconnecting");
      const delay = Math.min(1000 * 2 ** attemptRef.current, 8000);
      attemptRef.current++;
      timerRef.current = window.setTimeout(() => { if (!closedRef.current) connect(); }, delay);
    };
    ws.onerror = () => { /* close handler drives reconnect */ };
  }, [slug, sendRaw]);

  useEffect(() => {
    closedRef.current = false;
    attemptRef.current = 0;
    wasDownRef.current = false;
    connect();
    return () => {
      genRef.current++;
      closedRef.current = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      wsRef.current?.close();
    };
  }, [connect]);

  // ── senders ──
  const sendText = useCallback(async (val: string) => {
    const k = keyRef.current;
    if (k) { const e = await encStr(k, val); sendRaw({ type: "text", iv: e.iv, ct: e.ct }); }
    else sendRaw({ type: "text", text: val });
  }, [sendRaw]);

  const sendImg = useCallback(async (dataUrl: string) => {
    const k = keyRef.current;
    if (k) { const e = await encStr(k, dataUrl); sendRaw({ type: "img", iv: e.iv, ct: e.ct }); }
    else sendRaw({ type: "img", img: dataUrl });
  }, [sendRaw]);

  const rename = useCallback((name: string) => {
    nameRef.current = name;
    sendRaw({ type: "rename", name: name.trim() || "Guest" });
  }, [sendRaw]);

  const submitPassword = useCallback((pw: string) => {
    pwRef.current = pw;
    setPwError(null); setNeedPassword(false);
    genRef.current++;
    wsRef.current?.close();
    attemptRef.current = 0;
    connect();
  }, [connect]);

  const leave = useCallback(() => {
    closedRef.current = true;
    genRef.current++;
    if (timerRef.current) window.clearTimeout(timerRef.current);
    wsRef.current?.close();
  }, []);

  return {
    conn, myId, peers, encrypted, key, expiresAt, expired, needPassword, pwError,
    sendRaw, getBuffered, sendText, sendImg, rename, submitPassword, leave,
  };
}
