/**
 * Telegram alerts without a database. When a follower turns alerts on, the bot hands back a token
 * that names their chat and the vault, signed with a key derived from the bot token. Whoever holds
 * it can ask the server to describe a transaction to that one chat; the server reads the message
 * from the transaction's own program events, so the token can't be used to send arbitrary text.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

function key(): Buffer {
  return createHash("sha256").update(`coattail-alerts:${process.env.TELEGRAM_BOT_TOKEN ?? ""}`).digest();
}

function mac(chatId: number, vault: string): string {
  return createHmac("sha256", key()).update(`${chatId}:${vault}`).digest("base64url").slice(0, 22);
}

/** Group chats have negative ids; "n" marks the sign. */
export function alertToken(chatId: number, vault: string): string {
  return `${chatId < 0 ? "n" : ""}${Math.abs(chatId).toString(36)}.${mac(chatId, vault)}`;
}

/** The chat a token was issued to, if it is genuine and for this vault. */
export function verifyAlertToken(token: string, vault: string): number | null {
  const m = /^(n?)([0-9a-z]{1,14})\.([A-Za-z0-9_-]{22})$/.exec(token);
  if (!m) return null;
  const abs = parseInt(m[2], 36);
  if (!Number.isSafeInteger(abs) || abs <= 0) return null;
  const chatId = m[1] ? -abs : abs;
  const want = Buffer.from(mac(chatId, vault));
  const got = Buffer.from(m[3]);
  return want.length === got.length && timingSafeEqual(want, got) ? chatId : null;
}

/** At most `limit` alerts per token in a rolling window (per server instance; best effort). */
const sent = new Map<string, number[]>();
export function allowAlert(token: string, limit = 20, windowMs = 10 * 60_000): boolean {
  const now = Date.now();
  const recent = (sent.get(token) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) return false;
  recent.push(now);
  sent.set(token, recent);
  if (sent.size > 5_000) sent.clear();
  return true;
}
