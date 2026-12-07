import type { Metadata, Viewport } from "next";
import { Host_Grotesk, Martian_Mono } from "next/font/google";

import { DemoBanner } from "@/components/DemoBanner";
import { TELEGRAM_BOT } from "@/config";
import { Header } from "@/components/Header";
import { Providers } from "@/components/Providers";
import "./globals.css";

const sans = Host_Grotesk({ subsets: ["latin"], variable: "--font-host", display: "swap" });
const mono = Martian_Mono({ subsets: ["latin"], variable: "--font-martian", display: "swap", weight: ["400", "500"] });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: { default: "Coattail", template: "%s | Coattail" },
  description: "Trade alongside a caller without handing them your money. Program-enforced trading vaults on Phoenix perps.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0a0b0d",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body className="antialiased">
        <Providers>
          <DemoBanner />
          <Header />
          <main className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">{children}</main>
          <footer className="border-t border-line">
            <div className="mx-auto max-w-6xl px-4 py-8 text-sm leading-relaxed text-ink-2 sm:px-6">
              <p className="max-w-[68ch]">
                Experimental, unaudited software. Perpetual futures are leveraged and you can lose all deposited
                funds. Not available where prohibited.
              </p>
              <p className="mt-3">
                Browse vaults and ask about them in Telegram:{" "}
                <a href={`https://t.me/${TELEGRAM_BOT}`} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-2 hover:text-accent">
                  @{TELEGRAM_BOT}
                </a>
              </p>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
