"use client";

import { useState, useEffect, useRef } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface BankModality {
  modName: string;
  rate: number;
  rank: number;
  total: number;
}

const HEAD =
  "h-auto bg-muted px-4 py-3.5 font-sans tabular-nums text-[10px] font-bold uppercase tracking-wider text-primary";

export default function BankTab({ segment }: { segment: "pf" | "pj" }) {
  const [banks, setBanks] = useState<string[]>([]);
  const [loadingBanks, setLoadingBanks] = useState(true);
  const [selectedBank, setSelectedBank] = useState("");
  const [bankData, setBankData] = useState<BankModality[]>([]);
  const [loadingBank, setLoadingBank] = useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // Accent-insensitive match, so "itau" finds "ITAÚ UNIBANCO S.A."
  const normalize = (s: string) =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  const needle = normalize(query.trim());
  const suggestions = banks
    .filter((b) => normalize(b).includes(needle))
    .slice(0, 50);

  // Reset the search box when the PF/PJ segment changes
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing pattern, kept as-is in the stack upgrade; revisit when the module is rebuilt
    setQuery("");
    setSelectedBank("");
    setOpen(false);
  }, [segment]);

  // Close the suggestion list on an outside click
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open]);

  const pick = (name: string) => {
    setSelectedBank(name);
    setQuery(name);
    setOpen(false);
  };

  // Fetch bank list once (server caches it)
  useEffect(() => {
    fetch(`/api/taxas/banks?segment=${segment}`)
      .then((r) => r.json())
      .then((d) => {
        setBanks(d.banks ?? []);
        setLoadingBanks(false);
      })
      .catch(() => setLoadingBanks(false));
  }, [segment]);

  // Fetch bank details when selected (single API call, server reads from LRU cache)
  useEffect(() => {
    if (!selectedBank) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing pattern, kept as-is in the stack upgrade; revisit when the module is rebuilt
      setBankData([]);
      return;
    }

    let cancelled = false;
    setLoadingBank(true);

    fetch(`/api/taxas/bank?name=${encodeURIComponent(selectedBank)}&segment=${segment}`)
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled) {
          setBankData(d.modalities ?? []);
          setLoadingBank(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadingBank(false);
      });

    return () => { cancelled = true; };
  }, [selectedBank, segment]);

  if (loadingBanks) {
    return (
      <div className="space-y-3">
        <p className="animate-pulse text-sm text-muted-foreground">
          Carregando lista de instituições...
        </p>
        <Skeleton className="rounded-xl h-12" />
      </div>
    );
  }

  return (
    <>
      <div className="relative mb-4" ref={boxRef}>
        <label
          htmlFor="taxas-bank-search"
          className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
        >
          Selecione o banco:
        </label>
        <Input
          id="taxas-bank-search"
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          autoComplete="off"
          value={query}
          placeholder="Digite para buscar um banco..."
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            if (selectedBank) setSelectedBank("");
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && suggestions.length > 0) {
              e.preventDefault();
              pick(suggestions[0]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          className="h-10 bg-card px-4"
        />
        {open && (
          <ul
            role="listbox"
            className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg bg-popover shadow-md ring-1 ring-foreground/10"
          >
            {suggestions.length > 0 ? (
              suggestions.map((b) => (
                <li key={b}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={b === selectedBank}
                    onClick={() => pick(b)}
                    className="block w-full border-b px-4 py-2 text-left text-sm text-popover-foreground last:border-b-0 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                  >
                    {b}
                  </button>
                </li>
              ))
            ) : (
              <li className="px-4 py-2 text-sm text-muted-foreground">
                Nenhum banco encontrado.
              </li>
            )}
          </ul>
        )}
      </div>

      {selectedBank && (
        <>
          <h3 className="mb-4 font-heading text-xl font-bold text-foreground">
            🏦 {selectedBank}
          </h3>

          {loadingBank ? (
            <div className="space-y-3">
              <p className="animate-pulse text-sm text-muted-foreground">
                Buscando taxas...
              </p>
              <Skeleton className="rounded-xl h-48" />
            </div>
          ) : bankData.length > 0 ? (
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className={HEAD}>Modalidade</TableHead>
                    <TableHead className={`${HEAD} w-32 text-right`}>Taxa (% a.a.)</TableHead>
                    <TableHead className={`${HEAD} w-32 text-center`}>Posição</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {bankData.map((row, i) => (
                    <TableRow key={i}>
                      <TableCell className="whitespace-normal px-4 py-3 text-sm font-bold text-foreground">
                        {row.modName}
                      </TableCell>
                      <TableCell className="px-4 py-3 text-right font-sans tabular-nums text-sm font-bold text-foreground">
                        {row.rate.toFixed(2)}
                      </TableCell>
                      <TableCell className="px-4 py-3 text-center font-sans tabular-nums text-sm font-semibold text-primary">
                        {row.rank}º de {row.total}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {selectedBank}: dados indisponíveis.
            </p>
          )}
        </>
      )}
    </>
  );
}
