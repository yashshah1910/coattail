import { Connection, PublicKey, Transaction } from "@solana/web3.js";

import { PHOENIX_COMPUTE_UNITS, RPC_URL, marketLabel } from "@/config";
import { loadMarket } from "@/lib/markets";
import { ACTIONS_CORS_HEADERS, MIN_DEPOSIT_MICRO, PRESET_DEPOSITS, actionError, actionsJson, parseUsdcAmount } from "@/lib/actions";
import { computeBudgetIx, createAtaIdempotentIx, depositIx } from "@/lib/coattail";
import { bpsToMultiple, bpsToPercent, formatDuration } from "@/lib/format";
import { getProfile } from "@/lib/server/store";
import { READ_ONLY_MESSAGE, SNAPSHOT } from "@/lib/snapshot";
import { fetchVault, type Vault } from "@/lib/vault";

type Params = { params: Promise<{ vault: string }> };

function parseVault(raw: string): PublicKey | null {
  try {
    return new PublicKey(raw);
  } catch {
    return null;
  }
}

async function load(raw: string): Promise<{ vault: Vault; connection: Connection } | Response> {
  const address = parseVault(raw);
  if (!address) return actionError("That is not a vault address.");
  const connection = new Connection(RPC_URL, "confirmed");
  const vault = await fetchVault(connection, address).catch(() => null);
  if (!vault) return actionError("Vault not found on this network.", 404);
  return { vault, connection };
}

export async function OPTIONS() {
  return new Response(null, { headers: ACTIONS_CORS_HEADERS });
}

/** The Blink card: what the vault is, its rules in one line, and deposit buttons. */
export async function GET(req: Request, { params }: Params) {
  const { vault: raw } = await params;
  const loaded = await load(raw);
  if (loaded instanceof Response) return loaded;
  const { vault } = loaded;
  const origin = new URL(req.url).origin;
  const m = vault.mandate;
  await loadMarket(new Connection(RPC_URL, "confirmed"), vault.phoenix.market);
  const market = marketLabel(vault.phoenix.market);
  const profile = await getProfile(raw).catch(() => null);
  const href = (amount: string) => `${origin}/api/actions/follow/${raw}?amount=${amount}`;

  const winding = vault.status !== "Active";
  return actionsJson({
    type: "action",
    icon: `${origin}/vault/${raw}/opengraph-image`,
    title: profile?.name ? `Follow ${profile.name}'s ${market} vault on Coattail` : `Follow a ${market} vault on Coattail`,
    description:
      `One Phoenix order for everyone in the vault, same fill as the caller. Rules enforced on-chain: ` +
      `max ${bpsToMultiple(m.maxLeverageBps)} leverage, ±${bpsToPercent(m.priceBandBps)} price band, ` +
      `caller keeps ≥${bpsToPercent(m.minCallerStakeBps)}, ${bpsToPercent(m.profitShareBps)} of gains above the ` +
      `high-water mark, ${formatDuration(Number(m.callerNoticeSecs))} exit notice. Withdraw your share whenever the market can take it; your slice of any open trade is closed first, inside the price band.`,
    label: "Deposit",
    // The hosted read-only demo can't take deposits, so it says so instead of offering buttons that fail.
    disabled: winding || SNAPSHOT,
    ...(SNAPSHOT
      ? { error: { message: READ_ONLY_MESSAGE } }
      : winding
        ? { error: { message: "The caller announced an exit; this vault takes no new deposits." } }
        : {}),
    links: {
      actions: [
        ...PRESET_DEPOSITS.map((a) => ({ type: "transaction", label: `Deposit ${a} USDC`, href: href(String(a)) })),
        {
          type: "transaction",
          label: "Deposit",
          href: href("{amount}"),
          parameters: [{ name: "amount", label: "USDC amount (at least 1)", type: "number", required: true, min: 1 }],
        },
      ],
    },
  });
}

/** Build the deposit transaction for the wallet that clicked. The program still enforces every rule. */
export async function POST(req: Request, { params }: Params) {
  if (SNAPSHOT) return actionError(READ_ONLY_MESSAGE, 403);
  const { vault: raw } = await params;
  const loaded = await load(raw);
  if (loaded instanceof Response) return loaded;
  const { vault, connection } = loaded;

  const amount = parseUsdcAmount(new URL(req.url).searchParams.get("amount"));
  if (amount === null) return actionError("Enter a USDC amount greater than zero, with up to 6 decimals.");
  if (amount < MIN_DEPOSIT_MICRO) return actionError("Deposits must be at least 1 USDC.");
  if (vault.status !== "Active") return actionError("This vault takes no new deposits: the caller has announced an exit or closed it.");

  let account: PublicKey;
  try {
    const body = (await req.json()) as { account?: string };
    account = new PublicKey(body.account ?? "");
  } catch {
    return actionError("Missing or invalid wallet account.");
  }

  const tx = new Transaction().add(
    computeBudgetIx(PHOENIX_COMPUTE_UNITS),
    createAtaIdempotentIx(account, account, vault.shareMint),
    depositIx(vault, account, amount),
  );
  tx.feePayer = account;
  tx.recentBlockhash = (await connection.getLatestBlockhash("confirmed")).blockhash;

  return actionsJson({
    type: "transaction",
    transaction: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
    message: `Depositing ${Number(amount) / 1e6} USDC. You receive vault shares at the current NAV and can withdraw whenever the market can take your slice.`,
  });
}
