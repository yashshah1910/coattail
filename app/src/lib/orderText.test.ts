import { describe, expect, it } from "vitest";

import { toFormFill, type OrderContext, type ParsedOrder } from "./orderText";

const ctx: OrderContext = { position: 20, mark: 62, bandLo: 61.38, bandHi: 62.62, maxBuy: 100.17, maxSell: 140.17, step: 0.01 };
const base: ParsedOrder = {
  understood: true,
  side: "buy",
  size_kind: "units",
  size_value: 20,
  price_kind: "band_edge",
  price_value: null,
  reduce_only: false,
  note: null,
};

describe("toFormFill", () => {
  it("buys at the top of the band by default", () => {
    expect(toFormFill(base, ctx)).toEqual({ side: "buy", size: "20", price: "62.62", reduceOnly: false, note: null });
  });

  it("converts dollars to units at the mark, rounding down to the step", () => {
    expect(toFormFill({ ...base, size_kind: "usd", size_value: 1000 }, ctx)).toMatchObject({ size: "16.12" });
  });

  it("uses the side's max within the cap", () => {
    expect(toFormFill({ ...base, side: "sell", size_kind: "max", size_value: null }, ctx)).toMatchObject({ side: "sell", size: "140.17", price: "61.38" });
  });

  it("closes half the position on the opposite side, reduce-only, whatever side the model said", () => {
    expect(toFormFill({ ...base, side: "buy", size_kind: "fraction_of_position", size_value: 0.5 }, ctx)).toEqual({
      side: "sell",
      size: "10",
      price: "61.38",
      reduceOnly: true,
      note: null,
    });
  });

  it("refuses to close a flat position and rejects non-orders", () => {
    expect(toFormFill({ ...base, size_kind: "close_all" }, { ...ctx, position: 0 })).toHaveProperty("error");
    expect(toFormFill({ ...base, understood: false }, ctx)).toHaveProperty("error");
  });

  it("keeps an explicit limit price", () => {
    expect(toFormFill({ ...base, price_kind: "price", price_value: 61.9 }, ctx)).toMatchObject({ price: "61.90" });
  });
});
