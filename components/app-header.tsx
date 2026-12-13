"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuTrigger,
} from "@/components/ui/navigation-menu";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { GlobalSearch } from "@/components/global-search";
import { ThemeToggle } from "@/components/theme-toggle";
import { GameToggle } from "@/components/game-toggle";
import { GAMES, type Game } from "@/lib/games";
import { currentLeagueDay } from "@/lib/league-day";

// `poe1Only`: hidden in PoE 2 mode (the site-wide game, lib/use-game.ts); `poe2Only`: hidden in
// PoE 1 mode. PoE 2 has Flip Predictions, Currency Exchange Flip, Sold Listings, Best trading hours
// and the Past league simulator so far. Hidden with CSS (`poe2:hidden` / `poe1:hidden`), so there's
// no flash before hydration.
const NAV_LINKS = [
  { href: "/", label: "Flip Predictions" },
  { href: "/currency_exchange_flip", label: "Currency Exchange Flip" },
  { href: "/divination-cards", label: "Divination Card Flips", poe1Only: true },
  { href: "/dust-value", label: "Dust Value", poe1Only: true },
  { href: "/sold-listings", label: "Sold Listings" },
  { href: "/trading-hours", label: "Best trading hours", poe2Only: true },
];

// Testing/simulation utilities, not same-day-actionable tools - grouped under one "Testing" menu so
// the nav doesn't read as five equal destinations.
const TESTING_LINKS = [
  { href: "/past-league-simulator", label: "Past league simulator", poe1Only: false },
  { href: "/current-league-tester", label: "League tester", poe1Only: true },
];

/**
 * Shared header for every real page of the app (not the login screen): a standard top bar - app
 * name, nav, search, theme toggle - with the current page's link highlighted (usePathname is the
 * single source of truth, so a new page only adds itself to the lists above). The frame is
 * identical on every page so nothing shifts as you navigate; the page's own title sits below it,
 * since it varies in length (an item name can be long) and must not share a row with anything
 * fixed. Below `xl` the links don't fit beside the search box, so they move into a side sheet
 * opened by the menu button.
 */
const noSubscribe = () => () => {};

/** Today's league day per game, or null while hydrating. Pages are prerendered at build time, so a
 *  day computed during render goes stale once the UTC day rolls over: the text no longer matches,
 *  React drops the server HTML and re-renders the whole document, and that strips <html data-game>
 *  (seen 2026-12-13: PoE 2 selected, header said "Covens · day 30" with PoE 1-only links). */
function useLeagueDays(): Record<Game, number> | null {
  const key = useSyncExternalStore(
    noSubscribe,
    () => `${currentLeagueDay(GAMES.poe1.leagueStartDate)}:${currentLeagueDay(GAMES.poe2.leagueStartDate)}`,
    () => null
  );
  if (!key) return null;
  const [poe1, poe2] = key.split(":").map(Number);
  return { poe1, poe2 };
}

function leagueText(g: Game, days: Record<Game, number> | null): string {
  return days ? `${GAMES[g].currentLeague} · day ${days[g]}` : GAMES[g].currentLeague;
}

/**
 * The current league and league day under the page title ("Forbidden Rites · day 93"), on pages
 * about the current league only. "selected" follows the site-wide game: both render and CSS shows the
 * stored one (`poe2:`), so there's no flash before hydration. A game pins it (PoE 1-only pages, items).
 */
function CurrentLeague({ league }: { league: "selected" | Game }) {
  const days = useLeagueDays();
  return (
    <p className="-mt-2 text-sm text-muted-foreground">
      {league === "selected" ? (
        <>
          <span className="poe2:hidden">{leagueText("poe1", days)}</span>
          <span className="hidden poe2:inline">{leagueText("poe2", days)}</span>
        </>
      ) : (
        leagueText(league, days)
      )}
    </p>
  );
}

