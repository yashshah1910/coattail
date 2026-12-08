/**
 * Telegram bot: lets followers browse vaults, read a vault's rules and numbers, and ask the vault
 * assistant from a chat, where callers already talk to their followers. Server-only. It is switched
 * on by setting TELEGRAM_BOT_TOKEN; without it every entry point reports that it is off.
 */
import { createHash } from "node:crypto";

import { Connection, PublicKey } from "@solana/web3.js";

import { IS_MAINNET, RPC_URL, SANDBOX_SITE, SITE_URL, marketLabel, marketParamsFor } from "@/config";
import { fetchVaultEvents } from "@/lib/events";
import { formatNumber } from "@/lib/format";
import { loadMarket } from "@/lib/markets";
import { fetchLiveState, lotsToUnits } from "@/lib/phoenix";
import { followerCount } from "@/lib/positions";
import { alertToken } from "@/lib/server/alerts";
import { allProfiles, getProfile } from "@/lib/server/store";
import { SNAPSHOT } from "@/lib/snapshot";
import { callerStakeFraction, fetchAllVaults, fetchVault, type Vault } from "@/lib/vault";

import { HELP, findAddress, parseCommand, vaultCard, vaultList, type VaultSummary } from "./format";

export function telegramEnabled(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN);
}

/** Telegram echoes this in a header on every webhook call, so only Telegram can drive the bot. */
export function webhookSecret(): string {
  return createHash("sha256").update(`coattail-webhook:${process.env.TELEGRAM_BOT_TOKEN ?? ""}`).digest("hex").slice(0, 48);
}

export async function tg<T = unknown>(method: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
  if (!json.ok) throw new Error(`Telegram ${method}: ${json.description ?? res.status}`);
  return json.result as T;
}

// ---------- Reading vaults ----------

async function summarize(connection: Connection, vault: Vault, name: string | null, withFollowers: boolean): Promise<VaultSummary> {
  await loadMarket(connection, vault.phoenix.market);
  const live = await fetchLiveState(connection, vault).catch(() => null);
  const m = marketParamsFor(vault.phoenix.market);
  const size = live?.asset ? lotsToUnits(live.asset.baseLots, m) : 0;
  let followers: number | null = null;
  if (withFollowers) {
    const events = await fetchVaultEvents(connection, vault.address).catch(() => null);
    followers = events ? followerCount(events, vault.caller) : null;
  }
  return {
    address: vault.address.toBase58(),
    market: marketLabel(vault.phoenix.market),
    caller: vault.caller.toBase58(),
    callerName: name,
    status: vault.status,
    sinceLaunch: live?.navKnown ? live.navPerShare - 1 : null,
    valueUsd: live?.navKnown ? Number(live.nav) / 1e6 : null,
    callerStake: callerStakeFraction(vault, live?.followerSupply ?? 0n),
    followers,
    position: !live?.asset ? null : size === 0 ? "Flat" : `${size > 0 ? "Long" : "Short"} ${formatNumber(Math.abs(size), 2)} ${m.symbol}`,
    mandate: {
      maxLeverageBps: vault.mandate.maxLeverageBps,
      priceBandBps: vault.mandate.priceBandBps,
      profitShareBps: vault.mandate.profitShareBps,
      minCallerStakeBps: vault.mandate.minCallerStakeBps,
      callerNoticeSecs: Number(vault.mandate.callerNoticeSecs),
    },
  };
}

async function listVaults(): Promise<VaultSummary[]> {
  const connection = new Connection(RPC_URL, "confirmed");
  const [vaults, profiles] = await Promise.all([fetchAllVaults(connection), allProfiles().catch(() => ({}) as Record<string, { name?: string }>)]);
  const rows = await Promise.all(
    vaults.slice(0, 10).map((v) => summarize(connection, v, profiles[v.address.toBase58()]?.name || null, false)),
  );
  return rows.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
}

async function oneVault(address: string): Promise<VaultSummary | null> {
  let key: PublicKey;
  try {
    key = new PublicKey(address);
  } catch {
    return null;
  }
  const connection = new Connection(RPC_URL, "confirmed");
  const vault = await fetchVault(connection, key).catch(() => null);
  if (!vault) return null;
  const profile = await getProfile(address).catch(() => null);
  return summarize(connection, vault, profile?.name || null, true);
}

// ---------- Replies ----------

