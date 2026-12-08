import { describe, expect, it } from "vitest";

import { MAINNET_ALERT_TOKEN_TTL_SECS, alertToken, allowAlert, verifyAlertToken } from "./alerts";

describe("alert tokens", () => {
  const vault = "7QHyPfdcQTuEfH1Df4qU88PSAW1Mr9m8EBF3LgncazNn";
  it("round-trips the chat id for the vault it was issued for", () => {
    const t = alertToken(123456789, vault);
    expect(verifyAlertToken(t, vault)).toBe(123456789);
  });
  it("refuses other vaults, other chats and tampering", () => {
    const t = alertToken(123456789, vault);
    expect(verifyAlertToken(t, "11111111111111111111111111111111")).toBeNull();
    const [, issued, sig] = t.split(".");
    expect(verifyAlertToken(`${(42).toString(36)}.${issued}.${sig}`, vault)).toBeNull();
    expect(verifyAlertToken("nonsense", vault)).toBeNull();
  });
  it("expires after a day", () => {
    const t = alertToken(123, vault, 1_000_000);
    expect(verifyAlertToken(t, vault, 1_000_000 + 3_600)).toBe(123);
    expect(verifyAlertToken(t, vault, 1_000_000 + 25 * 3_600)).toBeNull();
  });
  it("lasts 30 days on mainnet, where it stays in the connecting browser", () => {
    const t = alertToken(123, vault, 1_000_000);
    expect(verifyAlertToken(t, vault, 1_000_000 + 29 * 86_400, MAINNET_ALERT_TOKEN_TTL_SECS)).toBe(123);
    expect(verifyAlertToken(t, vault, 1_000_000 + 31 * 86_400, MAINNET_ALERT_TOKEN_TTL_SECS)).toBeNull();
  });
  it("works for group chats, whose ids are negative", () => {
    const t = alertToken(-1001234567890, vault);
    expect(verifyAlertToken(t, vault)).toBe(-1001234567890);
    expect(verifyAlertToken(t.slice(1), vault)).toBeNull();
  });
  it("rate-limits each token", () => {
    const t = alertToken(7, vault);
    for (let i = 0; i < 3; i++) expect(allowAlert(t, 3)).toBe(true);
    expect(allowAlert(t, 3)).toBe(false);
  });
});
