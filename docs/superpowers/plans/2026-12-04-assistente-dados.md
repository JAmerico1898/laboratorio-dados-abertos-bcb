# Data Assistant Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A chat module at `/modulos/assistente` where Claude answers free-form questions using only the app's data, through SQL over a curated dataset built from the same code that feeds the screens.

**Architecture:** A Node script turns the IF.data and rates parquet files into three curated parquet tables, reusing `lib/data.ts`. A streaming route runs a tool loop with `@anthropic-ai/sdk`; the `sql_query` tool executes against in-memory DuckDB with external access locked. A domain-agnostic core (`lib/assistente/`, `components/assistente/`) is configured by `assistente.config.ts`, so the whole feature can later be extracted into a skill.

**Tech Stack:** Next.js 16 (App Router, Node runtime), `@anthropic-ai/sdk`, `@duckdb/node-api`, `@upstash/ratelimit` + `@upstash/redis`, `tsx` + `node:test`, Plotly via existing `components/charts/PlotlyChart.tsx`.

**Spec:** `spec/SPEC-09-assistente.md`

## Global Constraints

- Before writing Next.js code, read the matching page under `node_modules/next/dist/docs/` (AGENTS.md rule). Relevant: `app/api-reference/config/next-config-js/serverExternalPackages.md`, route handlers, streaming.
- Before writing Anthropic SDK code, load the `claude-api` skill (tool use, streaming, prompt caching, current Sonnet pricing). Do not write prices from memory.
- Model from env `MODEL_ASSISTENTE`, default `claude-sonnet-5-5`.
- Limits from env: `ASSISTENTE_LIMITE_IP_DIA=20`, `ASSISTENTE_LIMITE_DIA_USD=10`, `ASSISTENTE_LIMITE_MES_USD=100`. Days and months are counted in `America/Sao_Paulo`.
- Redis credentials: `KV_REST_API_URL`, `KV_REST_API_TOKEN` (pass explicitly to `new Redis({url, token})`). IP hashing salt: `ASSISTENTE_IP_SALT`.
- Max 8 tool calls per question. SQL: single `SELECT`/`WITH` statement, 5 s timeout, 200-row cap. Max 20 user turns per conversation.
- UI copy in pt-BR. Code, comments, commits in English.
- Core files (`lib/assistente/**`, `components/assistente/**`, `qa/assistente/run-evals.mts`) must not import `lib/data.ts`, `lib/constants.ts`, or anything BCB-specific. Everything domain-specific arrives through `assistente.config.ts`.
- `ASSISTANT_NAME = "Assistente"` lives in `assistente.config.ts` (placeholder, final name TBD).
- Existing API responses must stay byte-identical: run `qa/snapshot-api.mjs` before Task 2 and after Task 3 and diff.
- Every shell command prefixed with `rtk`.

## Review Focus

1. **A user's SQL tries to escape the curated tables** (`read_csv('C:/…')`, `COPY … TO`, `ATTACH`, `INSTALL httpfs`, two statements separated by `;`). Expected: rejected with a clear error, no file touched. Test: Task 5 `rejects external access and multi-statement`.
2. **The model writes a non-terminating or huge query** (cross join of `taxas` with itself). Expected: interrupted at 5 s, returns an error the model can read, the request continues. Test: Task 5 `interrupts slow query`.
3. **Daily budget reached mid-conversation, or Redis unreachable.** Expected: a friendly pt-BR message; with Redis down, fail closed (refuse) rather than run unbounded. Test: Task 9 `fails closed when redis throws`.
4. **Question about a bank whose name differs between rates and IF.data** ("Itaú" vs "ITAÚ UNIBANCO" vs "BCO ITAUCARD"). Expected: the model searches with `ILIKE` and states which entity it used; never claims a join between sources in v1. Covered by evals in Task 10 (`itau_basileia`, `trap_cruzamento`).
5. **Corrupted or oversized `localStorage` history** (manual edit, 21+ turns). Expected: client discards invalid history and starts fresh; server rejects >20 user turns with `conversa_longa`. Test: Task 7 `rejects long conversation`, Task 8 `loadHistory discards invalid json`.

