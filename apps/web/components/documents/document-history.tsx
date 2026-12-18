"use client";

import { EyeIcon, FileTextIcon, RotateCwIcon } from "lucide-react";
import type { DocumentDto } from "@core/documents/dto";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatBytes, formatDateTime, formatDuration } from "@/lib/format";
import { DocumentStatusBadge } from "./status-badge";

export function DocumentHistory({
  documents,
  onInspect,
  onRetry,
  retrying,
}: {
  readonly documents: readonly DocumentDto[];
  readonly onInspect: (id: string) => void;
  readonly onRetry: (id: string) => void;
  readonly retrying: ReadonlySet<string>;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="space-y-1">
          <CardTitle>Processing history</CardTitle>
          <CardDescription>
            Newest first, numbered in submission order. Processing runs in parallel, so completion order can differ.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        {documents.length === 0 ? (
          <EmptyState
            icon={<FileTextIcon />}
            title="No documents yet"
            description="Upload a PDF to watch it move through private storage, the queue, the document agent, and into this history."
          />
        ) : (
          <Table>
            <TableCaption>Document processing history</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12">#</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Uploaded</TableHead>
                <TableHead className="text-right">Size</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Duration</TableHead>
                <TableHead className="min-w-64">Summary</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.map((document) => (
                <TableRow key={document.id}>
                  <TableCell className="text-muted-foreground tabular">{document.sequence}</TableCell>
                  <TableCell className="max-w-56">
                    <button
                      className="block max-w-full truncate rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      onClick={() => onInspect(document.id)}
                      type="button"
                    >
                      {document.fileName}
                    </button>
                    <span className="text-muted-foreground text-xs">
                      {document.pageCount !== null ? `${document.pageCount} pages` : "—"}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{formatDateTime(document.submittedAt)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular">{formatBytes(document.sizeBytes)}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <DocumentStatusBadge stalled={document.stalled} status={document.status} />
                      {document.retries > 0 ? (
                        <span className="text-muted-foreground text-xs">
                          {document.retries} {document.retries === 1 ? "redelivery" : "redeliveries"}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular">{formatDuration(document.processingDurationMs)}</TableCell>
                  <TableCell className="max-w-md">
                    {document.summary ? (
                      <p className="line-clamp-2 text-muted-foreground">{document.summary}</p>
                    ) : document.errorMessage && (document.status === "failed" || document.status === "retrying") ? (
                      <p className="line-clamp-2 text-danger-foreground">{document.errorMessage}</p>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {document.recoverable ? (
                        <Button
                          disabled={retrying.has(document.id)}
                          onClick={() => onRetry(document.id)}
                          size="xs"
                          variant="outline"
                        >
                          <RotateCwIcon />
                          Retry
                        </Button>
                      ) : null}
                      <Button onClick={() => onInspect(document.id)} size="xs" variant="ghost">
                        <EyeIcon />
                        View
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
