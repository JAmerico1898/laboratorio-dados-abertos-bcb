# Tema claro + shadcn — plano de migração

Data: 2026-12-04 · Status: concluído — fases 1–6 em `main` via PR #2 (merge `3937fcd`), aprovação visual no preview da Vercel · Branch: `feat/tema-claro-shadcn` (removida)

## Objetivo

Trocar o tema escuro "Dark Cyan Terminal" por um tema claro no padrão dos observatórios
(Seguros, Cias Abertas) e reconstruir a UI sobre componentes shadcn. Mudança **apenas visual**:
estrutura das páginas, textos, ordem dos módulos, rotas, APIs e lógica de dados não mudam.

## Decisões

| # | Tema | Decisão |
|---|------|---------|
| 1 | Stack | Next 14.2 → 16, React 18 → 19, Tailwind 3.4 → 4; shadcn estilo `base-nova` (`@base-ui/react`), igual a `laboratorio-derivativos` |
| 2 | Referência visual | Observatórios (`observatorio-companhias-abertas`, `observatorio-mercado-seguros`): paleta slate clara, Manrope (títulos) + Inter (texto e números com `tabular-nums`), regras de contraste de Cias Abertas |
| 3 | Mapeamento de tokens | Tokens dos observatórios mapeados nas variáveis shadcn (`--background`, `--card`, `--primary`, `--border`, `--muted-foreground`, `--ring`, `--chart-1..5`). Este site vira o primeiro observatório em shadcn e molde para os demais |
| 4 | Cor de marca | `#0e7490` (cyan-700, contraste 5,4:1 sobre branco). Semânticas de Cias Abertas: positivo `#047857`, negativo `#be123c`, alerta `#a3560a` |
| 5 | Modo escuro | Tema claro único. Sem bloco `.dark`, sem `next-themes` |
| 6 | Componentes | `components/ui/` só para shadcn; componentes de domínio vão para `components/observatorio/`; ícones Material Symbols → `lucide-react` |
| 7 | Escopo | Só visual. Vidro/glow (`.glass-card`, `.hero-gradient`) trocados por card com borda e sombra leve |
| 8 | Entrega | Branch própria, uma fase por commit, preview na Vercel, merge em `main` só após aprovação visual |

### Tokens (`app/globals.css`, `:root`)

```css
--background: #f8fafc;        /* bg-primary dos observatórios */
--foreground: #0f172a;
--card: #ffffff;
--card-foreground: #0f172a;
--popover: #ffffff;
--popover-foreground: #0f172a;
--primary: #0e7490;           /* marca BCB */
--primary-foreground: #ffffff;
--secondary: #f1f5f9;         /* bg-surface */
--secondary-foreground: #0f172a;
--muted: #f1f5f9;
--muted-foreground: #5c6b7f;  /* nunca #94a3b8 (2,56:1) */
--accent: #ecfeff;            /* hover com tinta da marca (cyan-50) */
--accent-foreground: #0f172a;
--destructive: #be123c;
--border: #e2e8f0;
--input: #e2e8f0;
--ring: #0e7490;
--positive: #047857;          /* extra, registrar em @theme */
--warning: #a3560a;           /* extra, registrar em @theme */
--radius: 0.75rem;
```

`--chart-1..5`: paleta categórica validada sobre branco (definida na fase 5, a partir das
cores de `lib/constants.ts`, escurecidas para AA).

### Mapeamento de componentes

