"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { GAMES, type Game } from "@/lib/games";
import { setGame, useGame } from "@/lib/use-game";

/** Paths that work in both games without leaving the page. Anything else is PoE 1-only, except item
 *  pages, which belong to one game - switching from one goes to Flip Predictions. */
const BOTH_GAMES_PATHS = new Set(["/", "/past-league-simulator", "/currency_exchange_flip"]);

/** Header switch between PoE 1 and PoE 2, for the whole site (see lib/use-game.ts). */
export function GameToggle() {
  const game = useGame();
  const pathname = usePathname();
  const router = useRouter();

  // GAME_INIT_SCRIPT sets <html data-game> before paint, but if React ever throws away the server HTML
  // (a hydration mismatch re-renders the whole document) the attribute is lost and the nav and league
  // caption fall back to PoE 1. Put it back whenever the game is known.
  useEffect(() => {
    if (game) document.documentElement.setAttribute("data-game", game);
  }, [game]);

  function change(next: Game) {
    if (next === game) return;
    setGame(next);
    const isItemPage = pathname.startsWith("/item/") || pathname.startsWith("/poe2/item/");
    // PoE 1-only pages stay put when switching to PoE 1 (Poe1Only shows them again).
    if (!BOTH_GAMES_PATHS.has(pathname) && (next === "poe2" || isItemPage)) router.push("/");
  }

  return (
    // Keyed on the game: it's unknown (null) until the stored one is read after hydration, and Tabs
    // that start without a value don't pick one up later.
    <Tabs key={game ?? "unknown"} value={game ?? undefined} onValueChange={(value) => change(value as Game)}>
      <TabsList aria-label="Game" className="group-data-horizontal/tabs:h-7">
        <TabsTrigger value="poe1" className="px-2 text-xs">
          {GAMES.poe1.label}
        </TabsTrigger>
        <TabsTrigger value="poe2" className="px-2 text-xs">
          {GAMES.poe2.label}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