type Button = { text: string; url?: string; web_app?: { url: string } };

/** Mini App buttons only work in private chats; groups get plain links. */
function open(text: string, path: string, privateChat: boolean): Button {
  const url = `${SITE_URL}${path}`;
  return privateChat ? { text, web_app: { url } } : { text, url };
}

async function send(chatId: number, text: string, rows: Button[][] = []): Promise<void> {
  await tg("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}),
  });
}

async function replyVault(chatId: number, address: string, privateChat: boolean, quietIfNone = false): Promise<void> {
  const v = await oneVault(address);
  // In groups, addresses that aren't vaults (token mints, wallets) get no reply at all.
  if (!v) return quietIfNone ? undefined : send(chatId, "No Coattail vault at that address.");
  const share = `https://t.me/share/url?url=${encodeURIComponent(`${SITE_URL}/vault/${v.address}`)}&text=${encodeURIComponent(`${v.market} vault on Coattail: same fill as the caller, rules enforced on-chain.`)}`;
  await send(chatId, vaultCard(v), [
    [open("Open the vault", `/vault/${v.address}`, privateChat)],
    [{ text: "Share with a friend", url: share }],
  ]);
}

async function replyAsk(chatId: number, rest: string): Promise<void> {
  const address = findAddress(rest);
  const question = address ? rest.replace(address, "").replace(/https?:\/\/\S+/, "").trim() : "";
  if (!address || !question) return send(chatId, "Ask like this: /ask &lt;vault address&gt; what happens if SOL drops 10%?");
  await tg("sendChatAction", { chat_id: chatId, action: "typing" }).catch(() => {});
  const res = await fetch(`${SITE_URL}/api/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ vault: address, question: question.slice(0, 500) }),
  });
  const text = res.ok ? await res.text() : (((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "The assistant isn't available right now.");
  await tg("sendMessage", { chat_id: chatId, text: text.slice(0, 4000) });
}

async function replyAlerts(chatId: number, address: string | null, privateChat: boolean, fromId: number | undefined): Promise<void> {
  if (!address) return send(chatId, "Send it like this: /alerts &lt;vault address or link&gt;");
  // In a group, the link that connects alerts is posted for everyone to see, so only admins may ask.
  if (!privateChat) {
    const member = fromId ? await tg<{ status: string }>("getChatMember", { chat_id: chatId, user_id: fromId }).catch(() => null) : null;
    if (!member || !["creator", "administrator"].includes(member.status)) return send(chatId, "Only this group's admins can turn on alerts here.");
  }
  const v = await oneVault(address);
  if (!v) {
    // The bot runs on mainnet; a sandbox vault's "Get alerts" button lands here too, so offer its link.
    if (!IS_MAINNET) return send(chatId, "No Coattail vault at that address.");
    return send(
      chatId,
      `<b>Alerts for a sandbox vault</b>\nThat address isn't a mainnet vault. If it's one from the sandbox, tap below once to connect it (the link works for 24 hours), then trade as the caller there.`,
      [[{ text: "Connect my sandbox", url: `${SANDBOX_SITE}/vault/${address}?alerts=${alertToken(chatId, address)}` }]],
    );
  }
  const title = `<b>Alerts for the ${v.market} vault by ${v.callerName ? v.callerName.replace(/[<>&]/g, "") : "its caller"}</b>`;
  if (!SNAPSHOT) {
    // Mainnet: the browser that connects keeps the token and reports the vault's transactions,
    // which the server reads from the chain. The caller's own browser sends each trade as it lands.
    const link = `${SITE_URL}/vault/${v.address}?alerts=${alertToken(chatId, v.address)}`;
    return send(
      chatId,
      `${title}\n${privateChat ? "You'll get a message here" : "This group will get a message"} when the caller trades, announces an exit or closes the vault, and when a stop fires, with the fill followers got.\n\nTap below once on the device the caller trades from. Each message is read from the transaction on Solana, so it can't be faked.`,
      [[{ text: "Connect alerts", url: link }]],
    );
  }
  // The hosted sandbox lives in the visitor's browser, so the browser sends what happens there.
  // It gets a token that can only describe that vault's own transactions to this chat.
  const link = `${SITE_URL}/vault/${v.address}?alerts=${alertToken(chatId, v.address)}`;
  return send(
    chatId,
    `${title}\n${privateChat ? "You'll get a message here" : "This group will get a message"} when the caller trades, announces an exit or closes the vault, with the fill followers got.\n\nThis is the hosted sandbox, where trades happen in your browser: tap below once to connect it (the link works for 24 hours), then trade as the caller.`,
    [[{ text: "Connect my sandbox", url: link }]],
  );
}

