import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-medium text-xs leading-4 [&_svg]:pointer-events-none [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        neutral: "border-transparent bg-secondary text-secondary-foreground",
        outline: "bg-transparent text-muted-foreground",
        success: "border-transparent bg-[color-mix(in_oklab,var(--success)_14%,transparent)] text-success-foreground",
        warning: "border-transparent bg-[color-mix(in_oklab,var(--warning)_18%,transparent)] text-warning-foreground",
        danger: "border-transparent bg-[color-mix(in_oklab,var(--danger)_14%,transparent)] text-danger-foreground",
        info: "border-transparent bg-[color-mix(in_oklab,var(--info)_14%,transparent)] text-info-foreground",
        demo: "border-dashed border-foreground/35 bg-transparent text-foreground",
      },
    },
    defaultVariants: { variant: "neutral" },
  },
);

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
