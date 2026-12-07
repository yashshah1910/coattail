import { describe, expect, it } from "vitest";

import { minPayout } from "./withdrawals";

describe("minPayout", () => {
  it("when flat, only the Phoenix fee and a small buffer come off", () => {
    const p = minPayout({ shares: 1_000_000_000n, totalShares: 2_000_000_000n, navPerShare: 1, positionValueMicro: 0n, tolerance: 0.0025 });
    expect(p.value).toBeCloseTo(1000, 6);
    expect(p.slice).toBe(0);
    expect(Number(p.minMicro) / 1e6).toBeCloseTo(1000 - 1 - 0.5 - 1, 6); // spread, fee, buffer
  });

  it("allows the unwind to cost at most the tolerance on the withdrawer's slice", () => {
    // 40% of the vault, which holds a $3,000 position: the slice is $1,200; 0.25% of it is $3.
    const p = minPayout({ shares: 2_000_000_000n, totalShares: 5_000_000_000n, navPerShare: 1, positionValueMicro: -3_000_000_000n, tolerance: 0.0025 });
    expect(p.slice).toBeCloseTo(1200, 6);
    expect(Number(p.minMicro) / 1e6).toBeCloseTo(2000 - 2 - 3 - 0.5 - 2, 6);
  });

  it("never goes below zero", () => {
    expect(minPayout({ shares: 100n, totalShares: 100n, navPerShare: 1, positionValueMicro: 0n, tolerance: 0.01 }).minMicro).toBe(0n);
  });
});
