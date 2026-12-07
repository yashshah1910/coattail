import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";

import { aiEnabled, aiErrorMessage, anthropic, rateLimited } from "@/lib/ai/client";

export const runtime = "nodejs";

/**
 * Turns a caller's words ("buy 20 sol at the edge", "close half the long") into order-form fields.
 * It only fills the form: the caller still reviews it and signs, and the program checks every rule.
 */
const Order = z.object({
  understood: z.boolean().describe("False if the text isn't an order for this market."),
  side: z.enum(["buy", "sell"]),
  size_kind: z.enum(["units", "usd", "max", "close_all", "fraction_of_position"]),
  size_value: z.number().nullable().describe("Units of the asset for 'units', dollars for 'usd', 0-1 for 'fraction_of_position', else null."),
  price_kind: z.enum(["band_edge", "mark", "price"]),
  price_value: z.number().nullable().describe("Limit price in USD when price_kind is 'price', else null."),
  reduce_only: z.boolean(),
  note: z.string().nullable().describe("One short sentence if something was ambiguous or assumed; else null."),
});

type ParsedOrder = z.infer<typeof Order>;

const SYSTEM = `You turn a trader's short instruction into fields for an order form on a perpetual futures market. Output only the fields.

Rules:
- "buy", "long", "add to the long" mean side buy; "sell", "short", "trim the long", "take profit on the long" mean side sell.
- Closing or reducing an existing position sets reduce_only true. "Close", "flatten", "exit" the whole position: size_kind close_all, and side is the opposite of the current position.
- "half", "a third", "25%" of the position: size_kind fraction_of_position with size_value 0-1, reduce_only true, side opposite the position.
- A dollar amount ("$5k", "5000 usd") is size_kind usd. A number of coins is size_kind units. "Max", "as much as allowed", "full size" is size_kind max.
- Price: "at the edge", "aggressive", "market", "fill it" or no price means band_edge. "At the mark" means mark. A number is price.
- If the text isn't a trade instruction, set understood false.`;

export async function POST(req: Request) {
  if (!aiEnabled()) return Response.json({ error: "Not set up on this server." }, { status: 503 });
  if (rateLimited(req, 20)) return Response.json({ error: "Too many requests. Wait a minute." }, { status: 429 });
  let body: { text?: unknown; symbol?: unknown; position?: unknown; mark?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send JSON." }, { status: 400 });
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 200) return Response.json({ error: "Describe the order in up to 200 characters." }, { status: 400 });
  const symbol = typeof body.symbol === "string" ? body.symbol.slice(0, 12) : "SOL";
  const position = typeof body.position === "number" && Number.isFinite(body.position) ? body.position : 0;
  const mark = typeof body.mark === "number" && Number.isFinite(body.mark) ? body.mark : null;

  try {
    const res = await anthropic().messages.parse({
      model: "claude-haiku-5-5",
      max_tokens: 1024,
      output_config: { effort: "low", format: zodOutputFormat(Order) },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `Market: ${symbol}-PERP. Current position: ${position === 0 ? "flat" : `${position > 0 ? "long" : "short"} ${Math.abs(position)} ${symbol}`}. Mark price: ${mark !== null ? `$${mark}` : "unknown"}.\nInstruction: ${text}`,
        },
      ],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return Response.json({ error: "Couldn't read that as an order. Try something like \"buy 20 SOL at the edge\"." }, { status: 422 });
    return Response.json(res.parsed_output satisfies ParsedOrder);
  } catch (err) {
    return Response.json({ error: aiErrorMessage(err) }, { status: 502 });
  }
}

export function GET() {
  return Response.json({ enabled: aiEnabled() });
}
