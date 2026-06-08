// Chunked file transfer over the room WebSocket.
//
// The server only relays — it never reassembles. The sender slices a file into
// 64 KiB chunks (lazily, so memory stays bounded), optionally AES-GCM-encrypts
// each chunk, base64s it and ships it. Receivers collect chunks keyed by
// (senderId, fileId) and build a Blob once complete, exposing a download URL.
//
// Open and protected rooms share one code path: chunks carry an `iv` only when
// encrypted, and the receiver branches on its presence.

import { useEffect, useRef, useState } from "react";
import { encBytes, decBytes, encStr, decStr, bufToB64, b64ToBuf } from "./crypto";

const CHUNK = 65536;                 // 64 KiB raw (~90 KB per frame after enc+b64)
const HIGH_WATER = 4 * 1024 * 1024;  // pause sending while the socket is this full

export type Outgoing = {
  fid: string;
  name: string;
  size: number;
  sent: number;   // chunks sent
  total: number;  // total chunks
  rate: number;   // smoothed bytes/sec
  status: "sending" | "done" | "aborted";
};

export type Incoming = {
  fid: string;
  from: string;
  fromName: string;
  name: string;
  size: number;
  mime: string;
  received: number;
  total: number;
  rate: number;   // smoothed bytes/sec
  status: "receiving" | "done" | "interrupted" | "error";
  url?: string;
};

