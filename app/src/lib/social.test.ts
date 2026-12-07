import { ed25519 } from "@noble/curves/ed25519";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import { cleanProfile, commentMessage, encodeSignature, freshTimestamp, profileProblems, verifySignature } from "./social";

describe("wallet-signed messages", () => {
  const kp = Keypair.generate();
  const wallet = kp.publicKey.toBase58();
  const sign = (m: string) => encodeSignature(ed25519.sign(new TextEncoder().encode(m), kp.secretKey.slice(0, 32)));

  it("verifies the wallet's own signature and rejects edits or another wallet", () => {
    const msg = commentMessage("Vault1", "Nice fill on that entry", "2026-12-07T15:00:00.000Z");
    const sig = sign(msg);
    expect(verifySignature(msg, sig, wallet)).toBe(true);
    expect(verifySignature(msg.replace("Nice", "Bad"), sig, wallet)).toBe(false);
    expect(verifySignature(msg, sig, Keypair.generate().publicKey.toBase58())).toBe(false);
    expect(verifySignature(msg, "not-a-signature", wallet)).toBe(false);
  });

  it("only accepts recent timestamps", () => {
    expect(freshTimestamp(new Date().toISOString())).toBe(true);
    expect(freshTimestamp(new Date(Date.now() - 60 * 60_000).toISOString())).toBe(false);
    expect(freshTimestamp("yesterday")).toBe(false);
  });
});

describe("caller profiles", () => {
  it("strips @ from handles and checks their shape", () => {
    const p = cleanProfile({ name: " Rahul ", x: "@rahul_trades", telegram: "@solswing", website: "https://rahul.dev" });
    expect(p).toMatchObject({ name: "Rahul", x: "rahul_trades", telegram: "solswing" });
    expect(profileProblems(p)).toEqual([]);
    expect(profileProblems({ ...p, x: "way_too_long_handle_here" })).toHaveLength(1);
    expect(profileProblems({ ...p, website: "http://insecure.example" })).toHaveLength(1);
  });
});
