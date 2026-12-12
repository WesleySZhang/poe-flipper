"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { setGame, useGame } from "@/lib/use-game";

/**
 * Wraps a PoE 1-only page's panel. In PoE 2 mode (e.g. a bookmark opened after switching) it shows
 * a short note instead of loading PoE 1 data. Renders nothing until the stored game is known.
 */
export function Poe1Only({ children }: { children: React.ReactNode }) {
  const game = useGame();
  if (game === null) return null;
  if (game === "poe1") return children;
  return (
    <div className="flex flex-col items-start gap-3 border-t-[3px] border-foreground pt-4">
      <p className="text-sm">PoE 1 only.</p>
      <Button size="sm" onClick={() => setGame("poe1")}>
        Switch to PoE 1
      </Button>
    </div>
  );
}

/** PoE 2-only counterpart of Poe1Only. */
export function Poe2Only({ children }: { children: React.ReactNode }) {
  const game = useGame();
  if (game === null) return null;
  if (game === "poe2") return children;
  return (
    <div className="flex flex-col items-start gap-3 border-t-[3px] border-foreground pt-4">
      <p className="text-sm">PoE 2 only.</p>
      <Button size="sm" onClick={() => setGame("poe2")}>
        Switch to PoE 2
      </Button>
    </div>
  );
}

/** Makes the site follow the game of the item page being viewed (from a link or search result).
 *  Once, on arrival: switching games from the header afterwards leaves the page (GameToggle) and
 *  must not be undone here. */
export function FollowGame({ game }: { game: "poe1" | "poe2" }) {
  const current = useGame();
  const synced = useRef(false);
  useEffect(() => {
    if (current === null || synced.current) return;
    synced.current = true;
    if (current !== game) setGame(game);
  }, [current, game]);
  return null;
}
