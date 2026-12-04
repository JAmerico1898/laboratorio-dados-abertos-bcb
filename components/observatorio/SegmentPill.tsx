import { Badge } from "@/components/ui/badge";
import { SEGMENT_COLORS } from "@/lib/chart-theme";
import type { Segment } from "@/lib/types";

export default function SegmentPill({ segment }: { segment: string }) {
  const color = SEGMENT_COLORS[segment as Segment] ?? "var(--muted-foreground)";
  return (
    <Badge
      className="font-sans tabular-nums font-bold tracking-wide"
      style={{
        backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
        color: `color-mix(in srgb, ${color} 80%, var(--foreground))`,
      }}
    >
      {segment}
    </Badge>
  );
}
