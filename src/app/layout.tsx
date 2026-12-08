import type { Metadata, Viewport } from "next";
import { Orbitron, Rajdhani, Share_Tech_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

const orbitron = Orbitron({
  variable: "--font-display",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
});

const rajdhani = Rajdhani({
  variable: "--font-hud",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
});

const shareTechMono = Share_Tech_Mono({
  variable: "--font-tech",
  subsets: ["latin"],
  weight: "400",
});

export const metadata: Metadata = {
  title: "JARVIS — Holographic AI Operating System",
  description:
    "JARVIS is a voice-first AI assistant and workflow automation platform. Speak naturally, connect your digital workspace, and let JARVIS understand, plan, execute, and report.",
  keywords: ["JARVIS", "AI assistant", "voice assistant", "workflow automation", "holographic interface"],
  authors: [{ name: "JARVIS Systems" }],
  icons: {
    icon: [{ url: "/jarvis-logo.jpg?v=20261208", type: "image/jpeg" }],
    shortcut: ["/jarvis-logo.jpg?v=20261208"],
    apple: [{ url: "/jarvis-logo.jpg?v=20261208", type: "image/jpeg" }],
  },
  openGraph: {
    title: "JARVIS — Holographic AI Operating System",
    description: "A voice-first AI assistant and workflow automation platform.",
    siteName: "JARVIS",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0605",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body
        className={`${orbitron.variable} ${rajdhani.variable} ${shareTechMono.variable} antialiased bg-background text-foreground min-h-screen`}
      >
        {children}
        <Toaster position="top-center" toastOptions={{ style: { fontFamily: "var(--font-hud)" } }} />
      </body>
    </html>
  );
}
