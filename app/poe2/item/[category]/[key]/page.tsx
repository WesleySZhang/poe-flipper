import { notFound } from "next/navigation";
import { AppHeader } from "@/components/app-header";
import { ItemDetailPanel } from "@/components/item-detail-panel";
import { parseItemDetailUrlKey, formatItemDisplayName } from "@/lib/poe-ninja";

// A Path of Exile 2 item's page: the same panel as PoE1's app/item/[category]/[key]/page.tsx, with
// PoE2's prices (Exalted), history and predictions. Its own route so an item URL always says which
// game it's for - many names exist in both games.
export default async function Poe2ItemDetailPage({ params }: { params: Promise<{ category: string; key: string }> }) {
  const { category, key } = await params;
  if (category !== "currency" && category !== "item") notFound();

  const { name, variant } = parseItemDetailUrlKey(key);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 p-2 sm:p-6">
      <AppHeader title={`${formatItemDisplayName(name, variant)} (PoE 2)`} />
      <ItemDetailPanel category={category} historyName={name} variant={variant} game="poe2" />
    </div>
  );
}
