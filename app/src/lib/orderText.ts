/**
 * Turns parsed order fields (from /api/parse-order) into the caller console's form values, using
 * the live position, mark and band. Deterministic: the model only names intent; sizes and prices
 * are computed here.
 */
export type ParsedOrder = {
  understood: boolean;
  side: "buy" | "sell";
  size_kind: "units" | "usd" | "max" | "close_all" | "fraction_of_position";
  size_value: number | null;
  price_kind: "band_edge" | "mark" | "price";
  price_value: number | null;
  reduce_only: boolean;
  note: string | null;
};

export type OrderContext = {
  /** Signed position in units (positive long). */
  position: number;
  mark: number;
  bandLo: number;
  bandHi: number;
  /** Largest size on each side that keeps leverage under the cap. */
  maxBuy: number;
  maxSell: number;
  /** Size step in units, e.g. 0.01. */
  step: number;
};

export type FormFill = { side: "buy" | "sell"; size: string; price: string; reduceOnly: boolean; note: string | null };

const roundDown = (v: number, step: number) => Math.floor(v / step + 1e-9) * step;
const fmt = (v: number, step: number) => {
  const decimals = Math.max(0, Math.round(-Math.log10(step)));
  return v.toFixed(decimals).replace(/\.?0+$/, "") || "0";
};

export function toFormFill(p: ParsedOrder, c: OrderContext): FormFill | { error: string } {
  if (!p.understood) return { error: "That didn't read as an order. Try something like \"buy 20 SOL at the edge\"." };
  let side = p.side;
  let reduceOnly = p.reduce_only;
  let units: number;
  switch (p.size_kind) {
    case "units":
      units = p.size_value ?? 0;
      break;
    case "usd":
      units = (p.size_value ?? 0) / c.mark;
      break;
    case "max":
      units = side === "buy" ? c.maxBuy : c.maxSell;
      break;
    case "close_all":
    case "fraction_of_position": {
      if (c.position === 0) return { error: "The vault has no open position to close." };
      side = c.position > 0 ? "sell" : "buy";
      reduceOnly = true;
      const f = p.size_kind === "close_all" ? 1 : Math.min(1, Math.max(0, p.size_value ?? 0));
      units = Math.abs(c.position) * f;
      break;
    }
  }
  units = roundDown(units, c.step);
  if (!(units > 0)) return { error: "That works out to less than the smallest order size." };

  let price: number;
  if (p.price_kind === "price" && p.price_value && p.price_value > 0) price = p.price_value;
  else if (p.price_kind === "mark") price = c.mark;
  else price = side === "buy" ? c.bandHi : c.bandLo;

  return { side, size: fmt(units, c.step), price: price.toFixed(2), reduceOnly, note: p.note };
}
