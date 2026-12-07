/**
 * Accounts the sandbox needs to move SOL's price the way Phoenix does: the oracles' permission
 * accounts and the trader accounts of the market makers quoting SOL splines.
 */
import { address, lamports } from "@solana/kit";
import { Connection, PublicKey } from "@solana/web3.js";
import type { LiteSVM } from "litesvm";

import { SANDBOX_ORACLES, oraclePermission, splineMakers } from "../src/lib/server/sandboxPrice";

export async function addPriceAccounts(svm: LiteSVM, connection: Connection, spline: PublicKey): Promise<number> {
  const keys = [...SANDBOX_ORACLES.map((o) => oraclePermission(svm, o)), ...splineMakers(svm, spline).map((m) => m.trader)];
  const infos = await connection.getMultipleAccountsInfo(keys);
  let n = 0;
  infos.forEach((x, i) => {
    if (!x) return;
    svm.setAccount({
      address: address(keys[i].toBase58()),
      data: new Uint8Array(x.data),
      executable: false,
      lamports: lamports(BigInt(x.lamports)),
      programAddress: address(x.owner.toBase58()),
      space: BigInt(x.data.length),
    });
    n++;
  });
  return n;
}