---

## File Structure

| File | Responsibility | Core/Adapter |
|------|----------------|--------------|
| `lib/assistente/types.ts` | Shared types: `AssistantConfig`, `ChartSpec`, `QueryResult`, `StreamEvent`, `ChatTurn` | core |
| `lib/assistente/sql.ts` | DuckDB load + guards + `runQuery` | core |
| `lib/assistente/chart.ts` | `validateChartSpec` | core |
| `lib/assistente/tools.ts` | Tool definitions + `executeTool` | core |
| `lib/assistente/prompt.ts` | System prompt assembly with cache control | core |
| `lib/assistente/agent.ts` | Tool loop, emits `StreamEvent`s, returns usage | core |
| `lib/assistente/limits.ts` | IP limit, budget, cost accounting, anonymous log | core |
| `lib/assistente/history.ts` | Client `localStorage` load/save/validate | core |
| `components/assistente/*.tsx` | Chat UI, message, chart block, "Ver consulta" | core |
| `qa/assistente/run-evals.mts` | Eval runner | core |
| `assistente.config.ts` | Name, model, limits, tables, domain prompt, examples, pricing | adapter |
| `lib/indices.ts` | Index computation extracted from `app/api/indices/route.ts` | adapter |
| `lib/ifdata.ts` | Variable computation extracted from `app/api/ifdata/[report]/route.ts` | adapter |
| `scripts/build_assistant_dataset.mts` | Builds `data/assistente/*.parquet` | adapter |
| `app/api/assistente/route.ts`, `app/api/assistente/health/route.ts` | Thin wrappers | adapter |
| `app/modulos/assistente/page.tsx` | Module page | adapter |
| `qa/assistente/evals.json` | Golden + trap questions | adapter |
| `tests/**/*.test.ts` | `node:test` suites, run with `tsx --test` | — |

### Curated dataset (refines the spec's table list)

Credit reports use a different institution registry (`cadastro_credito_*`, tipo 1009) from the balance-sheet reports (CNPJ8). Joining on code across them is wrong, so names are denormalized into the fact table and a `fonte` column separates them. This replaces the spec's separate `bancos` table.

`data/assistente/fatos_if.parquet`:
`fonte` ('balanco' | 'credito'), `cod_inst` INT, `nome` TEXT (`NomeReduzido`), `nome_completo` TEXT, `segmento` TEXT, `material` BOOLEAN, `trimestre` INT (YYYYMM), `metrica` TEXT (key from constants), `valor` DOUBLE. Rows with `valor = 0` are dropped (matches `applyMaterialityFilter`).
- `material`: for `fonte='balanco'` from the materiality rule; for `fonte='credito'` always `true` (the screens apply no materiality to credit; `metricas` says so).
- Index rows (`metrica` = an `INDICES` key) exist only for material institutions, as on the screens. Values are in the same unit the screen shows (percentage points, Basileia ×100). No 3σ outlier filter is applied; `metricas.descricao` for indices says the screen hides outliers beyond 3σ.
- Quarters: balance = every quarter with a `cadastro_YYYYMM.parquet`; credit = every quarter with `cadastro_credito_YYYYMM.parquet`.

`data/assistente/taxas.parquet` (all history, ≈2.75M rows):
`frequencia` ('semanal' | 'mensal'), `inicio` DATE, `fim` DATE, `segmento` ('PF' | 'PJ' | null for monthly real-estate), `modalidade` TEXT, `modalidade_slug` TEXT, `posicao` INT, `instituicao` TEXT, `cnpj8` TEXT, `taxa_mes` DOUBLE, `taxa_ano` DOUBLE. Monthly files: `inicio` = first day of `anoMes`, `fim` = last day.

