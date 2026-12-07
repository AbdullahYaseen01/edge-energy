import type { ReactNode } from "react";
import { Bricolage_Grotesque, JetBrains_Mono } from "next/font/google";
import { AppShell } from "@/components/layout/app-shell";
import { Providers } from "@/components/providers";
import { getShellData } from "@/lib/data";
import "./globals.css";

const sans = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const maxDuration = 60;

export const metadata = {
  title: { default: "Command Center", template: "%s · EDGE Energy" },
  description: "EDGE Energy is the acquisition desk for mineral, royalty, and producing oil and gas interests.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const shell = await getShellData();
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable}`}>
      <body className="font-sans">
        <Providers>
          <AppShell shell={shell}>{children}</AppShell>
        </Providers>
      </body>
    </html>
  );
}