export function AppHeader({ title, league }: { title: string; league?: "selected" | Game }) {
  const pathname = usePathname();
  const [sheetOpen, setSheetOpen] = useState(false);
  const isTestingRoute = TESTING_LINKS.some((l) => l.href === pathname);

  return (
    <header className="flex flex-col gap-4">
      <div className="flex h-14 items-center gap-3 border-b-[3px] border-foreground sm:gap-4 xl:gap-3">
        {/* Left of the name (the usual spot for a menu button), below xl only. */}
        <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
          <SheetTrigger
            render={
              <Button variant="ghost" size="icon-sm" className="xl:hidden" aria-label="Pages">
                <Menu />
              </Button>
            }
          />
          <SheetContent side="left">
            <SheetHeader>
              <SheetTitle>Pages</SheetTitle>
            </SheetHeader>
            <nav className="flex flex-col gap-1 px-4" aria-label="Pages">
              {[...NAV_LINKS, ...TESTING_LINKS].map((l) => (
                <Link
                  key={l.href}
                  href={l.href}
                  onClick={() => setSheetOpen(false)}
                  className={cn(
                    "px-2 py-2 text-sm hover:bg-muted",
                    "poe1Only" in l && l.poe1Only && "poe2:hidden",
                    "poe2Only" in l && l.poe2Only && "poe1:hidden",
                    pathname === l.href ? "font-bold underline decoration-[3px] underline-offset-[6px]" : "text-muted-foreground"
                  )}
                >
                  {l.label}
                </Link>
              ))}
            </nav>
          </SheetContent>
        </Sheet>
        <Link href="/" className="shrink-0 text-lg font-black tracking-[-0.03em]">
          PoE Flipper
        </Link>

        <NavigationMenu className="hidden xl:flex" aria-label="Pages">
          <NavigationMenuList>
            {NAV_LINKS.map((l) => (
              <NavigationMenuItem key={l.href} className={cn(l.poe1Only && "poe2:hidden", l.poe2Only && "poe1:hidden")}>
                <NavigationMenuLink
                  active={pathname === l.href}
                  render={<Link href={l.href} />}
                  // Tighter from xl, where the links sit inline: the page is capped at max-w-6xl, so
                  // wider screens never add room for them. One line each - a wrapped label doubles
                  // the bar's height and breaks the underline.
                  className={cn(
                    "px-3 py-1.5 font-medium whitespace-nowrap hover:bg-transparent hover:text-foreground data-active:bg-transparent xl:px-1.5",
                    pathname === l.href
                      ? "font-bold underline decoration-[3px] underline-offset-[8px]"
                      : "text-muted-foreground"
                  )}
                >
                  {l.label}
                </NavigationMenuLink>
              </NavigationMenuItem>
            ))}
            <NavigationMenuItem>
              <NavigationMenuTrigger className={cn("whitespace-nowrap xl:px-1.5", isTestingRoute ? "font-bold underline decoration-[3px] underline-offset-[8px]" : "text-muted-foreground")}>
                Testing
              </NavigationMenuTrigger>
              <NavigationMenuContent>
                <ul className="flex w-56 flex-col">
                  {TESTING_LINKS.map((l) => (
                    <li key={l.href} className={cn(l.poe1Only && "poe2:hidden")}>
                      <NavigationMenuLink active={pathname === l.href} render={<Link href={l.href} />}>
                        {l.label}
                      </NavigationMenuLink>
                    </li>
                  ))}
                </ul>
              </NavigationMenuContent>
            </NavigationMenuItem>
          </NavigationMenuList>
        </NavigationMenu>

        {/* Theme toggle sits LEFT of the search, so nothing next to the box reads as its submit
            button. Phone: search is an icon that opens an overlay; sm+: the inline box. */}
        <div className="ml-auto flex items-center gap-2">
          <GameToggle />
          <ThemeToggle />
          <GlobalSearch variant="mobile" />
          <GlobalSearch variant="desktop" />
        </div>
      </div>
      <h1 className="pt-2 text-4xl font-extrabold tracking-[-0.04em] text-balance sm:pt-3 sm:text-5xl">{title}</h1>
      {league && <CurrentLeague league={league} />}
    </header>
  );
}
