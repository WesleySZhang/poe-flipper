import { Button } from "@/components/ui/button";

/** What a panel shows when its load failed or timed out (see lib/use-load.ts). */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex items-center gap-3 text-sm text-muted-foreground" role="alert">
      Couldn&apos;t load.
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
