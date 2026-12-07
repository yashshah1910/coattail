import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/** Home-screen icon: the fork mark (one order line splitting into three) on black. */
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#0a0b0d" }}>
        <svg width="180" height="180" viewBox="0 0 32 32">
          <path d="M5 16h8" stroke="#4f7cff" strokeWidth="3.2" strokeLinecap="round" />
          <path d="M13 16c5.5 0 6.5-8.5 14-8.5" fill="none" stroke="#4f7cff" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M13 16h14" fill="none" stroke="#4f7cff" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M13 16c5.5 0 6.5 8.5 14 8.5" fill="none" stroke="#4f7cff" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </div>
    ),
    size,
  );
}
