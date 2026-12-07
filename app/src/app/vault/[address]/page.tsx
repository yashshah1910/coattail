import type { Metadata } from "next";

import { VaultView } from "@/components/VaultView";

export const metadata: Metadata = { title: "Vault | Coattail" };

export default async function VaultPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <VaultView address={address} />;
}
