import { ACTIONS_CORS_HEADERS, actionsJson } from "@/lib/actions";

/** Lets Blink clients unfurl a shared vault page URL (/vault/<address>) into its Follow action. */
export async function GET() {
  return actionsJson({
    rules: [
      { pathPattern: "/vault/*", apiPath: "/api/actions/follow/*" },
      { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
    ],
  });
}

export async function OPTIONS() {
  return new Response(null, { headers: ACTIONS_CORS_HEADERS });
}
