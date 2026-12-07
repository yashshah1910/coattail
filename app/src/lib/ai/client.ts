import Anthropic from "@anthropic-ai/sdk";

/**
 * Server-only Anthropic client. The key comes from the server's environment (ANTHROPIC_API_KEY,
 * e.g. in app/.env.local, which git ignores); it is never sent to the browser.
 */
export function aiEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  client ??= new Anthropic();
  return client;
}

/** A small per-IP limit so a public deployment can't be used as a free proxy. */
const hits = new Map<string, number[]>();
export function rateLimited(req: Request, perMinute: number): boolean {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > perMinute;
}

export function aiErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The assistant's API key was rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "The assistant is busy. Try again in a moment.";
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the assistant. Check the server's network.";
  if (err instanceof Anthropic.APIError) return `The assistant failed (${err.status ?? "error"}).`;
  return "The assistant failed.";
}
