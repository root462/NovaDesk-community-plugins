// The first screen while the usage is read: the page's shape in shimmering
// placeholders under a small animated chart, or what went wrong and a retry.
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Words } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const Block = ({ className }: { className?: string }) => <div className={cn("shimmer rounded-xl border bg-muted/60", className)} />;

export function Loading({ w, error, onRetry }: { w: Words; error: string; onRetry: () => void }) {
  return (
    <>
      <header className="flex items-center gap-3">
        <div className={cn("flex h-7 items-end gap-[3px]", error && "opacity-40")} aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <i key={i} className={cn("block w-[5px] rounded-[2px] bg-primary", error ? "h-2" : "loading-bar")} style={{ animationDelay: `${-0.4 + i * 0.1}s` }} />
          ))}
        </div>
        <div>
          <h1 className="text-lg leading-6 font-semibold tracking-tight">{w.title}</h1>
          <p className="text-xs text-muted-foreground" role="status">
            {error ? `${w.failed}` : w.loading}
          </p>
        </div>
      </header>
      {error ? (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RefreshCw />
            {w.refresh}
          </Button>
        </div>
      ) : (
        <div className="grid gap-3" aria-hidden>
          <div className="grid gap-3 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Block key={i} className="h-[196px]" />
            ))}
          </div>
          <Block className="h-9 rounded-lg" />
          <Block className="h-[300px]" />
          <div className="grid gap-3 lg:grid-cols-2">
            <Block className="h-[240px]" />
            <Block className="h-[240px]" />
          </div>
        </div>
      )}
    </>
  );
}
