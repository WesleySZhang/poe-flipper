import { AppHeader } from "@/components/app-header";
import { Poe2Only } from "@/components/poe1-only";
import { TradingHoursPanel } from "@/components/trading-hours-panel";

export default function TradingHoursPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-2 sm:p-6">
      <AppHeader title="Best trading hours" league="poe2" />
      <Poe2Only>
        <TradingHoursPanel />
      </Poe2Only>
    </div>
  );
}
