import { Connection, PublicKey } from "@solana/web3.js";
import { ImageResponse } from "next/og";

import { RPC_URL, marketLabel, marketParamsFor } from "@/config";
import { bpsToMultiple, bpsToPercent, formatDuration, formatUsd } from "@/lib/format";
import { loadMarket } from "@/lib/markets";
import { fetchLiveState, lotsToUnits, ticksToUsd } from "@/lib/phoenix";
import { getProfile } from "@/lib/server/store";
import { fetchVault } from "@/lib/vault";

export const alt = "A Coattail vault: its caller, return and rules";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const runtime = "nodejs";

const C = { paper: "#0a0b0d", surface: "#111318", line: "#1f232b", ink: "#e7e9ee", ink2: "#8b93a1", accent: "#4f7cff", gain: "#3dd68c", loss: "#ff5c5c" };

/**
 * The share card for one vault: who runs it, how it has done, and its rules. Used when a vault link
 * is posted in a chat and as the icon on its Blink.
 */
export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  let title = "Coattail vault";
  let caller = "";
  let stats: { label: string; value: string; tone?: string }[] = [];
  let rules = "";
  try {
    const connection = new Connection(RPC_URL, "confirmed");
    const vault = await fetchVault(connection, new PublicKey(address));
    if (vault) {
      await loadMarket(connection, vault.phoenix.market);
      const m = marketParamsFor(vault.phoenix.market);
      const [live, profile] = await Promise.all([fetchLiveState(connection, vault).catch(() => null), getProfile(address)]);
      const market = marketLabel(vault.phoenix.market);
      title = profile?.name ? `${profile.name}'s ${market} vault` : `${market} vault`;
      const handle = profile?.verified.x ? `@${profile.x} on X, verified` : profile?.verified.telegram ? `@${profile.telegram} on Telegram, verified` : "";
      caller = handle || `Caller ${vault.caller.toBase58().slice(0, 4)}…${vault.caller.toBase58().slice(-4)}`;
      if (live?.navKnown) {
        const ret = live.totalShares > 0n ? live.navPerShare - 1 : 0;
        let position = "Flat";
        if (live.asset && live.margin) {
          const units = lotsToUnits(live.asset.baseLots, m);
          const equity = Number(live.margin.equity) / 1e6;
          const lev = equity > 0 ? (Math.abs(units) * ticksToUsd(live.asset.markPriceTicks, m)) / equity : 0;
          if (units !== 0) position = `${units > 0 ? "Long" : "Short"} ${lev.toFixed(1)}x`;
        }
        stats = [
          { label: "Since launch", value: `${ret >= 0 ? "+" : ""}${(ret * 100).toFixed(2)}%`, tone: ret > 0.00005 ? C.gain : ret < -0.00005 ? C.loss : C.ink },
          { label: "Vault value", value: formatUsd(Number(live.nav) / 1e6, 0) },
          { label: "Position", value: position },
        ];
      }
      const md = vault.mandate;
      rules = `Rules on-chain: max ${bpsToMultiple(md.maxLeverageBps)} leverage, ±${bpsToPercent(md.priceBandBps)} price band, caller keeps at least ${bpsToPercent(md.minCallerStakeBps)}, ${bpsToPercent(md.profitShareBps)} of new highs, ${formatDuration(Number(md.callerNoticeSecs))} exit notice.`;
    }
  } catch {
    // Fall back to the plain card below.
  }

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: C.paper, color: C.ink, padding: 64 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 30, fontWeight: 600, color: C.ink2 }}>
          <svg width="40" height="40" viewBox="0 0 28 28">
            <path d="M3 14h8" stroke={C.accent} strokeWidth="3" strokeLinecap="round" />
            <path d="M11 14c5 0 6-8 13-8" fill="none" stroke={C.accent} strokeWidth="2" strokeLinecap="round" />
            <path d="M11 14h13" fill="none" stroke={C.accent} strokeWidth="2.6" strokeLinecap="round" />
            <path d="M11 14c5 0 6 8 13 8" fill="none" stroke={C.accent} strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          Coattail
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", fontSize: 72, fontWeight: 700, letterSpacing: -2, lineHeight: 1.02 }}>{title}</div>
          {caller ? <div style={{ display: "flex", fontSize: 30, color: C.ink2 }}>{caller}</div> : null}
        </div>
        {stats.length ? (
          <div style={{ display: "flex", gap: 24 }}>
            {stats.map((s) => (
              <div key={s.label} style={{ display: "flex", flexDirection: "column", flex: 1, background: C.surface, border: `2px solid ${C.line}`, borderRadius: 16, padding: "22px 28px" }}>
                <span style={{ fontSize: 24, color: C.ink2 }}>{s.label}</span>
                <span style={{ fontSize: 52, fontWeight: 700, color: s.tone ?? C.ink }}>{s.value}</span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: "flex", fontSize: 34, color: C.ink2 }}>Same fill as the caller. Rules enforced on-chain.</div>
        )}
        <div style={{ display: "flex", fontSize: 24, color: C.ink2 }}>{rules || "Program-enforced trading vaults on Phoenix perps"}</div>
      </div>
    ),
    size,
  );
}
