"use client";

import { useState, useEffect } from "react";
import RankingsTab from "./tabs/RankingsTab";
import BankTab from "./tabs/BankTab";
import ChartsTab from "./tabs/ChartsTab";
import type { RankingsResponse } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type Segment = "pf" | "pj";

const SEGMENTS: { key: Segment; label: string }[] = [
  { key: "pf", label: "Pessoa Física" },
  { key: "pj", label: "Pessoa Jurídica" },
];

const TABS = [
  { key: "rankings", label: "📊 Ranking" },
  { key: "bank", label: "🏦 Banco Individual" },
  { key: "charts", label: "📈 Gráficos" },
];

export default function TaxasJurosClient() {
  const [segment, setSegment] = useState<Segment>("pf");
  const [activeTab, setActiveTab] = useState("rankings");

  // Batch rankings endpoint for the active segment — fast, pre-computed.
  const [rankingsData, setRankingsData] = useState<RankingsResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing pattern, kept as-is in the stack upgrade; revisit when the module is rebuilt
    setIsLoading(true);
    setError(null);
    fetch(`/api/taxas/rankings?segment=${segment}`)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => {
        if (cancelled) return;
        setRankingsData(d);
        setIsLoading(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e.message);
        setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [segment]);

  return (
    <>
      {/* Segment toggle */}
      <div className="mb-4 flex gap-1 rounded-xl bg-muted p-1">
        {SEGMENTS.map((seg) => (
          <button
            key={seg.key}
            aria-pressed={segment === seg.key}
            onClick={() => setSegment(seg.key)}
            className={`flex-1 rounded-lg px-4 py-2.5 text-sm font-bold transition-all ${
              segment === seg.key
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {seg.label}
          </button>
        ))}
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(String(v))}>
        <TabsList className="mb-4 h-auto! w-full rounded-xl p-1">
          {TABS.map((tab) => (
            <TabsTrigger
              key={tab.key}
              value={tab.key}
              className="rounded-lg px-4 py-2.5 font-semibold data-active:bg-card data-active:text-primary"
            >
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="rankings">
          <RankingsTab data={rankingsData} isLoading={isLoading} error={error} />
        </TabsContent>
        {/* key={segment} remounts these so their internal selections reset on switch */}
        <TabsContent value="bank">
          <BankTab key={segment} segment={segment} />
        </TabsContent>
        <TabsContent value="charts">
          <ChartsTab key={segment} segment={segment} />
        </TabsContent>
      </Tabs>
    </>
  );
}
