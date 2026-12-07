import { allProfiles } from "@/lib/server/store";

export const runtime = "nodejs";

/** Every caller profile, keyed by vault address, for the vault list. Each one is wallet-signed. */
export async function GET() {
  const profiles = await allProfiles();
  const out = Object.fromEntries(
    Object.entries(profiles).map(([vault, p]) => [vault, { name: p.name, x: p.x, telegram: p.telegram, verified: { x: !!p.verified.x, telegram: !!p.verified.telegram } }]),
  );
  return Response.json({ profiles: out }, { headers: { "cache-control": "no-store" } });
}
