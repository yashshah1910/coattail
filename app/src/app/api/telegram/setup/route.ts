import { createHash, timingSafeEqual } from "node:crypto";

import { configureBot, telegramEnabled } from "@/lib/telegram/bot";

export const runtime = "nodejs";

/** The setup key is sha256 of the bot token (`echo -n "$TOKEN" | shasum -a 256`), so only whoever holds the token can run setup. */
function keyMatches(given: string | null): boolean {
  if (!given) return false;
  const want = createHash("sha256").update(process.env.TELEGRAM_BOT_TOKEN ?? "").digest("hex");
  const a = Buffer.from(given.toLowerCase());
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * GET without a key: whether the bot is on. GET with `?key=<sha256 of the token>`: point the bot at
 * this deployment and set its commands and menu button (safe to repeat).
 */
export async function GET(req: Request) {
  if (!telegramEnabled()) return Response.json({ enabled: false, error: "Set TELEGRAM_BOT_TOKEN to turn the bot on." }, { status: 503 });
  const key = new URL(req.url).searchParams.get("key");
  if (!key) return Response.json({ enabled: true });
  if (!keyMatches(key)) return Response.json({ error: "Wrong setup key." }, { status: 403 });
  try {
    const { username, webhook, changed } = await configureBot();
    return Response.json({ enabled: true, bot: `https://t.me/${username}`, webhook, changed });
  } catch (err) {
    return Response.json({ enabled: true, error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
