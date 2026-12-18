import { DatabaseIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { readEnv } from "@core/config/env";
import { isDatabaseConfigured } from "@core/db/client";
import { getDocumentServices } from "@core/documents/composition";
import { toDocumentDto, toPipelineMetricsDto, type DocumentsOverviewDto } from "@core/documents/dto";
import { getDocumentsOverview } from "@core/documents/service";
import { queueSettingsDto } from "@core/observability/service";
import { DocumentsWorkspace } from "@/components/documents/documents-workspace";
import type { UploadConfig } from "@/components/documents/upload-dropzone";
import { PageHeader } from "@/components/shell/app-shell";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/feedback";
import { requirePageAccess } from "@/server/access";

export const metadata: Metadata = { title: "Document Processing" };

export default async function DocumentsPage() {
  await connection();
  const principal = await requirePageAccess();
  const env = readEnv();

  if (!isDatabaseConfigured()) {
    return (
      <div className="mx-auto w-full max-w-[1400px] space-y-8 px-4 py-8 sm:px-6 lg:px-8">
        <PageHeader
          eyebrow="Pipelines"
          title="Document Processing"
          description="Upload PDFs to private Vercel Blob storage, process them through Vercel Queues, and summarize them with an eve agent."
        />
        <Card>
          <CardContent className="py-6">
            <EmptyState
              icon={<DatabaseIcon />}
              title="Connect Postgres to enable document processing"
              description={
                <>
                  Processing records and history need a persistent database. Set <code className="font-mono">DATABASE_URL</code> (for example
                  Neon from the Vercel Marketplace, or <code className="font-mono">npm run db:up</code> locally) and reload.
                </>
              }
            />
          </CardContent>
        </Card>
      </div>
    );
  }

  const services = await getDocumentServices();
  const { documents, metrics } = await getDocumentsOverview(services.repository, principal, { limit: 50 });
  const now = new Date();
  const initial: DocumentsOverviewDto = {
    documents: documents.map((document) => toDocumentDto(document, now)),
    metrics: toPipelineMetricsDto(metrics),
    queue: queueSettingsDto(),
    generatedAt: now.toISOString(),
  };
  const upload: UploadConfig = {
    mode:
      env.storage.driver === "local"
        ? "local"
        : env.storage.blobCredential === "read-write-token"
          ? "blob-client-token"
          : "blob-presigned",
    maxBytes: env.documents.maxBytes,
    workspaceId: principal.workspaceId,
  };

  return <DocumentsWorkspace initial={initial} upload={upload} />;
}
