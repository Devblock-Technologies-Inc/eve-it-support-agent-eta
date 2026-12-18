"use client";

import { KeyRoundIcon, Loader2Icon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function AccessForm() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    const key = String(new FormData(event.currentTarget).get("key") ?? "");
    const response = await fetch("/api/access", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    }).catch(() => null);
    if (response?.ok) {
      // A full load so Server Components re-read the new access cookie.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
      return;
    }
    setPending(false);
    setError(response?.status === 401 ? "That access key is not valid." : "Something went wrong. Try again.");
  };

  return (
    <form className="space-y-3" onSubmit={submit}>
      <label className="block space-y-1.5">
        <span className="font-medium text-sm">Access key</span>
        <Input autoComplete="current-password" autoFocus name="key" required type="password" aria-invalid={error !== null} aria-describedby={error ? "access-error" : undefined} />
      </label>
      {error !== null ? (
        <p id="access-error" className="text-danger-foreground text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <Button className="w-full" disabled={pending} type="submit">
        {pending ? <Loader2Icon className="motion-safe:animate-spin" /> : <KeyRoundIcon />}
        Continue
      </Button>
    </form>
  );
}
