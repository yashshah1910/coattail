import type { Metadata } from "next";

import { CallerConsole } from "@/components/CallerConsole";

export const metadata: Metadata = { title: "Caller console | Coattail" };

export default async function CallerPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <CallerConsole address={address} />;
}
