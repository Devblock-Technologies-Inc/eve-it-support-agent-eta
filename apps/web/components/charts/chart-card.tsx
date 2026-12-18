"use client";

import { ChartColumnIcon, TableIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface ChartTableData {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | number)[])[];
}

/**
 * A chart in a card, with the table-view twin every chart ships with: the accessible,
 * exact-value equivalent of the visualization.
 */
export function ChartCard({
  title,
  description,
  badge,
  table,
  footer,
  className,
  children,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly badge?: ReactNode;
  readonly table?: ChartTableData;
  readonly footer?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <Card className={className}>
      <CardHeader>
        <div className="min-w-0 space-y-1">
          <CardTitle>{title}</CardTitle>
          {description ? <CardDescription>{description}</CardDescription> : null}
        </div>
        <div className="flex items-center gap-1.5">
          {badge}
          {table ? (
            <Button
              aria-pressed={showTable}
              className="text-muted-foreground"
              onClick={() => setShowTable((value) => !value)}
              size="xs"
              type="button"
              variant="ghost"
            >
              {showTable ? <ChartColumnIcon /> : <TableIcon />}
              {showTable ? "Chart" : "Table"}
            </Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className={cn("flex-1", showTable && "px-0")}>
        {showTable && table ? (
          <div className="max-h-80 overflow-y-auto">
            <Table>
              <TableCaption>{title}</TableCaption>
              <TableHeader>
                <TableRow>
                  {table.columns.map((column, index) => (
                    <TableHead key={column} className={index > 0 ? "text-right" : undefined}>
                      {column}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.rows.map((row, rowIndex) => (
                  <TableRow key={rowIndex}>
                    {row.map((cell, cellIndex) => (
                      <TableCell key={cellIndex} className={cellIndex > 0 ? "text-right tabular" : undefined}>
                        {cell}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          children
        )}
      </CardContent>
      {footer ? <div className="border-t px-5 py-3 text-muted-foreground text-xs">{footer}</div> : null}
    </Card>
  );
}
