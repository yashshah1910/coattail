import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, PublicKey } from "@solana/web3.js";

import { RPC_URL } from "@/config";
import { rateLimited } from "@/lib/ai/client";
import { fetchBalances } from "@/lib/phoenix";
import { addComment, listComments } from "@/lib/server/store";
import { READ_ONLY_MESSAGE, SNAPSHOT } from "@/lib/snapshot";
import { commentMessage, freshTimestamp, verifySignature, type Comment } from "@/lib/social";
import { fetchVault, totalShares } from "@/lib/vault";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const comments = await listComments(address);
  return Response.json({ comments: [...comments].reverse() }, { headers: { "cache-control": "no-store" } });
}

/**
 * Post a comment. The wallet signs the text; the server checks on-chain whether the wallet is the
 * caller or holds shares, so readers can tell holders from passers-by.
 */
export async function POST(req: Request, { params }: { params: Promise<{ address: string }> }) {
  if (SNAPSHOT) return Response.json({ error: READ_ONLY_MESSAGE }, { status: 403 });
  if (rateLimited(req, 6)) return Response.json({ error: "You're posting fast. Wait a minute." }, { status: 429 });
  const { address } = await params;
  let body: { wallet?: unknown; text?: unknown; signedAt?: unknown; signature?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 500) return Response.json({ error: "Write up to 500 characters." }, { status: 400 });
  const signedAt = String(body.signedAt ?? "");
  const signature = String(body.signature ?? "");
  let vaultKey: PublicKey;
  let wallet: PublicKey;
  try {
    vaultKey = new PublicKey(address);
    wallet = new PublicKey(String(body.wallet));
  } catch {
    return Response.json({ error: "Not a valid address." }, { status: 400 });
  }
  if (!freshTimestamp(signedAt)) return Response.json({ error: "The signature is too old. Sign again." }, { status: 400 });
  if (!verifySignature(commentMessage(address, text, signedAt), signature, wallet.toBase58())) {
    return Response.json({ error: "The signature doesn't match this wallet." }, { status: 403 });
  }

  const connection = new Connection(RPC_URL, "confirmed");
  const vault = await fetchVault(connection, vaultKey).catch(() => null);
  if (!vault) return Response.json({ error: "No Coattail vault at this address." }, { status: 404 });

  let role: Comment["role"] = "visitor";
  let share = 0;
  const isCaller = wallet.equals(vault.caller);
  try {
    const [balances, ata] = await Promise.all([
      fetchBalances(connection, vault),
      connection.getAccountInfo(getAssociatedTokenAddressSync(vault.shareMint, wallet, true)),
    ]);
    const held = (ata && ata.data.length >= 72 ? ata.data.readBigUInt64LE(64) : 0n) + (isCaller ? vault.callerShares : 0n);
    const total = totalShares(vault, balances.followerSupply);
    share = total > 0n ? Number(held) / Number(total) : 0;
    role = isCaller ? "caller" : held > 0n ? "holder" : "visitor";
  } catch {
    role = isCaller ? "caller" : "visitor";
  }

  const comment: Comment = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    vault: address,
    wallet: wallet.toBase58(),
    text,
    signedAt,
    signature,
    role,
    share,
  };
  await addComment(comment);
  return Response.json({ comment });
}
