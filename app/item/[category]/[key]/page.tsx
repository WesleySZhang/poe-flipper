import { notFound } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { ItemDetailPanel } from "@/components/item-detail-panel";
import { FollowGame } from "@/components/poe1-only";
import { parseItemDetailUrlKey, formatItemDisplayName } from "@/lib/poe-ninja";
import { parseGame } from "@/lib/games";
import { poe2ItemType } from "@/lib/poe2-items";

// Next.js 16 passes dynamic route params as a Promise (confirmed against
// node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/dynamic-routes.md - no
// other dynamic route existed in this app to copy the convention from). Verified live: `key`
// arrives here STILL percent-encoded (e.g. "Orb%20of%20Intention" before itemDetailUrlKey started
// using "_" for spaces instead) - parseItemDetailUrlKey does its own decodeURIComponent.
//
// Also serves Path of Exile 2 items: /poe2/item/<category>/<key> is rewritten here with ?game=poe2
// (next.config.ts) rather than being its own route, because each dynamic route is a separate Vercel
// function and the Hobby plan allows 12 (see app/api/[...path]/route.ts).
export default async function ItemDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ category: string; key: string }>;
  searchParams: Promise<{ game?: string }>;
}) {
  const { category, key } = await params;
  if (category !== "currency" && category !== "item") notFound();
  const game = parseGame((await searchParams).game);

  const { name, variant } = parseItemDetailUrlKey(key);
  const title = formatItemDisplayName(name, variant);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 p-2 sm:p-6">
      <AppHeader title={game === "poe2" ? `${title} (PoE 2)` : title} league={game} />
      <FollowGame game={game} />
      <ItemDetailPanel category={category} historyName={name} variant={variant} game={game} knownType={game === "poe2" ? poe2ItemType(name) : undefined} />
    </div>
  );
}
