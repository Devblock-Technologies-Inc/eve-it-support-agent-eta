"use client";

import { MenuIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { SidebarNav } from "./sidebar-nav";

/** Top bar with a navigation drawer below the `lg` breakpoint. */
export function MobileNav({ brand, status }: { readonly brand: ReactNode; readonly status: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b bg-background/90 px-4 backdrop-blur lg:hidden">
      {brand}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>
          <Button aria-label="Open navigation" size="icon-sm" variant="ghost">
            <MenuIcon />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="gap-4 p-4 pt-14">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">Switch between IT Support, Observability, and Document Processing.</SheetDescription>
          <nav aria-label="Primary">
            <SidebarNav onNavigate={() => setOpen(false)} />
          </nav>
          <div className="mt-auto">{status}</div>
        </SheetContent>
      </Sheet>
    </header>
  );
}
