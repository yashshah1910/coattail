import { describe, expect, it } from "vitest";

import { programErrorCode } from "./tx";

describe("programErrorCode", () => {
  it("reads Anchor errors from simulation logs", () => {
    const err = Object.assign(new Error("Simulation failed"), { logs: ["Program log: AnchorError occurred. Error Code: LeverageTooHigh. Error Number: 6004."] });
    expect(programErrorCode(err)).toBe(6004);
  });

  it("reads another program's custom error", () => {
    expect(programErrorCode(new Error("failed to send transaction: custom program error: 0x1f"))).toBe(31);
  });

  it("reads the error of a transaction that landed and failed", () => {
    expect(programErrorCode(new Error('Transaction failed: {"InstructionError":[1,{"Custom":6012}]}'))).toBe(6012);
  });

  it("has no code for a cancelled request or a network failure, so the order isn't retried", () => {
    expect(programErrorCode(new Error("User rejected the request."))).toBeNull();
    expect(programErrorCode(new Error("Transaction was not confirmed in 30.00 seconds."))).toBeNull();
  });
});
