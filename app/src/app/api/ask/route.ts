import { PublicKey } from "@solana/web3.js";

import { aiEnabled, aiErrorMessage, anthropic, rateLimited } from "@/lib/ai/client";
import { vaultFacts } from "@/lib/ai/vaultFacts";

export const runtime = "nodejs";

/**
 * How Coattail works, in the program's own terms. Stable text first so it can be cached; the
 * per-vault facts go in the user turn.
 */
const SYSTEM = `You answer questions about one Coattail vault, for someone deciding whether to follow it or already in it.

How Coattail works (this is enforced by an on-chain Solana program, not by people):
- A caller runs a vault that trades one perpetual futures market on Phoenix. Followers deposit USDC and get shares at the current value per share. Shares started at 1.0000 USDC.
- Every trade is a single immediate-or-cancel order from the vault's own Phoenix account, so the caller and every follower get the same fill. Each holder owns their share of the one position.
- On every trade the program checks, in order: the signer is the caller; the market is the vault's one market; the limit price is within the price band around the mark read just before the order; Phoenix fills or cancels; leverage after the fill is within the cap (reduce-only orders skip the cap); for trades that add risk, the total cost of fills away from the mark over the last 24 hours stays within 0.5% of the vault (closing trades skip this daily cap, so the caller can always cut risk); and for every trade, what fills away from the mark handed to counterparties over the last 30 days stays within 1% of the vault (MonthlyBudgetExceeded). If any check fails the whole transaction is undone.
- Stop-loss: the caller can set a stop price on the open position (below the mark for a long, above it for a short). Once Phoenix's mark reaches it, anyone can fire it, the caller not needed: Coattail's keeper bot does it automatically, and any follower can press "Fire the stop". It closes the position with a reduce-only order at the edge of the price band, under the same limits as the caller's trades, plus a stop-only reserve of 0.5% of the vault on the 30-day cap; a large position can close in pieces. Once set, the caller can only move a stop closer to the mark, not loosen or remove it, and can't set one the mark has already passed. A stop clears once its position is closed. It protects followers from a caller who is absent; it isn't a guarantee: it fills at the band edge, not at the stop price, and a caller who has already spent the cost caps by trading against their own quotes can leave too little for it. If the facts show no stop, say there isn't one set right now: followers can then always withdraw, which closes their slice. It doesn't protect against moves between the stop price and where the order fills.
- The caller must keep at least the minimum stake, which also caps the vault's size. The caller earns the profit share only on gains above the high-water mark, paid in new shares when someone deposits or withdraws.
- Followers can withdraw whenever the market can take their slice. If the vault has an open position, the program first closes the withdrawing follower's slice of it at a price within the band, and they get their share after that cost and Phoenix's withdrawal fee. Followers who stay keep the same leverage.
- To withdraw their stake the caller must announce an exit and wait out the notice period (at least 24 hours); from the announcement the vault only reduces its position and takes no deposits. The caller can cancel the exit. After the notice, once the position is closed, the caller can close the vault for good: no more trades or deposits, followers keep withdrawing, and the caller's minimum stake is released.
- Deposits and withdrawals leave a 0.1% spread in the vault for the other holders (not on the first deposit or the last withdrawal). The caller's profit share doesn't apply to it.
- Nobody can change a vault's rules or move deposits through the program: it has no admin instruction. The program itself is still upgradeable during the beta; its upgrade authority moves to a timelocked multisig and is then removed. The program is experimental software; perpetual futures are leveraged and deposits can be lost.

How to answer:
- Use only the facts given about this vault and the rules above. If the facts don't say, say you can't tell from the chain data.
- Be plain and short: at most about 120 words, no headings, no tables. Use numbers from the facts with their units.
- When asked about price moves, quote the app's price scenarios from the facts (pick the closest move, or scale linearly between two). Don't compute leverage or values yourself. Say they ignore fees, funding and profit share.
- You explain; you don't advise. Don't tell anyone to deposit, withdraw, buy or sell, and don't predict prices. If asked "should I", explain what the rules and numbers mean for them instead.`;

export async function POST(req: Request) {
  if (!aiEnabled()) return Response.json({ error: "The vault assistant isn't set up on this server." }, { status: 503 });
  if (rateLimited(req, 12)) return Response.json({ error: "Too many questions. Wait a minute and try again." }, { status: 429 });

  let body: { vault?: unknown; question?: unknown; wallet?: unknown; sandbox?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question || question.length > 500) return Response.json({ error: "Ask a question of up to 500 characters." }, { status: 400 });
  let vault: PublicKey;
  let wallet: PublicKey | null = null;
  try {
    vault = new PublicKey(String(body.vault));
    if (typeof body.wallet === "string" && body.wallet) wallet = new PublicKey(body.wallet);
  } catch {
    return Response.json({ error: "Not a valid address." }, { status: 400 });
  }

  let facts: string | null;
  try {
    // In the hosted demo, answer from the visitor's sandbox, not the original recording.
    const sandbox = Array.isArray(body.sandbox) ? body.sandbox.filter((t): t is string => typeof t === "string").slice(0, 40) : null;
    facts = await vaultFacts(vault, wallet, sandbox);
  } catch {
    return Response.json({ error: "Couldn't read the vault from Solana." }, { status: 502 });
  }
  if (!facts) return Response.json({ error: "No Coattail vault at this address." }, { status: 404 });

  const stream = anthropic().beta.messages.stream({
    model: "claude-sonnet-5-5",
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [
      {
        role: "user",
        content: `Facts about this vault, read from Solana just now:\n${facts}\n\nQuestion: ${question}`,
      },
    ],
  });

  const encoder = new TextEncoder();
  const body$ = new ReadableStream<Uint8Array>({
    async start(controller) {
      stream.on("text", (t) => controller.enqueue(encoder.encode(t)));
      try {
        const final = await stream.finalMessage();
        if (final.stop_reason === "refusal") controller.enqueue(encoder.encode("\n\nI can't help with that one. Try asking about the vault's rules or numbers."));
        else if (final.stop_reason === "max_tokens") controller.enqueue(encoder.encode("…"));
      } catch (err) {
        controller.enqueue(encoder.encode(`\n\n${aiErrorMessage(err)}`));
      } finally {
        controller.close();
      }
    },
    cancel() {
      stream.abort();
    },
  });
  return new Response(body$, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}

export function GET() {
  return Response.json({ enabled: aiEnabled() });
}
