"use client";

import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { RankingsResponse, RankingEntry } from "@/lib/types";

const HEAD =
  "h-auto bg-muted px-4 py-3.5 font-sans tabular-nums text-[10px] font-bold uppercase tracking-wider text-primary";

function RankingTable({
  rows,
  toneClass,
}: {
  rows: RankingEntry[];
  toneClass: string;
}) {
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">Sem dados</p>;
  }
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className={`${HEAD} w-10`}>#</TableHead>
            <TableHead className={HEAD}>Instituição</TableHead>
            <TableHead className={`${HEAD} w-28 text-right`}>Taxa (% a.a.)</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, i) => (
            <TableRow key={i}>
              <TableCell className="px-4 py-3 text-center font-sans tabular-nums text-sm text-muted-foreground">
                {i + 1}
              </TableCell>
              <TableCell className="whitespace-normal px-4 py-3 text-sm font-bold text-foreground">
                {String(row.InstituicaoFinanceira ?? "—")}
              </TableCell>
              <TableCell className={`px-4 py-3 text-right font-sans tabular-nums text-sm font-bold ${toneClass}`}>
                {Number(row.TaxaJurosAoAno ?? 0).toFixed(2)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

interface RankingsTabProps {
  data: RankingsResponse | null;
  isLoading: boolean;
  error: string | null;
}

export default function RankingsTab({ data, isLoading, error }: RankingsTabProps) {
  if (isLoading) {
    return (
      <div className="space-y-4">
        <p className="animate-pulse text-sm text-muted-foreground">
          Carregando rankings de taxas de juros...
        </p>
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="rounded-xl h-64" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border p-4 text-sm text-destructive">
        Erro ao carregar rankings: {error}
      </div>
    );
  }

  if (!data?.modalities || Object.keys(data.modalities).length === 0) {
    return (
      <div className="text-center text-muted-foreground">
        Nenhum dado de ranking disponível.
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {Object.entries(data.modalities).map(([slug, mod]) => {
        if (mod.top10.length === 0 && mod.bottom10.length === 0) return null;
        const totalIFs = new Set([
          ...mod.top10.map((r) => r.InstituicaoFinanceira),
          ...mod.bottom10.map((r) => r.InstituicaoFinanceira),
        ]).size;
        const refDate = mod.latestDate
          ? new Date(mod.latestDate).toLocaleDateString("pt-BR")
          : "";

        return (
          <div key={slug}>
            <div className="mb-3 flex items-baseline gap-2">
              <h3 className="font-heading text-base font-bold text-foreground">
                {mod.name}
              </h3>
              <span className="text-xs text-muted-foreground">
                ({totalIFs} IFs)
              </span>
              {refDate && (
                <span className="ml-auto font-sans tabular-nums text-xs text-muted-foreground">
                  📅 <span className="font-bold text-primary">{refDate}</span>
                </span>
              )}
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="mb-2 text-sm font-semibold text-destructive">
                  ▲ Maiores Taxas
                </p>
                <RankingTable rows={mod.bottom10} toneClass="text-destructive" />
              </div>
              <div>
                <p className="mb-2 text-sm font-semibold text-positive">
                  ▼ Menores Taxas
                </p>
                <RankingTable rows={mod.top10} toneClass="text-positive" />
              </div>
            </div>
            <div className="mt-4 border-b" />
          </div>
        );
      })}
    </div>
  );
}
