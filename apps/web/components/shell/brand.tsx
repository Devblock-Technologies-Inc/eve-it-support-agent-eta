import Link from "next/link";

export function BrandMark({ className }: { readonly className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={className}>
      <rect width="32" height="32" rx="8" className="fill-foreground" />
      <path
        d="M7 17.5h4.2l2.6-6.5 4.4 11 2.6-6.5H25"
        fill="none"
        className="stroke-background"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Brand() {
  return (
    <Link
      href="/"
      className="flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <BrandMark className="size-8 shrink-0" />
      <span className="min-w-0 leading-tight">
        <span className="block font-semibold text-sm tracking-tight">IT Ops Console</span>
        <span className="block text-muted-foreground text-xs">AI support · Vercel + eve</span>
      </span>
    </Link>
  );
}
