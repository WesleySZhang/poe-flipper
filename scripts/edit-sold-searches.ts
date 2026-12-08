/**
 * Adds or removes a search in the searches files - run by the "Add or remove a sold tracker
 * search" workflow (.github/workflows/edit-sold-search.yml), which then opens a PR so the usual
 * "Check sold tracker searches" check runs before it's merged. Also works locally:
 *
 *   npx tsx scripts/edit-sold-searches.ts add "<trade site link>" ["<label>"]
 *   npx tsx scripts/edit-sold-searches.ts remove "<label or link>" [poe1|poe2]
 *
 * Adding goes to the game the link is for (a /trade2/ link is PoE 2: sold-tracker/searches-poe2.md).
 * Removing looks in both games' files; give the game when both have that label.
 *
 * Fails (exit 1, nothing written) when the link can't be read, the label or link is already
 * there, or nothing matches a removal. Writes `label`, `game` and `file` to $GITHUB_OUTPUT when set.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import type { Game } from "../lib/games";
import { GAME_LABEL, SEARCHES_DOCS, addSearchToDoc, parseSearchesDoc, removeSearchFromDoc } from "../lib/sold-tracker-searches";
import { parseTradeSearchUrl } from "../lib/trade-query";

const [action, target, extra] = process.argv.slice(2);

function read(game: Game): string {
  return existsSync(SEARCHES_DOCS[game]) ? readFileSync(SEARCHES_DOCS[game], "utf8") : "## Searches\n";
}

try {
  if (!target?.trim()) throw new Error("Give a trade site link (add) or a label/link (remove)");
  let game: Game;
  let result: { text: string; label: string };
  if (action === "add") {
    game = parseTradeSearchUrl(target.trim()).game;
    result = addSearchToDoc(read(game), target, extra, game);
  } else if (action === "remove") {
    const key = target.trim();
    const asked: Game[] = extra === "poe1" || extra === "poe2" ? [extra] : ["poe1", "poe2"];
    const found = asked.filter((g) => parseSearchesDoc(read(g), g).some((s) => s.label === key || s.url === key));
    if (found.length > 1) throw new Error(`Both games have a search "${key}" - say which: remove "${key}" poe1|poe2`);
    game = found[0] ?? asked[0];
    result = removeSearchFromDoc(read(game), key, game);
  } else throw new Error(`Unknown action "${action}" - use add or remove`);
  writeFileSync(SEARCHES_DOCS[game], result.text);
  console.log(`${action === "add" ? "Added" : "Removed"} ${GAME_LABEL[game]} search "${result.label}" (${SEARCHES_DOCS[game]})`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `label=${result.label}\ngame=${GAME_LABEL[game]}\nfile=${SEARCHES_DOCS[game]}\n`);
  }
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
