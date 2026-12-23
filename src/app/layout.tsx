import type { Metadata, Viewport } from "next";
import "@mantine/core/styles.css";
import "@mantine/dates/styles.css";
import "./globals.css";
import "../styles/interface.css";
import { ColorSchemeScript, mantineHtmlProps } from "@mantine/core";
import { AppProviders } from "./providers";
import { ledgerPaletteCss } from "@/styles/ledger-colors";
import { DEFAULT_LEDGER_PALETTE, ledgerPaletteScript } from "@/features/navigation/ui/ledger-palette";

export const metadata: Metadata = {
  title: "日常記帳",
  description: "個人記帳工具",
  applicationName: "日常記帳",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "日常記帳",
  },
  icons: {
    icon: [
      { url: "/pwa-icon.svg", type: "image/svg+xml" },
      { url: "/pwa-icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#23483f",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-Hant" data-ledger-palette={DEFAULT_LEDGER_PALETTE} {...mantineHtmlProps}>
      <head>
        <ColorSchemeScript defaultColorScheme="auto" />
        <script id="ledger-palette-script" dangerouslySetInnerHTML={{ __html: ledgerPaletteScript }} />
        <style id="ledger-palette-variables" dangerouslySetInnerHTML={{ __html: ledgerPaletteCss }} />
      </head>
      <body><AppProviders>{children}</AppProviders></body>
    </html>
  );
}
