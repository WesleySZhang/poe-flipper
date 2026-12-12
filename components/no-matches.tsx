"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { itemPagePath, type Game } from "@/lib/games";
import type { ItemSearchResult } from "@/lib/item-search";

/**
 * A table whose filters leave no rows. Says how many rows only the tier filter (confidence, liquidity) hides (early in a league
 * that can be all of them, which otherwise looks like a broken page), and for a searched name links
 * the matching item pages: an item can exist with no row here (no price yet, or no forecast).
 */
export function NoMatches({
  message,
  game,
  searchText,
  hiddenCount,
  filterName,
  onShowAll,
}: {
  message: string;
  game: Game;
  searchText: string;
  /** Rows every other filter lets through. */
  hiddenCount: number;
  filterName: string;
  onShowAll: () => void;
}) {
  const query = searchText.trim();
  const [found, setFound] = useState<{ query: string; items: ItemSearchResult[] }>({ query: "", items: [] });

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/item-search?q=${encodeURIComponent(query)}&game=${game}`, { signal: controller.signal })
        .then((res) => (res.ok ? (res.json() as Promise<ItemSearchResult[]>) : []))
        .then((items) => setFound({ query, items }))
        .catch(() => {}); // aborted or offline - the message above still stands
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, game]);

  const items = query && found.query === query ? found.items : [];
  return (
    <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
      {hiddenCount > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p>
            {hiddenCount} hidden by the {filterName} filter.
          </p>
          <Button variant="outline" size="sm" onClick={onShowAll}>
            Show
          </Button>
        </div>
      ) : (
        <p>{message}</p>
      )}
      {items.length > 0 && (
        <ul className="flex flex-col gap-1">
          {items.map((r) => (
            <li key={`${r.category}:${r.name}:${r.variant ?? ""}`}>
              <Link href={itemPagePath(r.game, r.category, r.name, r.variant)} className="text-foreground underline underline-offset-4">
                {r.displayName}
              </Link>
              {r.unpriced && " · No price yet"}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