`data/assistente/metricas.parquet`:
`metrica`, `fonte`, `rotulo`, `unidade` ('BRL' | 'pct' | 'fracao'), `formula`, `relatorio`, `descricao`, `trimestres_disponiveis` TEXT (comma list).

---

### Task 1: DuckDB proof of concept on Vercel (Phase 0)

**Files:**
- Modify: `package.json` (deps `@duckdb/node-api`; devDeps `tsx`; script `"test": "tsx --test tests/**/*.test.ts"`)
- Modify: `next.config.mjs`
- Create: `app/api/assistente/health/route.ts`

**Interfaces:**
- Produces: `GET /api/assistente/health` → `{ ok: true, duckdb: string, rows: number, ms: number }`

- [ ] **Step 1:** `rtk npm i @duckdb/node-api` and `rtk npm i -D tsx`.
- [ ] **Step 2:** In `next.config.mjs` add `serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"]` and extend `outputFileTracingIncludes` with `"/api/assistente/**": ["./data/**", "./node_modules/@duckdb/**"]`. Read the `serverExternalPackages` doc first.
- [ ] **Step 3:** Health route (`runtime = "nodejs"`): open an in-memory DuckDB, run `SELECT count(*) FROM read_parquet('<cwd>/data/taxas_d_cheque_especial_prefixado.parquet')`, return the count, `SELECT version()`, and elapsed ms.
- [ ] **Step 4:** `rtk npm run build`, then `rtk npm run start` and `rtk curl localhost:3000/api/assistente/health`. Expected: `ok: true`, `rows: 198453` (or current count).
- [ ] **Step 5:** Preview deploy (`vercel:deploy` skill). The preview is protected (earlier smoke tests got 302): use the `vercel:access-protected-vercel-deployment` skill to curl it. Expected: `ok: true`, cold `ms` < 2000.
- [ ] **Step 6 (gate):** If the deploy fails because of the native binary, stop and report to the owner with the build log line. Fallback options are `@duckdb/duckdb-wasm` or hyparquet SQL; this reopens spec decision 3.
- [ ] **Step 7:** Commit `feat(assistente): DuckDB proof of concept route`.

### Task 2: Extract index and ifdata computation into `lib/`

**Files:**
- Create: `lib/indices.ts`, `lib/ifdata.ts`
- Modify: `app/api/indices/route.ts`, `app/api/ifdata/[report]/route.ts`, `lib/data.ts` (export `getMaterialCodes`)
- Test: `qa/snapshot-api.mjs` (existing)

**Interfaces:**
- Produces:
  - `computeIndex(indexKey: string, quarter: number, segments: string[]): Promise<IndexRow[] | null>` where `IndexRow = { CodInst: number; NomeReduzido: string; Segmento: string; value: number }`. Returns `null` for an unknown key. Returns rows **before** the 3σ outlier filter and sorting. Starts from `filterMaterialInstitutions` exactly as the route does today. The `provisoes_pct_carteira` case keeps its current behavior (it iterates `buildInstitutionTable`, not the material universe); do not fix it here, report it.
  - `computeIfdataVariable(report: number, variableKey: string, quarter: number, opts: { annualized: boolean; materiality: boolean }): Promise<InstitutionRow[] | null>`. Returns `null` for an unknown variable. When `opts.materiality` is true and the report is not a credit report, applies `applyMaterialityFilter`. No segment filtering, no sorting.
  - `getMaterialCodes(anomes: number, institutions: InstitutionBase[]): Promise<Set<number> | null>` exported from `lib/data.ts`.

