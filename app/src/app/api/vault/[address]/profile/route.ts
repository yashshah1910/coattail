import { Connection, PublicKey } from "@solana/web3.js";

import { RPC_URL } from "@/config";
import { rateLimited } from "@/lib/ai/client";
import { getProfile, putProfile } from "@/lib/server/store";
import { READ_ONLY_MESSAGE, SNAPSHOT } from "@/lib/snapshot";
import { cleanProfile, freshTimestamp, profileMessage, profileProblems, verifySignature, type StoredProfile } from "@/lib/social";
import { fetchVault } from "@/lib/vault";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return Response.json({ profile: await getProfile(address) }, { headers: { "cache-control": "no-store" } });
}

/** Save the caller's profile. Only the vault's caller wallet can sign it. */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  if (SNAPSHOT) return Response.json({ error: READ_ONLY_MESSAGE }, { status: 403 });
  if (rateLimited(req, 10)) return Response.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  const { address } = await params;
  let body: { profile?: Record<string, unknown>; signedAt?: unknown; signature?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  let vaultKey: PublicKey;
  try {
    vaultKey = new PublicKey(address);
  } catch {
    return Response.json({ error: "Not a valid vault address." }, { status: 400 });
  }
  const profile = cleanProfile(body.profile ?? {});
  const problems = profileProblems(profile);
  if (problems.length) return Response.json({ error: problems[0] }, { status: 400 });
  const signedAt = String(body.signedAt ?? "");
  const signature = String(body.signature ?? "");
  if (!freshTimestamp(signedAt)) return Response.json({ error: "The signature is too old. Sign again." }, { status: 400 });

  const vault = await fetchVault(new Connection(RPC_URL, "confirmed"), vaultKey).catch(() => null);
  if (!vault) return Response.json({ error: "No Coattail vault at this address." }, { status: 404 });
  const caller = vault.caller.toBase58();
  if (!verifySignature(profileMessage(address, profile, signedAt), signature, caller)) {
    return Response.json({ error: "Only this vault's caller can sign its profile." }, { status: 403 });
  }

  // A handle that changed loses its verification; one that didn't keeps it.
  const prev = await getProfile(address);
  const verified: StoredProfile["verified"] = {};
  if (prev?.verified.x && prev.x === profile.x) verified.x = prev.verified.x;
  if (prev?.verified.telegram && prev.telegram === profile.telegram) verified.telegram = prev.verified.telegram;

  const stored: StoredProfile = { ...profile, vault: address, caller, signedAt, signature, verified };
  await putProfile(stored);
  return Response.json({ profile: stored });
}
