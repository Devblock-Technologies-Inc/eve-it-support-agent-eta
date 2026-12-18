import type { IntegrationState, PlatformStatus } from "@core/config/platform-status";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const STATE_LABEL: Record<IntegrationState, string> = {
  live: "Connected",
  fallback: "Local fallback",
  unconfigured: "Not configured",
};

function StateDot({ state }: { readonly state: IntegrationState }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2 shrink-0 rounded-full",
        state === "live" && "bg-success",
        state === "fallback" && "bg-warning",
        state === "unconfigured" && "border border-muted-foreground/60",
      )}
    />
  );
}

const ENVIRONMENT_LABEL = { development: "Development", preview: "Preview", production: "Production" } as const;

/** What this deployment is connected to. Contains no secrets. */
export function PlatformStatusPanel({ status }: { readonly status: PlatformStatus }) {
  return (
    <section aria-labelledby="platform-status-title" className="rounded-xl border bg-card p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 id="platform-status-title" className="whitespace-nowrap font-medium text-xs">
          Platform status
        </h2>
        <span className="whitespace-nowrap rounded-full border px-1.5 py-px text-[11px] text-muted-foreground">
          {status.isVercel ? ENVIRONMENT_LABEL[status.environment] : "Local dev"}
        </span>
      </div>
      <ul className="space-y-1">
        {status.integrations.map((integration) => (
          <li key={integration.id}>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-1 py-0.5 text-left text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <StateDot state={integration.state} />
                  <span className="flex-1 truncate">{integration.label}</span>
                  <span className="text-[11px] text-muted-foreground">{STATE_LABEL[integration.state]}</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="max-w-60">
                {integration.detail}
              </TooltipContent>
            </Tooltip>
          </li>
        ))}
      </ul>
      {status.authMode === "public-demo" ? (
        <p className="mt-2 border-t pt-2 text-[11px] text-muted-foreground leading-snug">
          Public demo access. Set APP_ACCESS_KEY to require a key.
        </p>
      ) : null}
    </section>
  );
}