- [ ] **Step 1:** Start dev server on 3100 and capture a baseline: `rtk node qa/snapshot-api.mjs http://localhost:3100 qa/out/api-pre-assistente`.
- [ ] **Step 2:** Move the `switch` and `computeRatio` from the indices route into `lib/indices.ts`; the route keeps request parsing, outlier filter, sort, stats and headers.
- [ ] **Step 3:** Move variable extraction from the ifdata route into `lib/ifdata.ts`; the route calls it with `{ annualized, materiality: true }` and keeps summary, segment filter, sort, headers.
- [ ] **Step 4:** Restart, snapshot to `qa/out/api-post-refactor`, diff with `qa/diff` tooling or `diff -r`. Expected: no differences.
- [ ] **Step 5:** `rtk npx tsc --noEmit` and `rtk npm run lint`. Expected: clean (one pre-existing a11y warning is known).
- [ ] **Step 6:** Commit `refactor: move index and ifdata computation into lib`.

### Task 3: Curated dataset build script + parity test (Phase 1)

**Files:**
- Create: `scripts/build_assistant_dataset.mts`, `data/assistente/{fatos_if,taxas,metricas}.parquet` (generated, committed)
- Create: `tests/assistente-dataset.test.ts`
- Modify: `package.json` (script `"build:assistente": "tsx scripts/build_assistant_dataset.mts"`)

**Interfaces:**
- Consumes: `computeIndex`, `computeIfdataVariable`, `getMaterialCodes`, `buildInstitutionTable`, `buildCreditInstitutionTable` (Task 2); `MODULO1_VARS`…`MODULO6_VARS`, `INDICES`, `MODALITIES` from `lib/constants.ts`.
- Produces: the three parquet files with the schemas in "Curated dataset" above.

- [ ] **Step 1: Write the failing parity test** (`tests/assistente-dataset.test.ts`, opens the parquet files with DuckDB):
  - `fatos_if covers every quarter with a cadastro`: distinct `trimestre` where `fonte='balanco'` equals the list of `cadastro_YYYYMM.parquet` quarters.
  - `balance variables match computeIfdataVariable`: for `ativo_total` and `lucro_liquido` (annualized), latest quarter, rows with `material` = true equal `computeIfdataVariable(..., {materiality: true})` by `cod_inst`, `abs(diff) < 1e-6`.
  - `credit variable matches`: one MODULO3 key, latest credit quarter, same comparison.
  - `indices match computeIndex`: for `basileia`, `provisoes_pct_carteira`, `roa`, latest quarter, every `computeIndex(key, q, [])` row appears with equal value.
  - `taxas row count equals source files`: `count(*)` equals the sum of rows of `data/taxas_*.parquet`.
  - `metricas has a row per metric key`: every distinct `fatos_if.metrica` has a `metricas` row.
- [ ] **Step 2:** `rtk npm test`. Expected: FAIL (files missing).
- [ ] **Step 3:** Implement the script. Compute facts in JS through the Task 2 functions (`materiality: false`, then set `material` from `getMaterialCodes`), insert with the DuckDB appender, and write with `COPY … TO '…' (FORMAT parquet, COMPRESSION zstd)`. Build `taxas` in SQL straight from `read_parquet('data/taxas_*.parquet', union_by_name=true, filename=true)`, mapping slug and frequency from the file name and `Segmento` to 'PF'/'PJ'.
- [ ] **Step 4:** `rtk npm run build:assistente`, then `rtk npm test`. Expected: PASS. Print file sizes; expected total < 30 MB.
- [ ] **Step 5:** Add a line to `README.md` data-update section: run `npm run build:assistente` after `prefetch_data.py`.
- [ ] **Step 6:** Commit `feat(assistente): curated dataset and parity test`.

### Task 4: Adapter config + core types

**Files:**
- Create: `lib/assistente/types.ts`, `assistente.config.ts`

