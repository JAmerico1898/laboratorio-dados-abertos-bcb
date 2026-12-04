import { Card, CardContent } from "@/components/ui/card";
import { formatBRL } from "@/lib/formatting";

interface SummaryMetricsProps {
  total: number;
  systemTotal: number;
  count: number;
  top5Share: number;
  quarterLabel: string;
}

export function Metric({
  label,
  value,
  note,
  valueClassName = "text-xl",
}: {
  label: string;
  value: string | number;
  note?: string;
  valueClassName?: string;
}) {
  return (
    <Card size="sm">
      <CardContent>
        <div className="font-heading text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {label}
        </div>
        <div className={`font-sans tabular-nums font-bold text-primary ${valueClassName}`}>{value}</div>
        {note && (
          <div className="mt-0.5 text-[11px] text-muted-foreground">{note}</div>
        )}
      </CardContent>
    </Card>
  );
}

export default function SummaryMetrics({
  total,
  systemTotal,
  count,
  top5Share,
  quarterLabel,
}: SummaryMetricsProps) {
  const selectionPct = systemTotal > 0 ? (total / systemTotal) * 100 : 0;

  return (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
      <Metric label="Total do Sistema" value={formatBRL(systemTotal)} />
      <Metric
        label="Total Selecionado"
        value={formatBRL(total)}
        note={`${selectionPct.toFixed(1)}% do sistema`}
      />
      <Metric label="Nº de Instituições (sel.)" value={count} />
      <Metric label="Top 5 (% Selecionado)" value={`${top5Share.toFixed(1)}%`} />
      <Metric label="Período" value={quarterLabel} />
    </div>
  );
}
