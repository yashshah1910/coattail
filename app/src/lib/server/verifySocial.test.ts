import { describe, expect, it } from "vitest";

import { parseTelegramPost, parseXPost } from "./verifySocial";

describe("social proof links", () => {
  it("accepts X and Twitter post links and pulls out handle and id", () => {
    expect(parseXPost("https://x.com/rahul_trades/status/1866123456789012345")).toEqual({ handle: "rahul_trades", id: "1866123456789012345" });
    expect(parseXPost("https://twitter.com/rahul_trades/status/1866123456789012345?s=20")).toMatchObject({ handle: "rahul_trades" });
  });

  it("rejects other hosts, profiles and lookalikes", () => {
    for (const bad of ["https://x.com/rahul_trades", "https://evil.com/x.com/a/status/123456", "http://x.com/a/status/123456", "https://x.com.evil.io/a/status/123456"]) {
      expect(parseXPost(bad)).toBeNull();
    }
  });

  it("accepts public Telegram channel posts only", () => {
    expect(parseTelegramPost("https://t.me/solswing/42")).toEqual({ channel: "solswing", id: "42" });
    expect(parseTelegramPost("https://t.me/+invitecode")).toBeNull();
    expect(parseTelegramPost("https://telegram.me.evil.io/solswing/42")).toBeNull();
  });
});
