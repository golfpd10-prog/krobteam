import type { Metadata } from "next";
import { Geist, Geist_Mono, Noto_Sans_Thai } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The mockup's font-family (Arial, "Noto Sans Thai", sans-serif) named a
// system font that most machines don't actually have installed --
// globals.css's body rule listed the family name, but without an
// @font-face for it the browser silently fell through to Arial/Helvetica
// for all Thai text, and every font-weight utility above 700 (Arial has no
// real 800/900 face) rendered no heavier than bold. Self-hosted via
// next/font/google instead, with every weight the app's Tailwind classes
// actually use (font-normal through font-black) so those utilities have a
// real face to draw from.
const notoSansThai = Noto_Sans_Thai({
  variable: "--font-noto-sans-thai",
  subsets: ["thai", "latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
});

export const metadata: Metadata = {
  title: "KrobTeam Admin",
  description: "แผงควบคุมสำหรับดูแลระบบ KrobTeam",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${notoSansThai.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
