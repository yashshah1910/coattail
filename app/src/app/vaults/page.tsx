import type { Metadata } from "next";
import Link from "next/link";

import { VaultList } from "@/components/VaultList";

export const metadata: Metadata = { title: "Vaults" };

export default function VaultsPage() {
  return (
    <div className="pt-10 sm:pt-14">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <h1 className="text-3xl font-semibold sm:text-4xl">Vaults</h1>
          <p className="mt-2 max-w-[60ch] text-ink-2">
            Every vault on this network, read straight from the program. Open one to see its rules, who holds the
            position, and its track record.
          </p>
        </div>
        <Link
          href="/create"
          className="inline-flex h-10 items-center rounded-md border border-line-strong px-4 text-sm font-medium text-ink transition-colors hover:border-ink-2"
        >
          Create a vault
        </Link>
      </div>
      <div className="mt-6">
        <VaultList />
      </div>
    </div>
  );
}
