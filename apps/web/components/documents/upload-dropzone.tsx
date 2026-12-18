"use client";

import { CheckCircle2Icon, FileUpIcon, Loader2Icon, UploadCloudIcon, XCircleIcon, XIcon } from "lucide-react";
import { useCallback, useRef, useState, type DragEvent } from "react";
import type { ApiErrorDto, DocumentDto } from "@core/documents/dto";
import { buildDocumentPathname } from "@core/storage/types";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

export type UploadMode = "blob-client-token" | "blob-presigned" | "local";

export interface UploadConfig {
  readonly mode: UploadMode;
  readonly maxBytes: number;
  readonly workspaceId: string;
}

type UploadState =
  | { readonly phase: "validating" }
  | { readonly phase: "uploading"; readonly percent: number }
  | { readonly phase: "registering" }
  | { readonly phase: "queued"; readonly sequence: number }
  | { readonly phase: "error"; readonly message: string };

interface UploadItem {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly state: UploadState;
}

class UploadError extends Error {}

/** Reads the first bytes to check the PDF signature before uploading anything. */
async function hasPdfSignature(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const text = new TextDecoder("latin1").decode(head);
  return /%PDF-\d\.\d/.test(text);
}

function uploadLocally(pathname: string, file: File, onProgress: (percent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", `/api/documents/local-upload?pathname=${encodeURIComponent(pathname)}`);
    request.setRequestHeader("content-type", "application/pdf");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) return resolve();
      let message = `Upload failed (${request.status})`;
      try {
        message = (JSON.parse(request.responseText) as ApiErrorDto).error.message;
      } catch {
        // keep the generic message
      }
      reject(new UploadError(message));
    };
    request.onerror = () => reject(new UploadError("Network error during upload."));
    request.send(file);
  });
}

async function uploadToBlob(
  mode: "blob-client-token" | "blob-presigned",
  pathname: string,
  file: File,
  onProgress: (percent: number) => void,
): Promise<void> {
  const client = await import("@vercel/blob/client");
  const upload = mode === "blob-presigned" ? client.uploadPresigned : client.upload;
  await upload(pathname, file, {
    access: "private",
    handleUploadUrl: "/api/documents/upload",
    clientPayload: file.name,
    contentType: "application/pdf",
    onUploadProgress: ({ percentage }) => onProgress(Math.round(percentage)),
  });
}

async function register(pathname: string, fileName: string): Promise<DocumentDto> {
  const response = await fetch("/api/documents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ pathname, fileName }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as ApiErrorDto | null;
    throw new UploadError(body?.error.message ?? `Registration failed (${response.status})`);
  }
  return (await response.json()) as DocumentDto;
}

export function UploadDropzone({
  config,
  disabled = false,
  onRegistered,
}: {
  readonly config: UploadConfig;
  readonly disabled?: boolean;
  readonly onRegistered: (document: DocumentDto) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [items, setItems] = useState<UploadItem[]>([]);

  const update = useCallback((id: string, state: UploadState) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, state } : item)));
  }, []);

  const process = useCallback(
    async (file: File) => {
      const id = crypto.randomUUID();
      const item: UploadItem = { id, name: file.name, size: file.size, state: { phase: "validating" } };
      setItems((current) => [item, ...current].slice(0, 8));
      try {
        if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
          throw new UploadError("Only PDF files are accepted.");
        }
        if (file.size === 0) throw new UploadError("The file is empty.");
        if (file.size > config.maxBytes) {
          throw new UploadError(`The file is larger than ${formatBytes(config.maxBytes)}.`);
        }
        if (!(await hasPdfSignature(file))) {
          throw new UploadError("The file content is not a PDF, even though its name or type says so.");
        }

        const pathname = buildDocumentPathname(config.workspaceId, crypto.randomUUID(), file.name);
        update(id, { phase: "uploading", percent: 0 });
        const onProgress = (percent: number) => update(id, { phase: "uploading", percent });
        if (config.mode === "local") await uploadLocally(pathname, file, onProgress);
        else await uploadToBlob(config.mode, pathname, file, onProgress);

        update(id, { phase: "registering" });
        const document = await register(pathname, file.name);
        update(id, { phase: "queued", sequence: document.sequence });
        onRegistered(document);
      } catch (error) {
        update(id, {
          phase: "error",
          message: error instanceof UploadError ? error.message : error instanceof Error ? error.message : "Upload failed.",
        });
      }
    },
    [config, onRegistered, update],
  );

  const accept = (files: FileList | null) => {
    if (files === null || disabled) return;
    for (const file of Array.from(files)) void process(file);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    accept(event.dataTransfer.files);
  };

  return (
    <div className="space-y-3">
      <div
        onDragEnter={(event) => {
          event.preventDefault();
          if (!disabled) setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-9 text-center transition-colors",
          dragging ? "border-info bg-info/5" : "border-border bg-background",
          disabled && "opacity-60",
        )}
      >
        <span className="flex size-10 items-center justify-center rounded-full border bg-card shadow-xs">
          <UploadCloudIcon aria-hidden="true" className="size-5 text-muted-foreground" />
        </span>
        <div className="space-y-1">
          <p className="font-medium text-sm">Drop PDF files here</p>
          <p className="text-muted-foreground text-xs">
            PDF only · up to {formatBytes(config.maxBytes)} · stored privately, never publicly accessible
          </p>
        </div>
        <Button disabled={disabled} onClick={() => inputRef.current?.click()} size="sm" type="button" variant="outline">
          <FileUpIcon />
          Browse files
        </Button>
        <input
          ref={inputRef}
          accept="application/pdf,.pdf"
          aria-label="Choose PDF files to upload"
          className="sr-only"
          disabled={disabled}
          multiple
          onChange={(event) => {
            accept(event.currentTarget.files);
            event.currentTarget.value = "";
          }}
          tabIndex={-1}
          type="file"
        />
      </div>

      {items.length > 0 ? (
        <ul className="space-y-2" aria-live="polite">
          {items.map((item) => (
            <li key={item.id} className="rounded-lg border bg-card px-3 py-2.5">
              <div className="flex items-center gap-3">
                <UploadIcon state={item.state} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-sm">{item.name}</p>
                  <p className={cn("truncate text-xs", item.state.phase === "error" ? "text-danger-foreground" : "text-muted-foreground")}>
                    {formatBytes(item.size)} · {describe(item.state)}
                  </p>
                </div>
                {item.state.phase === "queued" || item.state.phase === "error" ? (
                  <Button
                    aria-label={`Dismiss ${item.name}`}
                    onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <XIcon />
                  </Button>
                ) : null}
              </div>
              {item.state.phase === "uploading" ? (
                <div
                  aria-label={`Uploading ${item.name}`}
                  aria-valuemax={100}
                  aria-valuemin={0}
                  aria-valuenow={item.state.percent}
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                >
                  <div className="h-full rounded-full bg-info transition-[width]" style={{ width: `${item.state.percent}%` }} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function UploadIcon({ state }: { readonly state: UploadState }) {
  if (state.phase === "queued") return <CheckCircle2Icon aria-hidden="true" className="size-4 shrink-0 text-success" />;
  if (state.phase === "error") return <XCircleIcon aria-hidden="true" className="size-4 shrink-0 text-danger" />;
  return <Loader2Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground motion-safe:animate-spin" />;
}

function describe(state: UploadState): string {
  switch (state.phase) {
    case "validating":
      return "Checking the file…";
    case "uploading":
      return `Uploading ${state.percent}%`;
    case "registering":
      return "Verifying and queueing…";
    case "queued":
      return `Queued as #${state.sequence}`;
    case "error":
      return state.message;
  }
}
