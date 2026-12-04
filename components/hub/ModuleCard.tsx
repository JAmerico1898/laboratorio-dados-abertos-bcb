import Link from "next/link";
import type { ModuleDef } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

const BADGE_CLASSES: Record<string, string> = {
  treemap: "bg-accent text-primary",
  barras: "bg-warning/10 text-warning",
  cartograma: "bg-positive/10 text-positive",
  custom: "bg-muted text-muted-foreground",
};

const BADGE_LABELS: Record<string, string> = {
  treemap: "Treemap",
  barras: "Barras",
  cartograma: "Cartograma",
  custom: "Ranking",
};

export default function ModuleCard({ module }: { module: ModuleDef }) {
  return (
    <Link
      href={`/modulos/${module.slug}`}
      className="group block rounded-xl no-underline"
    >
      <Card className="min-h-[170px] gap-0 p-5 shadow-sm transition-all group-hover:-translate-y-0.5 group-hover:shadow-md group-hover:ring-primary/30">
        <span className="mb-4 inline-block w-fit rounded-xl bg-accent p-2 text-3xl">
          {module.icon}
        </span>
        <h3 className="mb-2 font-heading text-base font-bold text-foreground">
          {module.title}
        </h3>
        <p className="text-[0.82rem] leading-relaxed text-muted-foreground">
          {module.description}
        </p>
        <Badge
          className={`mt-3.5 font-mono text-[10px] font-bold uppercase tracking-wider ${BADGE_CLASSES[module.vizType] ?? BADGE_CLASSES.custom}`}
        >
          {BADGE_LABELS[module.vizType] ?? module.vizType}
        </Badge>
      </Card>
    </Link>
  );
}
