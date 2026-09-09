import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import { ClerkProvider } from "@clerk/nextjs";
import "./globals.css";

// Self-hosted via next/font (no runtime request to Google Fonts, no layout
// shift) -- a CSS variable rather than a className so globals.css can keep
// owning font-family on `body` alongside the rest of the theme tokens.
const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Magic the Agent",
  description: "AI-powered MTG Commander deck assistant",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ClerkProvider>
      <html lang="en" className={manrope.variable}>
        <body>{children}</body>
      </html>
    </ClerkProvider>
  );
}