import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import type { WalletContextState } from "@solana/wallet-adapter-react";

import { IS_LOCAL_RPC, IS_MAINNET, RPC_URL } from "@/config";
import { reportSentTransaction } from "./alertsClient";
import { describeProgramError } from "./coattail";
import { READ_ONLY_MESSAGE, SNAPSHOT } from "./snapshot";

/** Build, sign (via the connected wallet), send and confirm a transaction. Returns the signature. */
export async function sendAndConfirm(
  connection: Connection,
  wallet: WalletContextState,
  instructions: TransactionInstruction[],
): Promise<string> {
  if (!wallet.publicKey) throw new Error("Connect a wallet first.");
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const tx = new Transaction({ feePayer: wallet.publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
  if (SNAPSHOT) {
    // Hosted sandbox: the demo wallets hold no keys and the sandbox doesn't check signatures. The
    // transaction runs immediately against the session's state, so there is nothing to confirm.
    if (wallet.wallet?.adapter.name !== "Demo wallet") throw new Error(READ_ONLY_MESSAGE);
    return connection.sendRawTransaction(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
  }
  const signature = await wallet.sendTransaction(tx, connection, { preflightCommitment: "confirmed" });
  await waitForConfirmation(connection, signature, lastValidBlockHeight);
  // Telegram chats connected in this browser hear about it (the server reads it from the chain).
  if (IS_MAINNET) reportSentTransaction(signature);
  return signature;
}

/**
 * Polls the signature's status rather than subscribing over a websocket: on mainnet the app reaches
 * the chain through this site's /api/rpc, which carries plain requests only.
 */
export async function waitForConfirmation(connection: Connection, signature: string, lastValidBlockHeight: number): Promise<void> {
  for (;;) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const s = value[0];
    if (s?.err) throw new Error(`Transaction failed: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return;
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
      throw new Error("The transaction expired before it was confirmed. Nothing changed; try again.");
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** Turn wallet / RPC / program errors into one readable sentence. */
export function explainError(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  // Wallet adapter errors wrap the RPC error in `.error`.
  for (let i = 0; i < 3 && cur; i++) {
    if (cur instanceof Error) parts.push(cur.message);
    const logs = (cur as { logs?: unknown }).logs;
    if (Array.isArray(logs)) parts.push(...logs.map(String));
    cur = (cur as { error?: unknown }).error;
  }
  const text = parts.join("\n");

  const anchor = /Error Code: (\w+)\. Error Number: (\d+)/.exec(text);
  if (anchor) return describeProgramError(Number(anchor[2])) ?? anchor[1];
  if (/User rejected|rejected the request/i.test(text)) return "You cancelled the request in your wallet.";
  if (/insufficient lamports|Attempt to debit an account but found no record/i.test(text))
    return "Not enough SOL in this wallet to pay transaction fees.";
  const custom = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (custom) {
    const code = parseInt(custom[1], 16);
    const ours = describeProgramError(code);
    if (ours) return ours;
    // SPL Token error 1 is "insufficient funds".
    if (code === 1 && /Tokenkeg|insufficient funds/i.test(text)) return "Not enough tokens in this wallet.";
    return `The transaction failed (program error ${code}).`;
  }
  if (/insufficient funds/i.test(text)) return "Not enough tokens in this wallet.";
  return parts[0] || "Something went wrong. Check the browser console for details.";
}

export function explorerTxUrl(signature: string): string {
  const cluster = IS_LOCAL_RPC
    ? `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : /devnet/.test(RPC_URL)
      ? "?cluster=devnet"
      : "";
  return `https://explorer.solana.com/tx/${signature}${cluster}`;
}

export function explorerAddressUrl(address: PublicKey | string): string {
  const cluster = IS_LOCAL_RPC
    ? `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`
    : /devnet/.test(RPC_URL)
      ? "?cluster=devnet"
      : "";
  return `https://explorer.solana.com/address/${typeof address === "string" ? address : address.toBase58()}${cluster}`;
}

/** The Coattail program error code in a failed transaction, if the program threw one. */
export function programErrorCode(e: unknown): number | null {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let i = 0; i < 3 && cur; i++) {
    if (cur instanceof Error) parts.push(cur.message);
    const logs = (cur as { logs?: unknown }).logs;
    if (Array.isArray(logs)) parts.push(...logs.map(String));
    cur = (cur as { error?: unknown }).error;
  }
  const text = parts.join("\n");
  const anchor = /Error Number: (\d+)/.exec(text);
  if (anchor) return Number(anchor[1]);
  const custom = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (custom) return parseInt(custom[1], 16);
  // A transaction that landed and failed: "Transaction failed: {"InstructionError":[1,{"Custom":6012}]}".
  const landed = /"Custom":(\d+)/.exec(text);
  return landed ? Number(landed[1]) : null;
}
