import { useId } from "react";

/**
 * Illustrated profile pictures for the example chat. Drawn, not photographed: these are made-up
 * people, and a portrait without features keeps them from reading as anyone real.
 */

type Look = {
  bg: string;
  skin: string;
  shade: string;
  hair: string;
  shirt: string;
  collar: string;
};

const LOOKS: Record<string, Look> = {
  Rahul: { bg: "#23304a", skin: "#b9805e", shade: "#9c6649", hair: "#1b1716", shirt: "#d9dde6", collar: "#aeb5c3" },
  Mei: { bg: "#3a2c40", skin: "#e6bd9a", shade: "#cc9f7e", hair: "#151313", shirt: "#7f9a86", collar: "#6a8572" },
};

export function ChatAvatar({ who, size = 32, ring }: { who: string; size?: number; ring?: boolean }) {
  const clip = useId();
  const l = LOOKS[who] ?? LOOKS.Rahul;
  return (
    <svg
      aria-hidden
      viewBox="0 0 40 40"
      width={size}
      height={size}
      className={ring ? "shrink-0 rounded-full ring-2 ring-accent ring-offset-2 ring-offset-paper" : "shrink-0 rounded-full"}
    >
      <clipPath id={clip}>
        <circle cx="20" cy="20" r="20" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="40" height="40" fill={l.bg} />
        {who === "Mei" ? <Mei l={l} /> : <Rahul l={l} />}
      </g>
    </svg>
  );
}

function Rahul({ l }: { l: Look }) {
  return (
    <>
      {/* Shoulders and open collar */}
      <path d="M4 42c1.2-9 7.6-13.4 16-13.4S34.8 33 36 42z" fill={l.shirt} />
      <path d="M15.6 29.2 20 35l4.4-5.8c-1.4-.4-2.8-.6-4.4-.6s-3 .2-4.4.6z" fill={l.collar} />
      <path d="M17 24h6v6.2c-1 .9-2 1.3-3 1.3s-2-.4-3-1.3z" fill={l.shade} />
      {/* Head and ears */}
      <ellipse cx="12.9" cy="18.4" rx="1.4" ry="2" fill={l.shade} />
      <ellipse cx="27.1" cy="18.4" rx="1.4" ry="2" fill={l.shade} />
      <ellipse cx="20" cy="17.6" rx="7.2" ry="8.4" fill={l.skin} />
      {/* Short beard */}
      <path d="M12.9 18.6c.3 5.2 3.1 8.6 7.1 8.6s6.8-3.4 7.1-8.6c-.9 2.6-2.8 3.9-7.1 3.9s-6.2-1.3-7.1-3.9z" fill={l.hair} opacity="0.9" />
      {/* Hair, side part */}
      <path d="M12.7 16.6c-1-6.4 2.8-10.2 7.5-10.2 5 0 8.5 3.4 7.3 10-.5-2.1-1.4-3.6-2.9-4.4-1.8.9-4.4 1.1-7.2 1.1-1.9 0-3.4.9-4.7 3.5z" fill={l.hair} />
    </>
  );
}

function Mei({ l }: { l: Look }) {
  return (
    <>
      {/* Bob, behind the head */}
      <path d="M10.6 19c0-8 4.2-12.2 9.4-12.2S29.4 11 29.4 19v6.4c-1.8 1.1-3.9 1.2-5.4.4h-8c-1.5.8-3.6.7-5.4-.4z" fill={l.hair} />
      {/* Shoulders */}
      <path d="M4 42c1.2-9 7.6-13.2 16-13.2S34.8 33 36 42z" fill={l.shirt} />
      <path d="M16.4 29.2c.9 2.4 2.1 3.6 3.6 3.6s2.7-1.2 3.6-3.6c-1.1-.3-2.3-.4-3.6-.4s-2.5.1-3.6.4z" fill={l.collar} />
      <path d="M17.4 23.6h5.2v6c-.9.7-1.7 1-2.6 1s-1.7-.3-2.6-1z" fill={l.shade} />
      {/* Head */}
      <ellipse cx="20" cy="17.8" rx="6.6" ry="7.8" fill={l.skin} />
      {/* Fringe */}
      <path d="M13.2 16.4c.4-5.6 3.3-8.4 6.8-8.4s6.6 2.8 6.9 8.2c-2.6-.6-5.1-2.2-6.6-4.4-1.6 2.3-4.2 3.9-7.1 4.6z" fill={l.hair} />
      {/* Earring */}
      <circle cx="13.6" cy="21.6" r="0.9" fill="#e8c46a" />
    </>
  );
}
