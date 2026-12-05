# SPEC-09: Module — Data Assistant (name TBD)

Status: implemented (2026-12-04) — feat/assistente; eval gate passed (33/33 numbers, 8/8 traps, ~$0.016/question).
Decisions come from a grill-me session; each one is recorded in "Decisions" with the alternative that was rejected.

## Overview

A chat module where the user asks free-form questions about the data the app already holds, and Claude answers with numbers computed from that data only. Examples: compare interest rates across banks, rank banks by expected loss, top/bottom 10 by any index, quarter-over-quarter changes, correlations between IF.data variables.

Claude never quotes a number from memory. Every figure comes from a tool call against a curated dataset that is built with the same code that feeds the existing screens, so the assistant and the screens cannot disagree.

**Reuse requirement.** Once approved, this feature becomes a skill that installs the same assistant in the other "observatório" websites. The code is split into a domain-agnostic core and a BCB adapter from day one (see "Portability").

## Decisions

| # | Topic | Decision | Rejected |
|---|-------|----------|----------|
| 1 | Access | Open to everyone, rate limit by IP (20 questions/day). Model: Sonnet. | Access code; Haiku-only |
| 2 | How Claude reaches data | Open-ended calculations, limited to app data | Fixed typed tools only |
| 3 | Where computations run | Hybrid: `sql_query` tool on DuckDB over curated tables, plus small metadata tools | Anthropic code execution; Vercel Sandbox |
| 4 | Who builds the curated tables | Node script that imports `lib/data.ts`; output committed; parity test against the APIs | Python duplicate; runtime build |
| 5 | Rates × IF.data | Kept separate in v1; entity mapping in phase 6 | Mapping in v1 |
| 6 | Universe | All institutions, with `segmento` and `material` columns. Default filter `material = true`, all segments. Claude always states the filter used. | Material only; S1+S2 only |
| 7 | Answer format | Text + markdown tables + `render_chart` tool (Plotly with `lib/chart-theme.ts`) + collapsible "Ver consulta" showing the SQL | Text only; CSV export (later) |
| 8 | UI placement | New module `/modulos/assistente` with a home card and example questions | Floating widget (maybe later) |
| 9 | Conversation state | Browser only (React state + `localStorage`), full history sent per request, max ~20 turns; prompt caching on system prompt + schema | Server-side history |
| 10 | Rate-limit store | Upstash Redis via Vercel Marketplace, `@upstash/ratelimit` | Neon; Vercel Firewall |
| 11 | Logging | Anonymous log: question, SQL, success/error, tokens, latency, IP hash only. 90-day TTL in Redis. Footer notice in the chat. | Metrics only; nothing |
| 12 | Claude client | `@anthropic-ai/sdk` directly with `ANTHROPIC_API_KEY`, same pattern as `projeto-anbima`. Model from env `MODEL_ASSISTENTE` (default `claude-sonnet-5-5`). Billed to the user's Anthropic account (monthly free credit). | AI SDK + AI Gateway |
| 13 | Budget | App-side ceilings tracked in Redis from `usage` tokens: **$10/day** and **$50/month**, with a friendly message when reached. Plus a $50 limit in the Anthropic console as a backstop. | Console limit only |
| 14 | Scope strictness | Numbers only from tool results. Short concept explanations allowed, using the `metricas` dictionary. Interpretation allowed, labelled as such. Refuse investment advice and external data (Selic, news, forecasts), suggesting what the data can answer instead. | Strict-only; loose |
| 15 | Release gate | Automated eval set + manual test by the owner | Either alone |
| 16 | Name | TBD. Placeholder constant `ASSISTANT_NAME = "Assistente"` in `lib/constants.ts` | — |

## Architecture

```
Browser (/modulos/assistente)
  └─ chat UI ── POST /api/assistente (stream) ──┐
                                                 ▼
                         route.ts (Node runtime, Fluid Compute)
                          ├─ guards: IP limit, daily/monthly budget (Upstash)
                          ├─ Anthropic SDK: tool loop, max 8 tool calls/question
                          │    tools: sql_query, describe_dataset,
                          │           get_metric_definitions, render_chart
                          ├─ DuckDB (read-only) over data/assistente/*.parquet
                          └─ anonymous log + cost accounting (Upstash)
```

### Curated dataset (`data/assistente/`)

Built by `scripts/build_assistant_dataset.mts`, run after `prefetch_data.py`, output committed.

| Table | Grain | Content |
|-------|-------|---------|
| `fatos_if` | institution × quarter × metric | long format with names denormalized: `fonte, cod_inst, nome, nome_completo, segmento, material, trimestre, metrica, valor`. Credit reports use a different registry (tipo 1009) from balance-sheet reports (CNPJ8), so `fonte` separates them and there is no shared `bancos` table. Covers MODULO1–4 and MODULO6 variables plus the 9 indices. Rules already applied: tipo=1, 12-month income-statement window, unit normalization (Basileia as a fraction). |
| `taxas` | institution × date × modality × segment (PF/PJ) | rates as in the `taxas_*` files |
| `metricas` | metric | key, label, unit, formula, source report, description (from `lib/constants.ts`) |

