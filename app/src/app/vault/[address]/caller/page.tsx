import { PublicKey } from "@solana/web3.js";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CallerConsole } from "@/components/CallerConsole";

export const metadata: Metadata = { title: "Caller console" };

export default async function CallerPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  try {
    new PublicKey(address);
  } catch {
    notFound();
  }
  return <CallerConsole address={address} />;
}
