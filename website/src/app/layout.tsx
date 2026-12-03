import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { RootProvider } from "fumadocs-ui/provider/next";
import "./site.css";
import { ScrollToTop } from "@/components/scroll-to-top";
import { NoOrphans } from "@/components/no-orphans";
import { FigMarkers } from "@/components/figures/fig";
// Page views, counted anonymously by Vercel Web Analytics: no cookies (the privacy page says so).
import { Analytics } from "@vercel/analytics/next";

/* The site is a documentation site on Fumadocs (2026-11-25): every page in one frame, a sidebar of every page,
   and the page. The text is MDX in content/docs; the pages that do work are routes under app/(docs)/(app). */

/* The site's two typefaces: Geist for text, Geist Mono for code, hashes and the sidebar's tree marks. Both ship with
   the site (the geist package), so a build fetches nothing from a font service. */

export const viewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
};

const SITE_DESCRIPTION =
  "A Trusted Origin Token is a random number that cannot be predicted. It is made on demand in secure hardware and consumed exactly once, by one thing. No blockchain required.";

export const metadata: Metadata = {
  title: {
    // Every tab reads "BitGraph | Page", and Home reads "BitGraph" alone.
    default: "BitGraph",
    template: "BitGraph | %s",
  },
  description: SITE_DESCRIPTION,
  keywords: [
    "BitGraph", "provenance", "file provenance", "record provenance", "which came first", "Content Credentials", "C2PA",
    "hardware enclave", "offline verification",
  ],
  openGraph: { title: "BitGraph", description: SITE_DESCRIPTION, type: "website", siteName: "BitGraph" },
  twitter: { card: "summary", title: "BitGraph", description: SITE_DESCRIPTION },
  robots: { index: true, follow: true },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The site has one look, dark: the class is in the markup, and nothing switches it.
    <html lang="en" className={`dark ${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* The framework's icon in the phone menu's buttons is hidden here, in the page itself, so it never shows for a
            moment before the stylesheet loads; the stylesheet draws the three lines. */}
        <style>{'button[aria-controls="nd-sidebar-mobile"] svg{display:none}'}</style>
      </head>
      <body className="flex flex-col min-h-screen">
        {/* Figure arrowheads, once per page, before any figure (see FigMarkers in components/figures/fig.tsx). */}
        <FigMarkers />
        <ScrollToTop />
        {/* No one-word last lines: the last two words of every block of text are kept together. */}
        <NoOrphans />
        {/* No theme switching and no page search: the site is dark only, and the sidebar lists every page. */}
        <RootProvider search={{ enabled: false }} theme={{ enabled: false }}>{children}</RootProvider>
        <Analytics />
      </body>
    </html>
  );
}
