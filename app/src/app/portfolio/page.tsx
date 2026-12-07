import type { Metadata } from "next";

import { Portfolio } from "@/components/Portfolio";

export const metadata: Metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <div className="pt-10 sm:pt-14">
      <h1 className="text-3xl font-semibold sm:text-4xl">Portfolio</h1>
      <p className="mt-2 max-w-[60ch] text-ink-2">Every vault you have money in, what it is worth now, and how you are doing.</p>
      <Portfolio />
    </div>
  );
}
