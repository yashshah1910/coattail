import { describe, expect, it } from "vitest";

import { alertToken, allowAlert, verifyAlertToken } from "./alerts";

describe("alert tokens", () => {
  const vault = "7QHyPfdcQTuEfH1Df4qU88PSAW1Mr9m8EBF3LgncazNn";
  it("round-trips the chat id for the vault it was issued for", () => {
    const t = alertToken(123456789, vault);
    expect(verifyAlertToken(t, vault)).toBe(123456789);
  });
  it("refuses other vaults, other chats and tampering", () => {
    const t = alertToken(123456789, vault);
    expect(verifyAlertToken(t, "11111111111111111111111111111111")).toBeNull();
    const [, sig] = t.split(".");
    expect(verifyAlertToken(`${(42).toString(36)}.${sig}`, vault)).toBeNull();
    expect(verifyAlertToken("nonsense", vault)).toBeNull();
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
