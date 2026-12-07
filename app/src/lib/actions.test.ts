import { describe, expect, it } from "vitest";

import { parseUsdcAmount } from "./actions";

describe("parseUsdcAmount", () => {
  it("parses whole and fractional USDC into micro-USDC", () => {
    expect(parseUsdcAmount("50")).toBe(50_000_000n);
    expect(parseUsdcAmount("12.5")).toBe(12_500_000n);
    expect(parseUsdcAmount("0.000001")).toBe(1n);
    expect(parseUsdcAmount(" 7 ")).toBe(7_000_000n);
  });

  it("rejects zero, negatives, too many decimals and junk", () => {
    for (const bad of [null, "", "0", "0.0", "-5", "1.0000001", "1e3", "abc", "{amount}", "1,000"]) {
      expect(parseUsdcAmount(bad)).toBeNull();
    }
  });
});