type PartRec = { parts: (ArrayBuffer | undefined)[]; mime: string; name: string; size: number };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useTransfers(
  send: (m: any) => void,
  key: CryptoKey | null,
  getBuffered: () => number,
) {
  // Refs kept in sync every render → no stale closures inside async loops.
  const sendRef = useRef(send); sendRef.current = send;
  const keyRef  = useRef(key);  keyRef.current  = key;
  const bufRef  = useRef(getBuffered); bufRef.current = getBuffered;

  const [outgoing, setOutgoing] = useState<Record<string, Outgoing>>({});
  const [incoming, setIncoming] = useState<Record<string, Incoming>>({});

  const parts   = useRef(new Map<string, PartRec>());
  const aborted = useRef(new Set<string>());
  const urls    = useRef<string[]>([]);
  const meter   = useRef(new Map<string, { t: number; b: number; r: number }>());

  // EWMA throughput meter → bytes/sec, smoothed so the number doesn't jitter.
  function rateFor(k: string, bytesDone: number): number {
    const now = Date.now();
    const prev = meter.current.get(k);
    if (!prev) { meter.current.set(k, { t: now, b: bytesDone, r: 0 }); return 0; }
    const dt = (now - prev.t) / 1000;
    if (dt < 0.05) return prev.r;                       // too soon to re-measure
    const inst = Math.max(0, (bytesDone - prev.b) / dt);
    const r = prev.r ? prev.r * 0.7 + inst * 0.3 : inst;
    meter.current.set(k, { t: now, b: bytesDone, r });
    return r;
  }

  // Revoke every object URL we minted when the component unmounts.
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); }, []);

  function finalize(k: string) {
    const rec = parts.current.get(k);
    if (!rec) return;                       // already finalized / unknown
    parts.current.delete(k);
    const blob = new Blob(rec.parts.filter(Boolean) as ArrayBuffer[], { type: rec.mime });
    const url = URL.createObjectURL(blob);
    urls.current.push(url);
    setIncoming((i) => (i[k] ? { ...i, [k]: { ...i[k], status: "done", received: i[k].total, url } } : i));
  }

  async function handleMessage(msg: any, fromName: string) {
    const from = msg.id as string;
    const k = `${from}:${msg.fid}`;

    if (msg.type === "file-meta") {
      const total = Number(msg.chunks) || 0;
      // Register the record SYNCHRONOUSLY (before any await) so chunks that race
      // ahead of the async filename-decrypt below aren't dropped.
      parts.current.set(k, { parts: new Array(total), mime: "application/octet-stream", name: "file", size: Number(msg.size) || 0 });
      setIncoming((i) => ({
        ...i,
        [k]: { fid: msg.fid, from, fromName, name: "file", size: Number(msg.size) || 0,
               mime: "application/octet-stream", received: 0, total, rate: 0, status: "receiving" },
      }));

      let name = String(msg.name ?? "file");
      let mime = String(msg.mime ?? "application/octet-stream");
      if (msg.metaCt && keyRef.current) {
        try {
          const o = JSON.parse(await decStr(keyRef.current, { iv: msg.metaIv, ct: msg.metaCt }));
          name = String(o.name); mime = String(o.mime || "application/octet-stream");
        } catch { name = "(encrypted file)"; }
      }
      const rec = parts.current.get(k);
      if (rec) { rec.name = name; rec.mime = mime; }
      setIncoming((i) => (i[k] ? { ...i, [k]: { ...i[k], name, mime } } : i));
      return;
    }

    if (msg.type === "file-chunk") {
      const rec = parts.current.get(k);
      if (!rec) return;
      try {
        const buf = msg.iv
          ? await decBytes(keyRef.current!, { iv: msg.iv, ct: msg.data })
          : b64ToBuf(msg.data);
        rec.parts[msg.seq] = buf;
        const received = rec.parts.reduce((n, p) => n + (p ? 1 : 0), 0);
        const rate = rateFor(k, rec.size ? Math.min(received * CHUNK, rec.size) : received * CHUNK);
        setIncoming((i) => (i[k] ? { ...i, [k]: { ...i[k], received, rate } } : i));
        if (received >= rec.parts.length) finalize(k);
      } catch {
        parts.current.delete(k);
        setIncoming((i) => (i[k] ? { ...i, [k]: { ...i[k], status: "error" } } : i));
      }
      return;
    }

    if (msg.type === "file-done") { finalize(k); return; }

    if (msg.type === "file-abort") {
      parts.current.delete(k);
      setIncoming((i) => (i[k] ? { ...i, [k]: { ...i[k], status: "interrupted" } } : i));
    }
  }

  function onPeerLeft(id: string) {
    for (const k of [...parts.current.keys()]) if (k.startsWith(id + ":")) parts.current.delete(k);
    setIncoming((i) => {
      const n = { ...i };
      for (const k in n) if (n[k].from === id && n[k].status === "receiving") n[k] = { ...n[k], status: "interrupted" };
      return n;
    });
  }

  async function sendFile(file: File) {
    const fid = crypto.randomUUID();
    const total = Math.max(1, Math.ceil(file.size / CHUNK));
    const key = keyRef.current;

    setOutgoing((o) => ({ ...o, [fid]: { fid, name: file.name, size: file.size, sent: 0, total, rate: 0, status: "sending" } }));

    const meta: any = { type: "file-meta", fid, size: file.size, chunks: total, chunkSize: CHUNK };
    if (key) {
      const e = await encStr(key, JSON.stringify({ name: file.name, mime: file.type }));
      meta.metaIv = e.iv; meta.metaCt = e.ct;
    } else {
      meta.name = file.name; meta.mime = file.type || "application/octet-stream";
    }
    sendRef.current(meta);

    for (let seq = 0; seq < total; seq++) {
      if (aborted.current.has(fid)) {
        aborted.current.delete(fid);
        sendRef.current({ type: "file-abort", fid });
        setOutgoing((o) => (o[fid] ? { ...o, [fid]: { ...o[fid], status: "aborted" } } : o));
        return;
      }
      while (bufRef.current() > HIGH_WATER) await sleep(15);   // backpressure

      const buf = await file.slice(seq * CHUNK, (seq + 1) * CHUNK).arrayBuffer();
      const chunk: any = { type: "file-chunk", fid, seq };
      if (key) {
        const e = await encBytes(key, buf);
        chunk.data = e.ct; chunk.iv = e.iv;
      } else {
        chunk.data = bufToB64(buf);
      }
      sendRef.current(chunk);
      const rate = rateFor(`out:${fid}`, Math.min((seq + 1) * CHUNK, file.size));
      setOutgoing((o) => (o[fid] ? { ...o, [fid]: { ...o[fid], sent: seq + 1, rate } } : o));
    }

    sendRef.current({ type: "file-done", fid });
    setOutgoing((o) => (o[fid] ? { ...o, [fid]: { ...o[fid], status: "done", rate: 0 } } : o));
  }

  function abortSend(fid: string) { aborted.current.add(fid); }

  return { outgoing, incoming, sendFile, abortSend, handleMessage, onPeerLeft };
}
