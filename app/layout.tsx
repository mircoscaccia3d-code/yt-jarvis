import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "JARVIS YT — scansione della nicchia",
  description:
    "JARVIS YT analizza la nicchia su YouTube e TikTok e prepara un report con i video più virali e le parole chiave più usate.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="it">
      <body>{children}</body>
    </html>
  );
}
