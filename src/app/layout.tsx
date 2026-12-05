import type { Metadata } from "next";
import { Red_Hat_Display, Red_Hat_Text } from "next/font/google";
import "./globals.css";

const display = Red_Hat_Display({ variable: "--font-display", subsets: ["latin"], weight: ["700", "800"] });
const text = Red_Hat_Text({ variable: "--font-text", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Auto Agents Authority",
  description: "Agents that act on money by themselves, inside limits enforced in code.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