const COMMANDS = [
  { command: "vaults", description: "List vaults with their performance" },
  { command: "vault", description: "Rules and numbers for one vault" },
  { command: "ask", description: "Ask about a vault, answered from on-chain data" },
  { command: "alerts", description: "Get a message when a vault's caller trades or exits" },
  { command: "help", description: "What Coattail is" },
];

/** Keep the command menu current after a deploy adds a command (once per server instance). */
let commandsChecked = false;
async function syncCommands(): Promise<void> {
  if (commandsChecked) return;
  commandsChecked = true;
  const have = await tg<{ command: string }[]>("getMyCommands", {});
  if (COMMANDS.some((c) => !have.some((h) => h.command === c.command))) await tg("setMyCommands", { commands: COMMANDS });
}

type Update = { message?: { chat: { id: number; type: string }; from?: { id: number }; text?: string } };

export async function handleUpdate(update: Update): Promise<void> {
  const msg = update.message;
  if (!msg?.text) return;
  await syncCommands().catch(() => {});
  const chatId = msg.chat.id;
  const privateChat = msg.chat.type === "private";
  const command = parseCommand(msg.text);

  if (!command) {
    // Pasted links and addresses get the vault card; other chatter in groups is ignored.
    const address = findAddress(msg.text);
    if (address) return replyVault(chatId, address, privateChat, !privateChat);
    if (privateChat) return send(chatId, HELP);
    return;
  }
  switch (command.cmd) {
    case "start": {
      // t.me/<bot>?start=a_<vault> turns on alerts for that vault.
      if (command.rest.startsWith("a_")) return replyAlerts(chatId, findAddress(command.rest.slice(2)), privateChat, msg.from?.id);
      // t.me/<bot>?start=<vault> deep links open straight on that vault.
      const address = findAddress(command.rest);
      if (address) return replyVault(chatId, address, privateChat);
      return send(chatId, HELP, [[open("Browse vaults", "/vaults", privateChat)]]);
    }
    case "vaults": {
      const vaults = await listVaults();
      return send(
        chatId,
        vaultList(vaults),
        vaults.map((v, i) => [open(`${i + 1}. ${v.market}${v.callerName ? ` by ${v.callerName}` : ""}`, `/vault/${v.address}`, privateChat)]),
      );
    }
    case "vault": {
      const address = findAddress(command.rest);
      if (!address) return send(chatId, "Send it like this: /vault &lt;vault address or link&gt;");
      return replyVault(chatId, address, privateChat);
    }
    case "ask":
      return replyAsk(chatId, command.rest);
    case "alerts":
      return replyAlerts(chatId, findAddress(command.rest), privateChat, msg.from?.id);
    case "help":
      return send(chatId, HELP);
    default:
      if (privateChat) return send(chatId, HELP);
  }
}

/** Point Telegram at this deployment and set the bot's commands, description and menu button. */
export async function configureBot(): Promise<{ username: string; webhook: string; changed: boolean }> {
  const me = await tg<{ username: string }>("getMe", {});
  const webhook = `${SITE_URL}/api/telegram`;
  // Already pointed here: nothing to do, so repeated calls cost one cheap read.
  const info = await tg<{ url?: string }>("getWebhookInfo", {});
  if (info.url === webhook) return { username: me.username, webhook, changed: false };
  await tg("setWebhook", { url: webhook, secret_token: webhookSecret(), allowed_updates: ["message"] });
  await tg("setMyCommands", { commands: COMMANDS });

  await tg("setMyShortDescription", {
    short_description: "Follow a perps trader with the same fill and rules enforced on Solana.",
  });
  await tg("setMyDescription", {
    description:
      "Coattail vaults let you follow a perps trader without handing them your money. One Phoenix order for the whole vault gives every follower the caller's exact fill, and a Solana program enforces leverage, price and exit rules. Browse vaults, read their rules, and ask questions here.",
  });
  await tg("setChatMenuButton", { menu_button: { type: "web_app", text: "Open Coattail", web_app: { url: `${SITE_URL}/vaults` } } });
  return { username: me.username, webhook, changed: true };
}
