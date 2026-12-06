"use client";

import { AppHeader } from "@/components/app-header";
import { FlipSuggestionsPanel } from "@/components/flip-suggestions-panel";
import { useGame } from "@/lib/use-game";

export function Dashboard() {
  // The site-wide game (lib/use-game.ts); null until the stored one is read, so a PoE 2 user
  // doesn't load PoE 1 first. A new game remounts the panel with a clean slate.
  const game = useGame();
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-2 sm:p-6">
      <AppHeader title="Flip Predictions" league="selected" />
      {game && <FlipSuggestionsPanel key={game} game={game} />}
    </div>
  );
}
