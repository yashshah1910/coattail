import { handleUpdate, telegramEnabled, webhookSecret } from "@/lib/telegram/bot";

export const runtime = "nodejs";

/** Telegram webhook. Only requests carrying the secret set by /api/telegram/setup are handled. */
export async function POST(req: Request) {
  if (!telegramEnabled()) return Response.json({ error: "The Telegram bot isn't set up on this server." }, { status: 503 });
  if (req.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret()) return new Response(null, { status: 401 });
  try {
    await handleUpdate(await req.json());
  } catch (err) {
    // Answer 200 anyway so Telegram doesn't retry the same update forever.
    console.error("telegram update failed", err);
  }
  return Response.json({ ok: true });
}
