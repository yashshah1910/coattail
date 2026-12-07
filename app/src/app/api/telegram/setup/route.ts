import { configureBot, telegramEnabled } from "@/lib/telegram/bot";

export const runtime = "nodejs";

/**
 * Points the bot at this deployment and sets its commands and menu button. Safe to call again:
 * every call sets the same values. Run it once after adding TELEGRAM_BOT_TOKEN.
 */
export async function GET() {
  if (!telegramEnabled()) return Response.json({ enabled: false, error: "Set TELEGRAM_BOT_TOKEN to turn the bot on." }, { status: 503 });
  try {
    const { username, webhook, changed } = await configureBot();
    return Response.json({ enabled: true, bot: `https://t.me/${username}`, webhook, changed });
  } catch (err) {
    return Response.json({ enabled: true, error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
