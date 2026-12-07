import { ImageResponse } from "next/og";

export const alt = "Coattail: trade alongside a caller without handing them your money";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const HOLDERS = [
  { who: "Caller", size: "4.00 SOL", y: 150 },
  { who: "Follower", size: "10.00 SOL", y: 315 },
  { who: "Follower", size: "6.00 SOL", y: 480 },
];

/** Share card: the tagline beside the One Fill split. */
export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#0a0b0d", color: "#e7e9ee", padding: 64 }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 520 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34, fontWeight: 600 }}>
            <svg width="44" height="44" viewBox="0 0 28 28">
              <path d="M3 14h8" stroke="#4f7cff" strokeWidth="3" strokeLinecap="round" />
              <path d="M11 14c5 0 6-8 13-8" fill="none" stroke="#4f7cff" strokeWidth="2" strokeLinecap="round" />
              <path d="M11 14h13" fill="none" stroke="#4f7cff" strokeWidth="2.6" strokeLinecap="round" />
              <path d="M11 14c5 0 6 8 13 8" fill="none" stroke="#4f7cff" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            Coattail
          </div>
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, lineHeight: 1.04, letterSpacing: -2 }}>
            Trade alongside a caller without handing them your money.
          </div>
          <div style={{ display: "flex", fontSize: 26, color: "#8b93a1" }}>Program-enforced vaults on Phoenix perps</div>
        </div>
        <div style={{ display: "flex", position: "relative", flex: 1, marginLeft: 40 }}>
          <svg width="560" height="502" viewBox="0 0 560 502" style={{ position: "absolute", top: 0, left: 0 }}>
            <path d="M0 315 H140" stroke="#4f7cff" strokeWidth="6" />
            {HOLDERS.map((h) => (
              <path key={h.y} d={`M140 315 C 230 315, 250 ${h.y - 64}, 330 ${h.y - 64}`} fill="none" stroke="#4f7cff" strokeWidth="4" />
            ))}
          </svg>
          {HOLDERS.map((h) => (
            <div
              key={h.y}
              style={{
                position: "absolute",
                left: 345,
                top: h.y - 100,
                display: "flex",
                flexDirection: "column",
                fontSize: 26,
              }}
            >
              <span style={{ color: "#8b93a1" }}>{h.who}</span>
              <span style={{ fontWeight: 600 }}>{h.size}</span>
              <span style={{ color: "#7397ff", fontSize: 22 }}>@ $62.38</span>
            </div>
          ))}
        </div>
      </div>
    ),
    size,
  );
}
