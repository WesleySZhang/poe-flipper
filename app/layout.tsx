import type { Metadata } from "next";
import { Cinzel, Geist_Mono, Schibsted_Grotesk } from "next/font/google";
import { Toaster } from "@/components/ui/sonner";
import { ThemeProvider } from "@/components/theme-provider";
import { GAME_INIT_SCRIPT } from "@/lib/use-game";
import "./globals.css";

// The UI face: a grotesk with real heavy weights for the page titles.
const schibsted = Schibsted_Grotesk({
  variable: "--font-schibsted",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Item tooltips (components/poe-item-tooltip.tsx): small caps with full-height digits, close to the
// game's own tooltip font.
const cinzel = Cinzel({
  variable: "--font-poe",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PoE Flipper",
  description: "Unofficial Path of Exile net worth and flip suggestion assistant.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${schibsted.variable} ${geistMono.variable} ${cinzel.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      {/* suppressHydrationWarning: browser extensions (e.g. ColorZilla's cz-shortcut-listen) add
          attributes to <body> before React loads. Only this element's own attributes are ignored. */}
      <body className="min-h-full flex flex-col" suppressHydrationWarning>
        {/* Before anything paints: the remembered game onto <html data-game> (lib/use-game.ts). */}
        <script dangerouslySetInnerHTML={{ __html: GAME_INIT_SCRIPT }} />
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
          <div className="flex min-h-full flex-1 flex-col">
            <div className="flex-1">{children}</div>
            <footer className="border-t border-border px-2 py-4 text-center text-xs text-muted-foreground sm:px-6">
              Unofficial tool - not affiliated with or endorsed by Grinding Gear Games.
            </footer>
          </div>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  );
}
