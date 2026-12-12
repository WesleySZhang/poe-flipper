import { cachedJsonResponse } from "@/lib/api-response";
import { getPoe2TradingHours } from "@/lib/poe2-trading-hours";

// PoE 2's Best trading hours file; the daily job rewrites it once a day, so 30 minutes is plenty.
export async function GET(request: Request) {
  return cachedJsonResponse("trading-hours:poe2", 30 * 60 * 1000, request, () => getPoe2TradingHours());
}