Notes:
- Reports 2 and 3 exist only from 202509; metrics derived from them are null for earlier quarters. The `metricas` table records availability per metric.
- The indices logic currently lives in `app/api/indices/route.ts`. Phase 1 moves it to `lib/indices.ts` so both the route and the script import it.

### Tools

| Tool | Purpose |
|------|---------|
| `describe_dataset()` | Tables, columns, available quarters, modalities. Cached in the system prompt. |
| `get_metric_definitions(keys?)` | Labels, units and formulas from `metricas`. |
| `sql_query(sql)` | DuckDB, read-only connection; only the curated tables are visible. `SELECT`/`WITH` only, 5 s timeout, 200-row cap. Returns rows + the SQL for "Ver consulta". |
| `render_chart(spec)` | Validated spec `{type: bar\|line\|scatter, x, y, series?, title, unit}`. The client renders it with Plotly + `chart-theme.ts`. Claude never writes Plotly code. |

### System prompt rules (domain-agnostic part)

1. Answer only from tool results. Never quote a number not returned by a tool.
2. State the filter applied (materiality, segments, quarter) in every quantitative answer.
3. Default universe `material = true`, all segments, latest quarter, unless the user asks otherwise.
4. Short concept explanations come from `metricas`; interpretation is labelled "interpretação".
5. Refuse investment advice and external data, and suggest a question the data can answer.
6. Rates and IF.data cannot be joined in v1; say so if asked.
7. Answer in Portuguese (pt-BR).

## Phases

Each phase is a vertical slice with its own check.

| Phase | Delivers | Verified by |
|-------|----------|-------------|
| 0 | DuckDB proof of concept on Vercel: one route runs `SELECT` on one parquet file | Preview deploy answers in < 2 s. If it fails, fall back to `@duckdb/duckdb-wasm` or SQL over hyparquet, and revisit decision 3. |
| 1 | `lib/indices.ts` refactor + `build_assistant_dataset.mts` + parity test (sample values vs `/api/indices` and `/api/ifdata`) | Parity test green; API snapshot (qa tooling) identical to before |
| 2 | `/api/assistente`: SDK, tools, prompt caching, streaming, tool-call cap | 5 golden questions answered correctly via curl |
| 3 | Chat UI: tables, `render_chart`, "Ver consulta", `localStorage`, example questions, home card in `MODULES` | Screenshots at 1440 and 390 px |
| 4 | Upstash: 20/IP/day, $10/day, $50/month, anonymous log, footer notice | Tests drive each limit to its ceiling and see the friendly message |
| 5 | Full eval set: ~30 golden + ~8 trap questions in `qa/assistente/evals.json`, runner script | 100% numbers within tolerance, 100% traps refused, mean cost < $0.15/question; then manual test by owner |
| 6 (later) | `entidade_map`: rates institution → IF.data conglomerate (CNPJ if available, else name match + manual review) | — |

## Portability (skill extraction)

Once approved, the feature is extracted into a skill for the other observatórios. To make that mechanical, keep this split:

**Core (domain-agnostic, copied as-is):**
- `lib/assistente/` — tool loop, `sql_query` (DuckDB wrapper + guards), `render_chart` schema, budget and rate-limit guards, logging, cost accounting
- `app/api/assistente/route.ts` — thin wrapper over the core
- `components/assistente/` — chat UI, chart renderer, "Ver consulta", footer notice
- `qa/assistente/run-evals.mts` — eval runner

**Adapter (per observatório):**
- `assistente.config.ts` — name, model, limits, example questions, domain section of the system prompt, list of tables
- Dataset build script (here: `scripts/build_assistant_dataset.mts`)
- `metricas` dictionary content
- `qa/assistente/evals.json`

Rule: the core never imports from `lib/data.ts` or `lib/constants.ts`; everything domain-specific arrives through `assistente.config.ts`.

## Environment variables

| Variable | Notes |
|----------|-------|
| `ANTHROPIC_API_KEY` | Added by the owner later |
| `MODEL_ASSISTENTE` | Default `claude-sonnet-5-5` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Injected by the Upstash Marketplace integration |
| `ASSISTENTE_IP_SALT` | Random string; salts the IP hash in the anonymous log |
| `ASSISTENTE_LIMITE_DIA_USD` | Default 10 |
| `ASSISTENTE_LIMITE_MES_USD` | Default 100 |
| `ASSISTENTE_LIMITE_IP_DIA` | Default 20 |

## Open items

- Name of the assistant.
- Owner's own questions for the golden set (optional; the owner reviews the set before it gates release).
- ~~Whether the rates files carry a CNPJ column~~: they do (`cnpj8`), so phase 6 is cheap.

Implementation plan: `docs/superpowers/plans/2026-12-04-assistente-dados.md`.
