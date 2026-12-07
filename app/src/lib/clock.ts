/**
 * "Now" for the app, in unix seconds. Normally the real time. In the hosted sandbox it's the
 * sandbox's own chain clock, so the seeded history, countdowns and "x ago" labels agree with the
 * programs: the recorded start time, plus two seconds per transaction sent, plus any time skipped.
 */
import base from "@/snapshot/sandbox.json";

import { SNAPSHOT } from "./snapshot";

const KEY = "coattail.sandbox.v1";

/** What the server renders: the recorded start time in the sandbox (it can't see the browser's session). */
export function serverNowSeconds(): number {
  return SNAPSHOT ? base.time : Math.floor(Date.now() / 1000);
}

export function nowSeconds(): number {
  if (!SNAPSHOT) return Math.floor(Date.now() / 1000);
  let t = base.time;
  if (typeof window === "undefined") return t;
  try {
    const entries = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown[];
    for (const e of entries) {
      if (typeof e !== "string") continue;
      t += 2;
      const warp = /:warp:(\d+)$/.exec(e);
      if (warp) t += Math.max(60, Math.min(7 * 86_400, Number(warp[1])));
    }
  } catch {
    // No storage: the recorded time.
  }
  return t;
}
