"use client";

import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { unpackAccount } from "@solana/spl-token";
import { useEffect, useState } from "react";

import { ataAddress } from "@/lib/coattail";

/** Balance of `owner`'s associated token account for `mint`, or 0 if it does not exist. */
export function useTokenBalance(owner: PublicKey | null, mint: PublicKey | null, refreshKey = 0): bigint | null {
  const { connection } = useConnection();
  const ownerStr = owner?.toBase58();
  const mintStr = mint?.toBase58();
  const key = ownerStr && mintStr ? `${ownerStr}:${mintStr}` : null;
  const [state, setState] = useState<{ key: string; balance: bigint | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!ownerStr || !mintStr || !key) return;
    const ata = ataAddress(new PublicKey(ownerStr), new PublicKey(mintStr));
    connection
      .getAccountInfo(ata)
      .then((info) => {
        if (!cancelled) setState({ key, balance: info ? unpackAccount(ata, info).amount : 0n });
      })
      .catch(() => !cancelled && setState({ key, balance: null }));
    return () => {
      cancelled = true;
    };
  }, [connection, ownerStr, mintStr, key, refreshKey]);

  return key && state?.key === key ? state.balance : null;
}
