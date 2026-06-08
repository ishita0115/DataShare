// End-to-end encryption helpers for password-protected rooms.
//
// A room password is turned (client-side only) into two independent values via
// PBKDF2 with *different* salts:
//   • an AES-GCM-256 key  — encrypts all content; never leaves SubtleCrypto.
//   • a verifier          — sent to the server purely to gate entry. Because the
//                           salt differs from the key's, it leaks nothing about
//                           the key.
// The server stores only the verifier + the two salts, never the password or key.
//
// INVARIANT: every encrypt uses a FRESH random 12-byte IV. Reusing an IV under
// the same GCM key is catastrophic (leaks plaintext XOR + allows forgery), so we
// generate one per message/chunk and never cache it.

export type Enc = { iv: string; ct: string }; // both base64

const PBKDF2_ITERS = 250_000;
const IV_BYTES = 12;
const SALT_BYTES = 16;

const enc = new TextEncoder();
const dec = new TextDecoder();

// ── base64 <-> bytes (chunked so 64 KB buffers don't blow the call stack) ─────
export function bufToB64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    bin += String.fromCharCode(...bytes.subarray(i, i + STEP));
  }
  return btoa(bin);
}

export function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export function randomSaltB64(): string {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return bufToB64(salt.buffer);
}

// ── key + verifier derivation ─────────────────────────────────────────────────
export async function deriveKeys(
  password: string,
  pwSaltB64: string,
  verifierSaltB64: string,
): Promise<{ key: CryptoKey; verifier: string }> {
  const base = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey", "deriveBits"],
  );

  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: b64ToBuf(pwSaltB64), iterations: PBKDF2_ITERS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false, // non-extractable
    ["encrypt", "decrypt"],
  );

  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: b64ToBuf(verifierSaltB64), iterations: PBKDF2_ITERS, hash: "SHA-256" },
    base,
    256,
  );

  return { key, verifier: bufToB64(bits) };
}

// ── per-message AES-GCM ────────────────────────────────────────────────────────
export async function encBytes(key: CryptoKey, data: ArrayBuffer): Promise<Enc> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data);
  return { iv: bufToB64(iv.buffer), ct: bufToB64(ct) };
}

export async function decBytes(key: CryptoKey, e: Enc): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(b64ToBuf(e.iv)) },
    key,
    b64ToBuf(e.ct),
  );
}

export async function encStr(key: CryptoKey, plain: string): Promise<Enc> {
  return encBytes(key, enc.encode(plain).buffer as ArrayBuffer);
}

export async function decStr(key: CryptoKey, e: Enc): Promise<string> {
  return dec.decode(await decBytes(key, e));
}