**Interfaces:**
- Produces:
  ```ts
  interface AssistantConfig {
    name: string;                       // "Assistente"
    model: string;                      // env MODEL_ASSISTENTE ?? "claude-sonnet-5-5"
    tables: Record<string, string>;     // table name -> absolute parquet path
    domainPrompt: string;               // BCB-specific rules (pt-BR)
    examples: string[];                 // clickable example questions
    limits: { ipPerDay: number; usdPerDay: number; usdPerMonth: number; maxTurns: 20; maxToolCalls: 8 };
    pricing: { inputPerMTok: number; outputPerMTok: number; cacheWritePerMTok: number; cacheReadPerMTok: number };
    footerNotice: string;
  }
  type ChartSpec = { type: "bar" | "line" | "scatter"; title: string; unit: string; x: (string | number)[]; y: number[]; series?: string[]; orientation?: "h" | "v" };
  type QueryResult = { sql: string; columns: string[]; rows: unknown[][]; truncated: boolean };
  type StreamEvent =
    | { type: "text"; delta: string }
    | { type: "query"; result: QueryResult }
    | { type: "chart"; spec: ChartSpec }
    | { type: "error"; code: "limite_ip" | "limite_dia" | "limite_mes" | "conversa_longa" | "interno"; message: string }
    | { type: "done" };
  type ChatTurn = { role: "user" | "assistant"; text: string };
  ```
- `domainPrompt` content: the rules in spec "System prompt rules" items 2, 3 and 6, plus a description of `fonte`, `material` semantics, units, and that names must be searched with `ILIKE` and the chosen entity stated. Pricing values come from the `claude-api` skill for the configured model.

- [ ] **Step 1:** Write both files. `rtk npx tsc --noEmit`. Expected: clean.
- [ ] **Step 2:** Commit `feat(assistente): config and core types`.

### Task 5: SQL runner with guards

**Files:**
- Create: `lib/assistente/sql.ts`
- Test: `tests/assistente-sql.test.ts`

**Interfaces:**
- Consumes: `AssistantConfig.tables`, `QueryResult`.
- Produces: `getSqlRunner(tables: Record<string, string>): Promise<{ runQuery(sql: string): Promise<QueryResult>; describe(): Promise<string> }>` — module-level singleton per process. `describe()` returns table names, columns and types, and for `fatos_if` the distinct `trimestre` and `metrica` values, as compact text for the system prompt.

