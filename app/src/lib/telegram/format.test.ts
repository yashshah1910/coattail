import { describe, expect, it } from "vitest";

import { escapeHtml, findAddress, parseCommand, vaultCard, vaultLine, type VaultSummary, alertText } from "./format";

const v: VaultSummary = {
  address: "2Z243JLUtp7bsDnuZEAmSgD5hfpa7i1MnTghw8fUYHoD",
  market: "SOL-PERP",
  caller: "6A3h1Jmj924rNuPmE1uX1NAsXnf1adYYSKuCnsbR7Teg",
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
    expect(findAddress(`https://www.coattail.xyz/vault/${v.address}/caller`)).toBe(v.address);
    expect(findAddress(`look at ${v.address} please`)).toBe(v.address);
    expect(findAddress("hello")).toBeNull();
  });
  it("parses commands addressed to the bot", () => {
    expect(parseCommand("/vault@CoattailBot abc")).toEqual({ cmd: "vault", rest: "abc" });
    expect(parseCommand("/vaults")).toEqual({ cmd: "vaults", rest: "" });
    expect(parseCommand("hi")).toBeNull();
  });
});

describe("alertText", () => {
  const vault = { market: "SOL-PERP", caller: "6A3h1Jmj924rNuPmE1uX1NAsXnf1adYYSKuCnsbR7Teg", callerName: "Rahul <3", address: "7QHyPfdcQTuEfH1Df4qU88PSAW1Mr9m8EBF3LgncazNn", symbol: "SOL" };
  it("describes a fill with the follower's side of it", () => {
    const t = alertText({ name: "Traded", side: 0, units: 1, avgPrice: 64.71, markPrice: 64.6, positionUnits: 11 }, vault, true);
    expect(t).toContain("Rahul &lt;3");
    expect(t).toContain("(sandbox)");
    expect(t).toContain("Bought 1 SOL at $64.71 (mark $64.60)");
    expect(t).toContain("Position now: long 11 SOL");
  });
  it("names the caller's wallet, not the vault, when there's no profile name", () => {
    const t = alertText({ name: "VaultClosed" }, { ...vault, callerName: null }, false);
    expect(t).toContain("caller 6A3h");
    expect(t).not.toContain("7QHy");
  });
  it("warns about an exit and says followers can leave", () => {
    const t = alertText({ name: "ExitRequested", unlockTs: 1_798_000_000 }, vault, false);
    expect(t).toContain("announced an exit");
    expect(t).toContain("withdraw your share any time");
    expect(t).not.toContain("sandbox");
  });
});
