"use client";

import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { InstitutionRow } from "@/lib/types";
import { formatBRL } from "@/lib/formatting";
import SegmentPill from "./SegmentPill";

interface Top20TableProps {
  data: InstitutionRow[];
  total: number;
  /** Total do Sistema Financeiro Nacional (all segments) */
  systemTotal: number;
  /** Label for the value column */
  valueLabel?: string;
}

const MEDALS = ["🏆", "🥈", "🥉"];

const HEAD =
  "h-auto bg-muted px-4 py-3.5 font-sans tabular-nums text-[10px] font-bold uppercase tracking-wider text-primary";

export default function Top20Table({
  data,
  systemTotal,
  valueLabel = "Valor",
}: Top20TableProps) {
  const top20 = data.slice(0, 20);
  // Scale bars relative to the largest institution
  const maxSaldo = top20.length > 0 ? Math.abs(top20[0].Saldo) : 1;

  return (
    <div>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table aria-label="Top 20 instituições">
          <TableCaption className="sr-only">
            Ranking das 20 maiores instituições por {valueLabel}
          </TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead scope="col" className={`${HEAD} w-12`}>•</TableHead>
              <TableHead scope="col" className={HEAD}>Instituição</TableHead>
              <TableHead scope="col" className={`${HEAD} w-24`}>Segmento</TableHead>
              <TableHead scope="col" className={`${HEAD} w-36 text-right`}>
                {valueLabel.toUpperCase()}
              </TableHead>
              <TableHead scope="col" className={`${HEAD} w-44 text-right`}>% SISTEMA</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {top20.map((inst, i) => {
              const pct = systemTotal > 0 ? (Math.abs(inst.Saldo) / systemTotal) * 100 : 0;
              const barWidth = maxSaldo > 0 ? (Math.abs(inst.Saldo) / maxSaldo) * 100 : 0;
              return (
                <TableRow key={inst.CodInst}>
                  <TableCell className="px-4 py-3 text-center font-sans tabular-nums text-sm font-bold text-muted-foreground">
                    {i < 3 ? MEDALS[i] : `${i + 1}`}
                  </TableCell>
                  <TableCell className="whitespace-normal px-4 py-3">
                    <div className="text-sm font-bold text-foreground">
                      {inst.NomeReduzido}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">
                      {inst.NomeDisplay}
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <SegmentPill segment={inst.Segmento} />
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right font-sans tabular-nums text-sm font-bold text-foreground">
                    {formatBRL(Math.abs(inst.Saldo))}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <span className="w-14 text-right font-sans tabular-nums text-xs font-semibold text-primary">
                        {pct.toFixed(2)}%
                      </span>
                      <div className="h-2.5 w-24 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-primary/60"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {data.length > 20 && (
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Mostrando 20 de {data.length} instituições
        </p>
      )}
    </div>
  );
}
