/**
 * Product analytics and session replay (PostHog). Runs once in the browser before the app hydrates.
 * Off unless NEXT_PUBLIC_POSTHOG_KEY is set, so local runs and forks send nothing.
 * Events go through this site's /ingest path (see next.config.ts) so blockers of third-party
 * hosts don't drop them. Every event carries which site it came from: mainnet or the sandbox.
 */
import posthog from "posthog-js";

import { NETWORK } from "@/config";

const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;

if (key) {
  posthog.init(key, {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
    person_profiles: "identified_only",
    disable_session_recording: false,
    // Inputs (amounts, profile fields) are masked in replays; the rest of the page is public chain data.
    session_recording: { maskAllInputs: true },
  });
  posthog.register({ network: NETWORK });
}
