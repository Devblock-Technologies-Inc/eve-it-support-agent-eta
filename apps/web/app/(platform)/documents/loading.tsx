import { Skeleton } from "@/components/ui/feedback";

export default function DocumentsLoading() {
  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-8 px-4 py-8 sm:px-6 lg:px-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading documents…</span>
      <div className="space-y-3">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="grid gap-4 xl:grid-cols-5">
        <Skeleton className="h-64 xl:col-span-2" />
        <Skeleton className="h-64 xl:col-span-3" />
      </div>
      <Skeleton className="h-96" />
    </div>
  );
}
