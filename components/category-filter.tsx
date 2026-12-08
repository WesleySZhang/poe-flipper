"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  GROUP_CATEGORIES_BY_TIER,
  isReliableCategory,
  isUniqueCategory,
  POE2_META_CATEGORIES,
  RELIABLE_CATEGORIES_ORDERED,
  UNIQUE_CATEGORIES_ORDERED,
  humanizeCategoryName,
} from "@/lib/category-reliability";
import type { Game } from "@/lib/games";

function BadgeRow({
  categories,
  selected,
  onToggle,
}: {
  categories: string[];
  selected: Set<string>;
  onToggle: (category: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {categories.map((category) => (
        <Badge
          key={category}
          variant={selected.has(category) ? "default" : "outline"}
          role="button"
          tabIndex={0}
          onClick={() => onToggle(category)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onToggle(category);
            }
          }}
          className="cursor-pointer select-none"
        >
          {humanizeCategoryName(category)}
        </Badge>
      ))}
    </div>
  );
}

function BulkActions({
  categories,
  onSelectAll,
  onDeselectAll,
}: {
  categories: string[];
  onSelectAll: (categories: string[]) => void;
  onDeselectAll: (categories: string[]) => void;
}) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => onSelectAll(categories)}>
        All
      </Button>
      <span aria-hidden className="text-muted-foreground">
        /
      </span>
      <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => onDeselectAll(categories)}>
        None
      </Button>
    </div>
  );
}

/** One group on one row: label and All / None on the left (above the chips on a phone), chips on
 *  the right - no separate label row, so the filter stays a few lines tall. The two sides are
 *  centred on each other: top-aligned, a single row of chips sat level with the label alone and
 *  looked too high against the two-line label block. */
function Group({
  label,
  title,
  actions,
  children,
}: {
  label: React.ReactNode;
  title?: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex shrink-0 items-center justify-between gap-3 sm:-mt-1.5 sm:w-28 sm:flex-col sm:items-start sm:gap-0.5">
        <div className="text-xs font-bold" title={title}>
          {label}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function CategoryFilter({
  categories,
  selected,
  onToggle,
  onSelectAll,
  onDeselectAll,
  game = "poe1",
}: {
  categories: string[];
  selected: Set<string>;
  onToggle: (category: string) => void;
  onSelectAll: (categories: string[]) => void;
  onDeselectAll: (categories: string[]) => void;
  /** Whose categories (lib/games.ts) - PoE1's are grouped into tiers, PoE2's aren't (see GROUP_CATEGORIES_BY_TIER). */
  game?: Game;
}) {
  const [unreliableOpen, setUnreliableOpen] = useState(false);

  if (categories.length === 0) return null;

  const reliable = RELIABLE_CATEGORIES_ORDERED.filter((c) => categories.includes(c));
  const uniques = UNIQUE_CATEGORIES_ORDERED.filter((c) => categories.includes(c));
  const unreliable = categories.filter((c) => !isReliableCategory(c) && !isUniqueCategory(c));
  const actions = (group: string[]) => <BulkActions categories={group} onSelectAll={onSelectAll} onDeselectAll={onDeselectAll} />;

  // Tiers off (see GROUP_CATEGORIES_BY_TIER): "Categories" in tier order, plus PoE2's "Meta items".
  if (!GROUP_CATEGORIES_BY_TIER[game]) {
    const meta = POE2_META_CATEGORIES.filter((c) => categories.includes(c));
    const rest = [...reliable, ...uniques, ...unreliable].filter((c) => !meta.includes(c));
    return (
      <div className="flex flex-col gap-2.5">
        {rest.length > 0 && (
          <Group label="Categories" actions={actions(rest)}>
            <BadgeRow categories={rest} selected={selected} onToggle={onToggle} />
          </Group>
        )}
        {meta.length > 0 && (
          <Group label="Meta items" title="Can be league-meta dependent" actions={actions(meta)}>
            <BadgeRow categories={meta} selected={selected} onToggle={onToggle} />
          </Group>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {reliable.length > 0 && (
        <Group label="Categories" actions={actions(reliable)}>
          <BadgeRow categories={reliable} selected={selected} onToggle={onToggle} />
        </Group>
      )}
      {uniques.length > 0 && (
        <Group label="Meta items" title="Can be league-meta dependent" actions={actions(uniques)}>
          <BadgeRow categories={uniques} selected={selected} onToggle={onToggle} />
        </Group>
      )}
      {unreliable.length > 0 && (
        <Group
          label={
            <button
              type="button"
              aria-expanded={unreliableOpen}
              className="flex items-center gap-1 hover:underline"
              onClick={() => setUnreliableOpen((open) => !open)}
            >
              Etc.
              {unreliableOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            </button>
          }
          actions={unreliableOpen ? actions(unreliable) : undefined}
        >
          {unreliableOpen && <BadgeRow categories={unreliable} selected={selected} onToggle={onToggle} />}
        </Group>
      )}
    </div>
  );
}
