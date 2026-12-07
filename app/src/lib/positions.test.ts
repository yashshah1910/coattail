import { Keypair, PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import type { EventRecord } from "./events";
import { followerCount, holderFlows, holderPnl } from "./positions";

const vault = Keypair.generate().publicKey;
const caller = Keypair.generate().publicKey;
const alice = Keypair.generate().publicKey;
const bob = Keypair.generate().publicKey;

let slot = 0;
const dep = (owner: PublicKey, usdc: number, shares: number, isCaller = false): EventRecord => ({
  event: { name: "Deposited", vault, owner, isCaller, amount: BigInt(usdc * 1e6), shares: BigInt(shares * 1e6), navBefore: 0n, totalSharesAfter: 0n },
  signature: `s${++slot}`,
  slot,
  blockTime: 1_000 + slot,
});
const wd = (owner: PublicKey, usdc: number, shares: number, isCaller = false): EventRecord => ({
  event: { name: "Withdrawn", vault, owner, isCaller, amount: BigInt(usdc * 1e6), shares: BigInt(shares * 1e6), navBefore: 0n, totalSharesAfter: 0n },
  signature: `s${++slot}`,
  slot,
  blockTime: 1_000 + slot,
});

describe("holderFlows and holderPnl", () => {
  it("sums one holder's deposits and withdrawals only", () => {
    const events = [dep(caller, 500, 500, true), dep(alice, 2000, 2000), dep(bob, 100, 100), wd(alice, 515, 500)];
    const f = holderFlows(events, alice);
    expect(f.deposited).toBe(2_000_000_000n);
    expect(f.withdrawn).toBe(515_000_000n);
    expect(f.since).toBe(events[1].blockTime);
  });

  it("counts gains already withdrawn in profit and loss", () => {
    const f = holderFlows([dep(alice, 2000, 2000), wd(alice, 515, 500)], alice);
    // 1,500 shares left at 1.03 = 1,545; plus 515 out; minus 2,000 in = +60.
    const p = holderPnl(f, 1_500_000_000n, 1.03);
    expect(p.value).toBeCloseTo(1545, 6);
    expect(p.netIn).toBeCloseTo(1485, 6);
    expect(p.pnl).toBeCloseTo(60, 6);
    expect(p.pnlFraction).toBeCloseTo(0.03, 6);
  });

  it("has no return fraction without deposits on record", () => {
    expect(holderPnl(holderFlows([], alice), 0n, 1).pnlFraction).toBeNull();
  });
});

describe("followerCount", () => {
  it("counts followers still holding shares, never the caller", () => {
    const events = [
      dep(caller, 500, 500, true),
      dep(caller, 50, 50), // the caller using the follower form still isn't a follower
      dep(alice, 2000, 2000),
      dep(bob, 100, 100),
      wd(bob, 101, 100),
    ];
    expect(followerCount(events, caller)).toBe(1);
  });
});
