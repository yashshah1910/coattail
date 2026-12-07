import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";

import type { EventRecord } from "./events";
import { maxDrawdown, trackRecord } from "./trackRecord";

describe("maxDrawdown", () => {
  it("measures the largest fall from a running high", () => {
    expect(maxDrawdown([1, 1.1, 0.99, 1.2, 1.08])).toBeCloseTo(0.1, 6); // 1.1 -> 0.99
    expect(maxDrawdown([1, 1.01, 1.02])).toBe(0);
    expect(maxDrawdown([])).toBe(0);
  });
});

describe("trackRecord", () => {
  const vault = Keypair.generate().publicKey;
  let slot = 0;
  const trade = (position: number, filled = 100): EventRecord => ({
    event: {
      name: "Traded",
      vault,
      side: 0,
      requestedBaseLots: 100n,
      filledBaseLots: BigInt(filled),
      filledQuoteLots: 0n,
      limitPriceTicks: 0n,
      markPriceTicks: 0n,
      positionBaseLots: BigInt(position),
      equity: 0n,
    },
    signature: `s${++slot}`,
    slot,
    blockTime: 1_000 + slot,
  });

  it("counts filled trades, the reducing ones, and the start time", () => {
    const r = trackRecord([trade(2000), trade(3000), trade(1000), trade(1000, 0), trade(-500)], [1, 1.05, 1.02]);
    expect(r.trades).toBe(4); // the unfilled order doesn't count
    expect(r.reducingShare).toBeCloseTo(0.5, 6); // 3000 -> 1000 and 1000 -> -500
    expect(r.since).toBe(1_001);
    expect(r.maxDrawdown).toBeCloseTo(1 - 1.02 / 1.05, 6);
  });
});

describe("navHistory start", () => {
  it("starts the record at 1.0 per share on the first deposit", async () => {
    const { navHistory } = await import("./events");
    const vault = Keypair.generate().publicKey;
    const first: EventRecord = {
      event: { name: "Deposited", vault, owner: vault, isCaller: true, amount: 500_000_000n, shares: 500_000_000n, navBefore: 0n, totalSharesAfter: 500_000_000n },
      signature: "a",
      slot: 1,
      blockTime: 1,
    };
    const pts = navHistory([first]);
    expect(pts).toHaveLength(1);
    expect(pts[0]).toMatchObject({ navPerShare: 1, nav: 500 });
  });
});
