import { AppHeader } from "@/components/app-header";
import { Poe1Only } from "@/components/poe1-only";
import { CurrencyExchangeFlipPanel } from "@/components/currency-exchange-flip-panel";

export default function FaustusPage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-2 sm:p-6">
      <AppHeader title="Currency Exchange Flip" />
      <Poe1Only>
        <CurrencyExchangeFlipPanel />
      </Poe1Only>
    </div>
  );
}