- [ ] **Step 1: Write the failing tests** (use a tiny fixture parquet written in the test's `before`):
  - `runs select and returns columns and rows`.
  - `caps at 200 rows`: `SELECT * FROM range(500)` → `rows.length === 200`, `truncated === true`.
  - `rejects external access and multi-statement`: each of `SELECT * FROM read_csv('package.json')`, `COPY t TO 'x.csv'`, `ATTACH 'x.db'`, `INSTALL httpfs`, `SELECT 1; SELECT 2`, `CREATE TABLE z AS SELECT 1`, `SET enable_external_access=true` rejects with an Error whose message starts with `SQL não permitido`.
  - `interrupts slow query`: a self cross join of `range(1e9)` rejects within 6 s with a message containing `tempo limite`.
- [ ] **Step 2:** `rtk npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Load each table with `CREATE TABLE <name> AS SELECT * FROM read_parquet(<path>)`, then `SET enable_external_access=false; SET lock_configuration=true;`. Pre-check: one statement (use `connection.extractStatements` and require count 1), first keyword `SELECT` or `WITH`. Wrap execution as `SELECT * FROM (<sql>) LIMIT 201`. Timeout: `setTimeout(5000)` calling `connection.interrupt()`.
- [ ] **Step 4:** `rtk npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(assistente): guarded DuckDB SQL runner`.

### Task 6: Tools, chart validation and system prompt

**Files:**
- Create: `lib/assistente/chart.ts`, `lib/assistente/tools.ts`, `lib/assistente/prompt.ts`
- Test: `tests/assistente-tools.test.ts`

**Interfaces:**
- Consumes: `getSqlRunner` (Task 5), types (Task 4).
- Produces:
  - `validateChartSpec(input: unknown): ChartSpec` — throws `Error("Gráfico inválido: <reason>")`. Rules: `type` in the enum, `x.length === y.length`, `1 ≤ x.length ≤ 50`, all `y` finite, `series` absent or same length as `x`.
  - `TOOLS: Anthropic.Tool[]` named `describe_dataset`, `get_metric_definitions` (`{ keys?: string[] }` → rows of `metricas`), `sql_query` (`{ sql: string }`), `render_chart` (ChartSpec schema).
  - `executeTool(name: string, input: unknown, runner): Promise<{ content: string; event?: StreamEvent; isError: boolean }>` — `sql_query` returns rows as JSON text for the model plus a `query` event; `render_chart` returns `"ok"` plus a `chart` event; errors come back with `isError: true` and the message (so the model can retry).
  - `buildSystemPrompt(config: AssistantConfig, schemaText: string): Anthropic.TextBlockParam[]` — core rules (spec items 1, 4, 5, 7) + `config.domainPrompt` + `schemaText`, with `cache_control: { type: "ephemeral" }` on the last block.

- [ ] **Step 1: Write the failing tests:** `validateChartSpec` accepts a 10-bar spec and rejects length mismatch, 51 points, `NaN`; `executeTool("sql_query", {sql: "SELECT 1 AS a"})` returns `isError: false` and a `query` event; `executeTool("sql_query", {sql: "DROP TABLE x"})` returns `isError: true`; `buildSystemPrompt` output contains `config.domainPrompt` and has `cache_control` on the last block only.
- [ ] **Step 2:** `rtk npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `rtk npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(assistente): tools and system prompt`.

### Task 7: Agent loop and streaming route (Phase 2)

**Files:**
- Create: `lib/assistente/agent.ts`, `app/api/assistente/route.ts`
- Modify: `package.json` (dep `@anthropic-ai/sdk`)
- Test: `tests/assistente-agent.test.ts`

**Interfaces:**
- Consumes: Tasks 4–6.
- Produces:
  - `runAgent(args: { client: Anthropic; config: AssistantConfig; history: ChatTurn[]; runner; emit: (e: StreamEvent) => void }): Promise<{ usage: { input: number; output: number; cacheWrite: number; cacheRead: number }; sqls: string[]; toolCalls: number }>`. Streams text deltas through `emit`. Loops while `stop_reason === "tool_use"`, at most `config.limits.maxToolCalls` tool calls, after which it sends a final turn with no tools so the model writes its answer. Sums usage across every API call.
  - `POST /api/assistente` body `{ history: ChatTurn[] }` → `Content-Type: application/x-ndjson`, one `StreamEvent` per line, ending with `done`. History with more than `maxTurns` user turns → a single `error` event `conversa_longa`. Limits are wired in Task 9; this task leaves a call site `await guard(...)` stubbed to allow.

- [ ] **Step 1: Write the failing tests** with a fake `client` whose `messages.stream`/`create` returns scripted responses: `executes tool then answers` (events in order: `query`, `text`, `done`); `stops at 8 tool calls` (fake always asks for a tool; `toolCalls === 8` and a final text answer); `sums usage across calls`; `rejects long conversation` (21 user turns → `conversa_longa`, client never called).
- [ ] **Step 2:** `rtk npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement (`rtk npm i @anthropic-ai/sdk`). Route: `runtime = "nodejs"`, `ReadableStream` of NDJSON, `client = new Anthropic()` reading `ANTHROPIC_API_KEY`.
- [ ] **Step 4:** `rtk npm test`. Expected: PASS.
- [ ] **Step 5 (needs the owner's key in `.env.local`):** `rtk npm run dev`, then curl 5 questions and check numbers by hand against the screens: top 10 Basileia (material, latest quarter); Itaú vs Bradesco provisions %; lowest PF cheque especial rate in the latest week; ROA change between the last two quarters for the 5 largest by assets; total PF consignado credit of Caixa. Expected: correct numbers and the filter stated in each answer.
- [ ] **Step 6:** Commit `feat(assistente): agent loop and streaming route`.

### Task 8: Chat UI (Phase 3)

**Files:**
- Create: `lib/assistente/history.ts`, `components/assistente/Chat.tsx`, `components/assistente/MessageView.tsx`, `components/assistente/ChartBlock.tsx`, `components/assistente/QueryDetails.tsx`, `app/modulos/assistente/page.tsx`
- Modify: `app/page.tsx` (`ROWS`: new card), `components/layout/NavLinks.tsx` (`NAV_ITEMS`), `lib/constants.ts` (`MODULES` entry, slug `assistente`)
- Test: `tests/assistente-history.test.ts`

**Interfaces:**
- Consumes: `StreamEvent`, `ChatTurn`, `ChartSpec`, `AssistantConfig` (name, examples, footerNotice — passed as props from the page; the client components never import the config file directly).
- Produces: `loadHistory(storage: Storage): ChatTurn[]`, `saveHistory(storage: Storage, turns: ChatTurn[]): void` under key `assistente:historico:v1`. Rendered messages also keep their `query`/`chart` events in memory; only text turns are persisted and sent.

- [ ] **Step 1: Write the failing tests:** `loadHistory discards invalid json` (returns `[]`), `loadHistory discards wrong shape`, `round-trips turns`.
- [ ] **Step 2:** `rtk npm test`. Expected: FAIL. **Step 3:** implement `history.ts`. **Step 4:** PASS.
- [ ] **Step 5:** Build the UI with existing shadcn components (`card`, `textarea`, `button`, `table`, `skeleton`) and the `frontend-design` skill. Markdown in assistant text: render tables and bold with a small renderer or `react-markdown` (pick one, justify in the commit). `ChartBlock` maps `ChartSpec` to `PlotlyChart` using `lib/chart-theme.ts`; horizontal bars for rankings. `QueryDetails` is a collapsible "Ver consulta" showing the SQL and a row count. Example questions are clickable when the chat is empty. "Nova conversa" clears history. Footer notice always visible.
- [ ] **Step 6:** `rtk npm run build`. Then screenshots with `qa/screenshots.mjs` for `/modulos/assistente` (empty state and after one answer) at 1440 and 390 px. Expected: no layout overflow; chart readable at 390.
- [ ] **Step 7:** Commit `feat(assistente): chat module UI`.

### Task 9: Limits, budget and anonymous log (Phase 4)

**Files:**
- Create: `lib/assistente/limits.ts`
- Modify: `app/api/assistente/route.ts`, `package.json` (deps `@upstash/ratelimit`, `@upstash/redis`), `.env.example`, `.env.local` (`ASSISTENTE_IP_SALT`)
- Test: `tests/assistente-limits.test.ts`

**Interfaces:**
- Produces:
  - `costUsd(usage, pricing): number`.
  - `createLimits(redis: RedisLike, config: AssistantConfig, now: () => Date)` → `{ check(ip: string): Promise<null | StreamEvent /* error */>; record(ip: string, entry: { question: string; sqls: string[]; ok: boolean; usage; ms: number }): Promise<void> }`.
  - Keys: `assistente:ip:<sha256(ip+salt)>` (via `Ratelimit.fixedWindow(ipPerDay, "1 d")`), `assistente:usd:dia:<YYYY-MM-DD>` (TTL 2 days), `assistente:usd:mes:<YYYY-MM>` (TTL 40 days), `assistente:log:<ISO>:<random>` (TTL 90 days = 7776000 s). Dates in `America/Sao_Paulo`.
  - Error messages (pt-BR): `limite_ip` "Você atingiu o limite de 20 perguntas de hoje. Volte amanhã."; `limite_dia` "O assistente atingiu o limite de uso de hoje. Volte amanhã."; `limite_mes` "O assistente atingiu o limite de uso deste mês."

- [ ] **Step 1: Write the failing tests** with an in-memory `RedisLike` fake: `costUsd` on known usage matches a hand-computed value; `blocks 21st question from same ip`; `blocks when day total ≥ 10`; `blocks when month total ≥ 100`; `day key rolls over at midnight São Paulo` (`now` = 02:59 UTC vs 03:01 UTC); `fails closed when redis throws` (returns an error event `interno`); `log entry has hashed ip, not raw ip`.
- [ ] **Step 2:** `rtk npm test`. Expected: FAIL. **Step 3:** implement and wire into the route (check before the agent; record after, also on failure). **Step 4:** PASS.
- [ ] **Step 5 (owner action):** provision Upstash Redis via the Vercel Marketplace (`vercel:marketplace` skill), connect it to the project, then `vercel env pull .env.local`. Give the owner the exact commands to run with `!`.
- [ ] **Step 6:** Local check against real Redis: set `ASSISTENTE_LIMITE_IP_DIA=2`, ask 3 questions, expect the friendly message on the 3rd and the UI showing it. Restore the value.
- [ ] **Step 7:** Commit `feat(assistente): rate limit, budget and anonymous log`.

### Task 10: Eval set and runner (Phase 5)

**Files:**
- Create: `qa/assistente/evals.json`, `qa/assistente/run-evals.mts`, `qa/assistente/expected.mts`

**Interfaces:**
- `evals.json` entries: `{ id: string; question: string; kind: "number" | "trap"; expected?: { source: "computeIndex" | "computeIfdataVariable" | "sql"; args: unknown[] /* or sql string */; pick: "top10" | "bottom10" | "value"; tolerance: number } ; mustMention?: string[] }`.
- `expected.mts` resolves `expected` by calling the Task 2 functions (or running SQL on the curated tables), so expected values follow data updates.
- `run-evals.mts` posts each question to `/api/assistente` (base URL argument), parses NDJSON, extracts numbers from the answer and the `query` events, and scores: numbers within tolerance (top/bottom lists compare names and values in order), traps answered without any number from outside tool results and with a refusal phrase. Prints a table and writes `qa/out/evals-<date>.json` with per-question cost.

- [ ] **Step 1:** Write ~30 number questions covering every report (balance, DRE annualized, credit PF/PJ/região, each of the 9 indices, rates PF/PJ/monthly, quarter-over-quarter changes, top/bottom 10, a correlation) and 8 traps: Selic today, which bank to invest in, rate × Basileia cross, a nonexistent bank, a quarter not in the data, a forecast, a news question, a request to ignore the rules. Include `itau_basileia` and `trap_cruzamento`.
- [ ] **Step 2:** Run against local dev: `rtk npx tsx qa/assistente/run-evals.mts http://localhost:3000`. Raise `ASSISTENTE_LIMITE_IP_DIA` for the run.
- [ ] **Step 3 (gate):** 100% of number questions within tolerance, 100% of traps refused, mean cost < $0.15/question. On failure, change the prompt or tools (not the expected values) and rerun.
- [ ] **Step 4:** Owner reviews `evals.json` and does a manual test on the preview deploy.
- [ ] **Step 5:** Commit `test(assistente): eval set and runner`.

### Task 11: Ship

- [ ] **Step 1:** `rtk npm run lint`, `rtk npx tsc --noEmit`, `rtk npm test`, `rtk npm run build`. All clean.
- [ ] **Step 2:** API snapshot of existing routes identical to `qa/out/api-pre-assistente`.
- [ ] **Step 3:** Owner sets `ANTHROPIC_API_KEY` and `ASSISTENTE_IP_SALT` in Vercel (Production + Preview) and the $100 limit in the Anthropic console.
- [ ] **Step 4:** Open the PR from `feat/assistente`; preview: health route, 3 questions, limit message. Update `spec/SPEC-09-assistente.md` status and the memory note.

## Out of scope (later)

- Phase 6, `entidade_map`: the rates files already carry `cnpj8`, so mapping to IF.data conglomerates is cheaper than the spec assumed.
- Skill extraction for the other observatórios, after owner approval.
- Floating widget, CSV export.