| Atual | Destino |
|-------|---------|
| `components/ui/Skeleton.tsx` | shadcn `skeleton` (atual removido; evita colisão de nome no Windows) |
| `SegmentFilter`, `VariableSelector` | `components/observatorio/`, sobre shadcn `toggle-group` / `card` |
| `SegmentPill`, `.seg-pill`, `.badge-*` | shadcn `badge` com variantes |
| `Top20Table`, `.top20-table`, 5 `<table>` cruas | shadcn `table` |
| `SearchInput` (autocomplete de bancos, ignora acentos) | shadcn `command` + `popover` (combobox); preservar a busca sem acento |
| `SummaryMetrics`, `.metric-card`, `ModuleCard`, `.hub-card` | shadcn `card` |
| Abas de Taxas de Juros | shadcn `tabs` |
| `TopBar`, `NavLinks` | shadcn `navigation-menu` + `sheet` no mobile |
| `ModuleHeader`, `Footer` | reestilizados com tokens |
| Plotly (`HBarChart`, `TreemapChart`, `ChartsTab`) e `DorlingCartogram` | mantidos; cores via novo `lib/chart-theme.ts` |
| Material Symbols (21 usos) + `<link>` em `app/layout.tsx` | `lucide-react` |

## Fases (uma por commit)

1. **Upgrade de stack sem mudança visual.** Next 16, React 19, Tailwind 4 (config migra de
   `tailwind.config.ts` para `@theme` em `globals.css`), ESLint flat config. Checar
   `react-plotly.js`/`hyparquet`/`swr` em React 19 e mudanças do Next 15+ (`params` async em
   rotas e páginas). Antes: capturar os baselines (snapshot das APIs + screenshots).
   Verificação: build ok, diff de API vazio, diff de screenshots ≈ 0.
2. **shadcn + tokens.** `npx shadcn@latest init` (`base-nova`), `lib/utils.ts` (`cn`), tokens
   claros acima, Manrope + Inter via `next/font`. Remover Space Grotesk/Space Mono.
3. **Base e layout.** Adicionar componentes shadcn; mover os de domínio para
   `components/observatorio/`; TopBar, NavLinks, Footer, ModuleHeader, ModuleCard, landing
   (`app/page.tsx`, 25 cores fixas).
4. **Módulos, um a um.** ativos-passivos, resultado, credito-pf, credito-pj, credito-regiao,
   cartograma, indices, taxas-juros (3 abas), feedback, sobre; `app/error.tsx`, `app/loading.tsx`.
5. **Gráficos.** `lib/chart-theme.ts` (fonte, cores de eixo/grade/hover, paleta categórica);
   aplicar em Plotly e no cartograma; revisar `lib/constants.ts`.
6. **Limpeza.** Remover classes próprias mortas do `globals.css`, `Skeleton` antigo, Material
   Symbols, variáveis `--bg-*`/`--text-*`/`--accent-*` órfãs, `tailwind.config.ts`.

## Critérios de aceite (cada um com evidência)

1. `next build` e `lint` sem erros.
2. **Dados idênticos:** snapshot JSON de todas as rotas `/api/*` (com parâmetros representativos)
   antes da fase 1 e depois da fase 6; `diff` vazio.
3. **Visual:** screenshots Playwright das 11 rotas (`/` + 10 módulos) em 1440px e 390px,
   antes/depois, reunidos numa página de comparação para revisão.
4. **Contraste:** axe-core em todas as rotas, zero violações WCAG AA.
5. **Sem cores fixas:** `grep` por `#hex`/`rgba(` fora de `app/globals.css` e
   `lib/chart-theme.ts` retorna vazio.
6. Interações preservadas: filtro de segmentos, seletor de variável, autocomplete de bancos
   ("itau uni" → ITAÚ UNIBANCO S.A.), abas, treemap S4 com 182 rótulos distintos.

## Fora do escopo

- Redesenho de layout, textos novos, novos módulos.
- Migrar os outros observatórios para shadcn (fica para depois, usando este como molde).
- Mudanças no pipeline de dados (`scripts/`, `data/`, `prefetch.yml`).

## Riscos

- **Next 14 → 16 em um salto:** APIs async (`params`, `cookies`, `headers`) e cache padrão
  alterado. Mitigação: fase 1 isolada, verificada pelo diff de API.
- **`react-plotly.js` em React 19:** pacote antigo; se quebrar, trocar o wrapper por chamada
  direta a `Plotly.react` num `useEffect` (o `PlotlyChart.tsx` já isola esse ponto).
- **Commits automáticos de dados em `main`:** a branch não toca `data/`; rebase antes do merge.
