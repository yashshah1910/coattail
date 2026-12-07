import { describe, expect, it } from "vitest";

import { escapeHtml, findAddress, parseCommand, vaultCard, vaultLine, type VaultSummary } from "./format";

const v: VaultSummary = {
  address: "2Z243JLUtp7bsDnuZEAmSgD5hfpa7i1MnTghw8fUYHoD",
  market: "SOL-PERP",
  callerName: "<Rahul>",
  status: "Active",
  sinceLaunch: 0.0231,
  valueUsd: 5210.5,
  callerStake: 0.2,
  followers: 3,
  position: "Long 10 SOL",
  mandate: { maxLeverageBps: 30_000, priceBandBps: 100, profitShareBps: 2_000, minCallerStakeBps: 1_000, callerNoticeSecs: 86_400 },
};

describe("telegram format", () => {
  it("escapes names from profiles", () => {
    expect(escapeHtml("<b>&")).toBe("&lt;b&gt;&amp;");
    expect(vaultLine(v, 0)).toContain("&lt;Rahul&gt;");
  });
  it("shows performance and value in the list", () => {
    expect(vaultLine(v, 0)).toBe("1. <b>SOL-PERP</b> by &lt;Rahul&gt;: +2.31% since launch, $5,210.50 in the vault");
  });
  it("lists the enforced rules on the card", () => {
    const card = vaultCard(v);
    expect(card).toContain("At most 3x leverage");
    expect(card).toContain("Caller's own money in it: 20.0%");
  });
  it("finds a vault in a link, an address or a deep-link payload", () => {
    expect(findAddress(`https://coattail-seven.vercel.app/vault/${v.address}/caller`)).toBe(v.address);
    expect(findAddress(`look at ${v.address} please`)).toBe(v.address);
    expect(findAddress("hello")).toBeNull();
  });
  it("parses commands addressed to the bot", () => {
    expect(parseCommand("/vault@CoattailBot abc")).toEqual({ cmd: "vault", rest: "abc" });
    expect(parseCommand("/vaults")).toEqual({ cmd: "vaults", rest: "" });
    expect(parseCommand("hi")).toBeNull();
  });
});
