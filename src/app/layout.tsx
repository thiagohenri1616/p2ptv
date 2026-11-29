import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "UNIP2 — Compartilhamento de transmissão via P2P",
  description:
    "UNIP2 é um aplicativo de compartilhamento de transmissão via P2P. Entre com sua conta e assista em qualquer tela — web, celular ou Smart TV.",
  keywords: ["UNIP2", "P2P", "transmissão", "compartilhamento", "WebRTC", "streaming"],
  authors: [{ name: "UNIP2" }],
  openGraph: {
    title: "UNIP2",
    description: "Aplicativo de compartilhamento de transmissão via P2P",
    siteName: "UNIP2",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "UNIP2",
    description: "Aplicativo de compartilhamento de transmissão via P2P",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
