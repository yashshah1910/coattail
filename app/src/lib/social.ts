/**
 * Caller profiles and vault comments. Both live off-chain, but every one is signed by a wallet:
 * the exact text below is what the wallet signs, so anyone can check who wrote it. Shared by the
 * browser (to build the message) and the server (to verify it).
 */
import { ed25519 } from "@noble/curves/ed25519";
import { PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export type CallerProfile = {
  name: string;
  bio: string;
  /** X handle without @. */
  x: string;
  /** Telegram channel or group username without @. */
  telegram: string;
  /** https URL. */
  website: string;
};

export const EMPTY_PROFILE: CallerProfile = { name: "", bio: "", x: "", telegram: "", website: "" };

export type StoredProfile = CallerProfile & {
  vault: string;
  caller: string;
  signedAt: string;
  signature: string;
  verified: { x?: string; telegram?: string };
};

export type Comment = {
  id: string;
  vault: string;
  wallet: string;
  text: string;
  signedAt: string;
  signature: string;
  /** Role when the comment was posted, checked on-chain by the server. */
  role: "caller" | "holder" | "visitor";
  /** Share of the vault the commenter held when posting, 0-1. */
  share: number;
};

export function profileProblems(p: CallerProfile): string[] {
  const out: string[] = [];
  if (p.name.length > 40) out.push("Keep the name to 40 characters.");
  if (p.bio.length > 280) out.push("Keep the bio to 280 characters.");
  if (p.x && !/^[A-Za-z0-9_]{1,15}$/.test(p.x)) out.push("An X handle is 1-15 letters, numbers or underscores.");
  if (p.telegram && !/^[A-Za-z0-9_]{5,32}$/.test(p.telegram)) out.push("A Telegram username is 5-32 letters, numbers or underscores.");
  if (p.website && !/^https:\/\/[^\s]{3,100}$/.test(p.website)) out.push("The website must start with https://.");
  return out;
}

export function cleanProfile(p: Partial<CallerProfile>): CallerProfile {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  return { name: s(p.name), bio: s(p.bio), x: s(p.x).replace(/^@/, ""), telegram: s(p.telegram).replace(/^@/, ""), website: s(p.website) };
}

export function profileMessage(vault: string, p: CallerProfile, signedAt: string): string {
  return [
    "Coattail caller profile",
    `Vault: ${vault}`,
    `Signed at: ${signedAt}`,
    `Name: ${p.name}`,
    `Bio: ${p.bio}`,
    `X: ${p.x}`,
    `Telegram: ${p.telegram}`,
    `Website: ${p.website}`,
  ].join("\n");
}

export function commentMessage(vault: string, text: string, signedAt: string): string {
  return ["Coattail comment", `Vault: ${vault}`, `Signed at: ${signedAt}`, "", text].join("\n");
}

/** The line a caller posts on X or Telegram to prove the account is theirs. */
export function proofText(vault: string): string {
  return `I run the Coattail vault ${vault}`;
}

export function encodeSignature(sig: Uint8Array): string {
  return bs58.encode(sig);
}

export function verifySignature(message: string, signature: string, wallet: string): boolean {
  try {
    return ed25519.verify(bs58.decode(signature), new TextEncoder().encode(message), new PublicKey(wallet).toBytes());
  } catch {
    return false;
  }
}

/** Signed messages must be fresh, so an old signature can't be replayed later. */
export function freshTimestamp(signedAt: string, maxAgeMs = 10 * 60_000): boolean {
  const t = Date.parse(signedAt);
  return Number.isFinite(t) && Math.abs(Date.now() - t) <= maxAgeMs;
}
