import { rateLimited } from "@/lib/ai/client";
import { getProfile, markVerified } from "@/lib/server/store";
import { checkTelegramProof, checkXProof } from "@/lib/server/verifySocial";
import { READ_ONLY_MESSAGE, SNAPSHOT } from "@/lib/snapshot";

export const runtime = "nodejs";

/**
 * Verify a social account in the caller's profile from a public post containing the vault
 * address. Anyone may trigger a check; it can only confirm what the post already proves.
 */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  if (SNAPSHOT) return Response.json({ error: READ_ONLY_MESSAGE }, { status: 403 });
  if (rateLimited(req, 10)) return Response.json({ error: "Too many checks. Wait a minute." }, { status: 429 });
  const { address } = await params;
  let body: { kind?: unknown; url?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  const kind = body.kind === "x" || body.kind === "telegram" ? body.kind : null;
  const url = typeof body.url === "string" ? body.url.slice(0, 300) : "";
  if (!kind || !url) return Response.json({ error: "Say which account and paste the post link." }, { status: 400 });

  const profile = await getProfile(address);
  const handle = kind === "x" ? profile?.x : profile?.telegram;
  if (!profile || !handle) return Response.json({ error: `Add your ${kind === "x" ? "X handle" : "Telegram channel"} to the profile and save it first.` }, { status: 400 });

  const check = kind === "x" ? await checkXProof(url, handle, address) : await checkTelegramProof(url, handle, address);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 422 });
  return Response.json({ profile: await markVerified(address, kind, check.proofUrl) });
}
