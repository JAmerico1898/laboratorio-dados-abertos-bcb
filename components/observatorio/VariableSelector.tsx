"use client";

import { useCallback } from "react";
import { cn } from "@/lib/utils";

interface VarOption {
  key: string;
  label: string;
  icon: string;
  description: string;
}

interface VariableSelectorProps {
  variables: VarOption[];
  selected: string;
  onSelect: (key: string) => void;
}

export default function VariableSelector({
  variables,
  selected,
  onSelect,
}: VariableSelectorProps) {
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent, index: number) => {
      let next = index;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        next = (index + 1) % variables.length;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        next = (index - 1 + variables.length) % variables.length;
      }
      if (next !== index) {
        onSelect(variables[next].key);
        // Focus the next element
        const el = document.getElementById(`var-${variables[next].key}`);
        el?.focus();
      }
    },
    [variables, onSelect]
  );

  return (
    <div
      role="radiogroup"
      aria-label="Selecionar variável"
      className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
    >
      {variables.map((v, i) => {
        const isSelected = v.key === selected;
        return (
          <button
            key={v.key}
            id={`var-${v.key}`}
            role="radio"
            aria-checked={isSelected}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(v.key)}
            onKeyDown={(e) => handleKeyDown(e, i)}
            className={cn(
              "cursor-pointer rounded-xl border-2 bg-card p-4 text-center transition-all duration-200 hover:border-primary/40",
              isSelected && "border-primary bg-accent ring-3 ring-primary/10"
            )}
          >
            <div className="mb-1.5 text-3xl">{v.icon}</div>
            <div className="text-sm font-bold text-foreground">
              {v.label}
            </div>
            <div className="mt-1 text-[0.72rem] text-muted-foreground">
              {v.description}
            </div>
          </button>
        );
      })}
    </div>
  );
}
