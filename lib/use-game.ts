"use client";

import { useSyncExternalStore } from "react";
import type { Game } from "./games";

/**
 * The site-wide game (PoE 1 or PoE 2), remembered per browser in localStorage. PoE 1 has every
 * page; PoE 2 only Flip Predictions (and its item pages) and the Past league simulator.
 *
 * Kept in the browser, not a cookie: a cookie read on the server would make every page dynamic, and
 * each dynamic route is its own Vercel function (Hobby allows 12; see app/api/[...path]/route.ts).
 * GAME_INIT_SCRIPT copies the stored value onto <html data-game> before the page paints, so CSS
 * (the `poe2:` variant in globals.css) can hide PoE 1-only nav links without a flash.
 */
export const GAME_STORAGE_KEY = "poe-flipper-game";
/** Where Flip Predictions kept the choice before it went site-wide - still read, so it carries over. */
const LEGACY_GAME_STORAGE_KEY = "flip-predictions-game";
const CHANGE_EVENT = "poe-flipper-game-change";

export const GAME_INIT_SCRIPT = `try{var g=localStorage.getItem("${GAME_STORAGE_KEY}")||localStorage.getItem("${LEGACY_GAME_STORAGE_KEY}");document.documentElement.setAttribute("data-game",g==="poe2"?"poe2":"poe1")}catch(e){}`;

function readGame(): Game {
  try {
    const stored = localStorage.getItem(GAME_STORAGE_KEY) ?? localStorage.getItem(LEGACY_GAME_STORAGE_KEY);
    return stored === "poe2" ? "poe2" : "poe1";
  } catch {
    return "poe1";
  }
}

function subscribe(onChange: () => void) {
  // CHANGE_EVENT: this tab's own writes; "storage": another tab's, which setGame never ran for here -
  // copy it onto <html data-game> too, or the CSS-driven nav and league caption stay on the old game.
  const onStorage = () => {
    document.documentElement.setAttribute("data-game", readGame());
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function setGame(game: Game) {
  try {
    localStorage.setItem(GAME_STORAGE_KEY, game);
  } catch {}
  document.documentElement.setAttribute("data-game", game);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The site-wide game, or null during server render and hydration (the stored value isn't known
 *  yet) - wait for it before fetching game-specific data, so a PoE 2 user doesn't load PoE 1 first. */
export function useGame(): Game | null {
  return useSyncExternalStore(subscribe, readGame, () => null);
}
