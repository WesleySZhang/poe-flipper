import type { Game } from "./games";
import { applyTrackerRules, describeQuery, parseTradeSearchUrl, type TradeQuery } from "./trade-query";

/**
 * Reads the searches files - shared by the tracker (scripts/track-sold-listings.ts) and its PR
 * check (scripts/check-sold-searches.ts), so both see exactly the same searches. One file per game,
 * same format; a link for the other game is an error. Server/script only.
 */
export const SEARCHES_DOCS: Record<Game, string> = {
  poe1: "sold-tracker/searches.md",
  poe2: "sold-tracker/searches-poe2.md",
};
export const SEARCHES_DOC = SEARCHES_DOCS.poe1;
export const GAME_LABEL: Record<Game, string> = { poe1: "PoE 1", poe2: "PoE 2" };

export interface TrackedSearch {
  label: string;
  /** The link as written. */
  url: string;
  /** The link's query with the tracker's rules applied; absent when the link can't be read. */
  query?: TradeQuery;
  error?: string;
}

const HEADING = /^##\s+Searches\s*$/i;

/**
 * The links under the "## Searches" heading: one per list item, either `[label](link)` or a bare
 * link (labelled with the item it searches for). A link that can't be read, is for the other game,
 * or reuses a label (labels tie listings to their searches), comes back with `error` set.
 */
export function parseSearchesDoc(text: string, game: Game = "poe1"): TrackedSearch[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start === -1) throw new Error(`${SEARCHES_DOCS[game]} has no "## Searches" heading`);
  const out: TrackedSearch[] = [];
  const labels = new Set<string>();
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(line)) break;
    const item = line.match(/^\s*[-*]\s+(.*)$/)?.[1];
    if (!item) continue;
    const md = item.match(/\[([^\]]+)\]\((\S+?)\)/);
    const url = md?.[2] ?? item.match(/https?:\/\/\S+/)?.[0];
    if (!url) continue;
    let label = md?.[1]?.trim();
    let search: TrackedSearch;
    try {
      const parsed = parseTradeSearchUrl(url);
      label ||= describeQuery(parsed.query) ?? `Search ${out.length + 1}`;
      search =
        parsed.game === game
          ? { label, url, query: applyTrackerRules(parsed.query) }
          : { label, url, error: `A ${GAME_LABEL[parsed.game]} link - it belongs in ${SEARCHES_DOCS[parsed.game]}` };
    } catch (e) {
      search = { label: label || `Search ${out.length + 1}`, url, error: (e as Error).message };
    }
    if (labels.has(search.label)) {
      search = { label: `${search.label} (${out.length + 1})`, url, error: `Duplicate label "${search.label}" - give each search its own` };
    }
    labels.add(search.label);
    out.push(search);
  }
  return out;
}

/** The doc's list lines under "## Searches": where each one is, and what it parses to. */
function searchLines(lines: string[], game: Game): Array<{ index: number; search: TrackedSearch }> {
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start === -1) throw new Error(`${SEARCHES_DOCS[game]} has no "## Searches" heading`);
  const out: Array<{ index: number; search: TrackedSearch }> = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^#{1,2}\s/.test(lines[i])) break;
    const [search] = parseSearchesDoc(`## Searches\n${lines[i]}`, game);
    if (search) out.push({ index: i, search });
  }
  return out;
}

/**
 * Adds a search as the last list item under "## Searches" (the "Add or remove a sold tracker
 * search" workflow). Throws when the link can't be read or is for the other game, or the label or
 * link is already there. `label` defaults to the item the link searches for. Returns the new text and
 * the label used.
 */
export function addSearchToDoc(text: string, link: string, label?: string, game: Game = "poe1"): { text: string; label: string } {
  const url = link.trim();
  const [parsed] = parseSearchesDoc(`## Searches\n- ${url}`, game);
  if (!parsed || parsed.error) throw new Error(parsed?.error ?? `Not a trade site search link: ${url}`);
  const name = label?.trim() || parsed.label;
  if (/[\[\]\r\n]/.test(name)) throw new Error(`A label can't contain [, ] or a line break: ${name}`);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const existing = searchLines(lines, game);
  const sameLabel = existing.find((e) => e.search.label === name);
  if (sameLabel) throw new Error(`A search is already labelled "${name}" - pick another label`);
  const sameLink = existing.find((e) => e.search.url === url);
  if (sameLink) throw new Error(`That link is already tracked as "${sameLink.search.label}"`);
  const item = `- [${name}](${url})`;
  if (existing.length) {
    lines.splice(existing[existing.length - 1].index + 1, 0, item);
  } else {
    // The first item: keep a blank line between it and the heading.
    const start = lines.findIndex((l) => HEADING.test(l));
    if (lines[start + 1] === "") lines.splice(start + 2, 0, item);
    else lines.splice(start + 1, 0, "", item);
  }
  return { text: lines.join(eol), label: name };
}

/** Removes the search with this label, or this link. Throws when none matches. */
export function removeSearchFromDoc(text: string, labelOrLink: string, game: Game = "poe1"): { text: string; label: string } {
  const key = labelOrLink.trim();
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const existing = searchLines(lines, game);
  const match = existing.find((e) => e.search.label === key || e.search.url === key);
  if (!match) {
    const labels = existing.map((e) => `"${e.search.label}"`).join(", ") || "none";
    throw new Error(`No ${GAME_LABEL[game]} search labelled or linked "${key}" (searches: ${labels})`);
  }
  lines.splice(match.index, 1);
  return { text: lines.join(eol), label: match.search.label };
}
