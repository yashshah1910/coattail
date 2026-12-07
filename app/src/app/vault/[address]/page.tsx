import { Connection, PublicKey } from "@solana/web3.js";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { VaultView } from "@/components/VaultView";
import { RPC_URL, marketLabel } from "@/config";
import { loadMarket } from "@/lib/markets";
import { getProfile } from "@/lib/server/store";
import { fetchVault } from "@/lib/vault";

type Props = { params: Promise<{ address: string }> };

/** "Rahul's SOL-PERP vault" in the tab and in link previews, when the chain and profile can be read. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { address } = await params;
  try {
    const connection = new Connection(RPC_URL, "confirmed");
    const vault = await fetchVault(connection, new PublicKey(address));
    if (!vault) return { title: "Vault" };
    await loadMarket(connection, vault.phoenix.market);
    const profile = await getProfile(address);
    const market = marketLabel(vault.phoenix.market);
    const title = profile?.name ? `${profile.name}'s ${market} vault` : `${market} vault`;
    return {
      title,
      description: `Follow this ${market} vault on Coattail: one order for everyone, the same fill as the caller, and rules fixed on-chain.`,
    };
  } catch {
    return { title: "Vault" };
  }
}

export default async function VaultPage({ params }: Props) {
  const { address } = await params;
  try {
    new PublicKey(address);
  } catch {
    notFound();
  }
  return <VaultView address={address} />;
}
