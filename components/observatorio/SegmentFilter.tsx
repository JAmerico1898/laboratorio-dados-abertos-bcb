"use client";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ALL_SEGMENTS, SEGMENT_DEFINITIONS } from "@/lib/constants";
import { SEGMENT_COLORS } from "@/lib/chart-theme";
import type { Segment } from "@/lib/types";

interface SegmentFilterProps {
  selected: Segment[];
  onChange: (segments: Segment[]) => void;
}

export default function SegmentFilter({
  selected,
  onChange,
}: SegmentFilterProps) {
  const toggle = (seg: Segment) => {
    if (selected.includes(seg)) {
      // Don't allow deselecting all
      if (selected.length > 1) {
        onChange(selected.filter((s) => s !== seg));
      }
    } else {
      onChange([...selected, seg]);
    }
  };

  return (
    <fieldset className="mb-4">
      <div className="mb-2 flex items-center gap-1.5">
        <legend className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Segmentos
        </legend>
        <Popover>
          <PopoverTrigger
            aria-label="O que são os Segmentos?"
            className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold leading-none text-primary-foreground transition-colors hover:bg-primary/85"
          >
            ?
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label="Definição dos Segmentos"
            className="w-[min(28rem,90vw)] p-3"
          >
            <ul className="space-y-2 text-xs leading-snug text-muted-foreground">
              {ALL_SEGMENTS.map((seg) => (
                <li key={seg} className="flex gap-2">
                  <span
                    className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: SEGMENT_COLORS[seg] }}
                  />
                  <span>
                    <span
                      className="font-sans tabular-nums font-bold"
                      style={{ color: SEGMENT_COLORS[seg] }}
                    >
                      {seg}
                    </span>{" "}
                    — {SEGMENT_DEFINITIONS[seg]}
                  </span>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex flex-wrap gap-2">
        {ALL_SEGMENTS.map((seg) => {
          const isChecked = selected.includes(seg);
          const color = SEGMENT_COLORS[seg];
          return (
            <label
              key={seg}
              className="flex cursor-pointer items-center gap-1.5 rounded-pill border bg-card px-3 py-1.5 font-sans tabular-nums text-xs font-bold text-muted-foreground transition-all has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              style={
                isChecked
                  ? {
                      borderColor: color,
                      backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`,
                      color: `color-mix(in srgb, ${color} 80%, var(--foreground))`,
                    }
                  : undefined
              }
            >
              <input
                type="checkbox"
                checked={isChecked}
                onChange={() => toggle(seg)}
                className="sr-only"
              />
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: color }}
              />
              {seg}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
