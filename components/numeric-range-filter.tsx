"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";

export interface NumericRange {
  min?: number;
  max?: number;
}

export function isWithinRange(value: number, range: NumericRange): boolean {
  if (range.min !== undefined && value < range.min) return false;
  if (range.max !== undefined && value > range.max) return false;
  return true;
}

/**
 * Plain min/max text inputs that filter live as you type - sits with the rest of the panel's
 * controls rather than tucked behind an icon on the column header, so the active filter (and its
 * values) stays visible at a glance.
 */
export function NumericRangeFilter({
  label,
  onChange,
  initialMin,
}: {
  label: string;
  onChange: (range: NumericRange) => void;
  /** Pre-fills the Min field on mount (e.g. defaulting to 1 when a caller switches to divine mode -
   *  see flip-suggestions-panel.tsx/mirage-simulator-panel.tsx, which key this component on the
   *  price unit so it remounts, rather than fighting this component's own typing state via an
   *  effect). Only read once, at mount - never overwrites what the user is actively typing. */
  initialMin?: number;
}) {
  const [minText, setMinText] = useState(initialMin !== undefined ? String(initialMin) : "");
  const [maxText, setMaxText] = useState("");

  function emit(min: string, max: string) {
    const parsedMin = min.trim() === "" ? undefined : Number(min);
    const parsedMax = max.trim() === "" ? undefined : Number(max);
    onChange({
      min: parsedMin !== undefined && Number.isFinite(parsedMin) ? parsedMin : undefined,
      max: parsedMax !== undefined && Number.isFinite(parsedMax) ? parsedMax : undefined,
    });
  }

  // One line, label first - "Cost (c) [0] - [inf]" - so the controls row it sits in stays one input tall.
  const heading = label.charAt(0).toUpperCase() + label.slice(1);
  return (
    <div role="group" aria-label={heading} className="flex items-center gap-2">
      <span className="text-sm font-medium whitespace-nowrap">{heading}</span>
      <Input
        aria-label={`Min ${label}`}
        type="number"
        placeholder="0"
        value={minText}
        onChange={(e) => {
          setMinText(e.target.value);
          emit(e.target.value, maxText);
        }}
        className="w-20"
      />
      <span aria-hidden className="text-muted-foreground">
        –
      </span>
      <Input
        aria-label={`Max ${label}`}
        type="number"
        placeholder="∞"
        value={maxText}
        onChange={(e) => {
          setMaxText(e.target.value);
          emit(minText, e.target.value);
        }}
        className="w-20"
      />
    </div>
  );
}
