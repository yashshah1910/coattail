import type { Metadata, Viewport } from "next";
import { Public_Sans, Source_Serif_4 } from "next/font/google";

import { Header } from "@/components/Header";
import { Providers } from "@/components/Providers";
import "./globals.css";

const sans = Public_Sans({ subsets: ["latin"], variable: "--font-public-sans", display: "swap" });
const serif = Source_Serif_4({ subsets: ["latin"], variable: "--font-source-serif", display: "swap" });

export const metadata: Metadata = {
  title: "Coattail",
  description: "Trade alongside a caller you don't have to trust. Program-enforced trading vaults on Phoenix perps.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f4f1" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1512" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${serif.variable}`}>
      <body className="antialiased">
        <Providers>
          <Header />
          <main className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-6">{children}</main>
          <footer className="border-t border-line">
            <div className="mx-auto max-w-6xl px-4 py-8 text-sm leading-relaxed text-ink-2 sm:px-6">
              <p className="max-w-[68ch]">
                Experimental, unaudited software. Perpetual futures are leveraged and you can lose all deposited
                funds. Not available where prohibited.
              </p>
            </div>
          </footer>
        </Providers>
      </body>
    </html>
  );
}
