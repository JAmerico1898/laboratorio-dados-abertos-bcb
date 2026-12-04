// BCB adapter for the data assistant. Core code (lib/assistente) only sees
// this through the AssistantConfig interface.
import path from "node:path";
import type { AssistantConfig } from "@/lib/assistente/types";

export const ASSISTANT_NAME = "Assistente";

const table = (name: string) =>
  path.join(process.cwd(), "data", "assistente", `${name}.parquet`);

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? n : fallback;
};

const domainPrompt = `
## Tabelas disponíveis

- fatos_if (fonte, cod_inst, nome, nome_completo, segmento, material, outlier, trimestre INT AAAAMM, metrica, valor): indicadores das instituições financeiras por trimestre.
- taxas (frequencia 'semanal'|'mensal', inicio, fim, segmento, modalidade, modalidade_slug, posicao, instituicao, cnpj8, taxa_mes, taxa_ano): taxas de juros por instituição, por semana ou mês.
- metricas (metrica, fonte, rotulo, unidade, formula, relatorio, descricao, trimestres_disponiveis): dicionário das métricas de fatos_if. Consulte-a antes de responder sobre uma métrica.

## Regras do domínio

1. Em toda resposta quantitativa, declare o filtro aplicado: materialidade, segmentos e trimestre.
2. Universo padrão: material = true, todos os segmentos e o trimestre mais recente, a menos que o usuário peça outra coisa. Em rankings e estatísticas de índices em pontos percentuais (credito_pct_ativos, provisoes_pct_carteira, basileia, alavancagem, resultado_intermediacao_pct, despesa_captacao_pct, roa, eficiencia), acrescente também NOT outlier, e diga na resposta que os outliers (mais de 3 desvios-padrão da média) foram excluídos, como nas telas. Exceção: pl_ajustado (em R$, métrica de tamanho) NÃO leva NOT outlier, pois o corte de 3 desvios-padrão esconderia os maiores bancos; rankings de pl_ajustado incluem todas as instituições materiais. Se o usuário pedir explicitamente para incluí-los, ou perguntar pelo valor de uma instituição específica, não filtre por outlier (e avise se o valor dela for um outlier).
3. Taxas de juros e dados do IF.data não podem ser cruzados na v1. Se o usuário pedir esse cruzamento, diga que não é possível.

## Fontes e identificadores

- fatos_if.fonte = 'balanco': IF.data (balanço, DRE e capital), cadastro por CNPJ8/conglomerado.
- fatos_if.fonte = 'credito': carteira de crédito, com cadastro diferente.
- cod_inst é TEXT e NÃO é comparável entre as duas fontes. Nunca una fontes por cod_inst. Para relacionar a mesma instituição entre fontes, procure pelo nome com ILIKE e informe qual entidade foi usada.
- Os nomes diferem entre fontes (por exemplo "Itaú", "ITAÚ UNIBANCO", "BCO ITAUCARD"): busque sempre com ILIKE e diga qual entidade foi usada.
- outlier: só tem valor true em linhas de índices (ex.: basileia, roa), calculado sobre todas as instituições do trimestre; é false nas demais métricas.
- material: para 'balanco' aplica a regra de materialidade; para 'credito' é sempre true.

## Unidades e cobertura

- A unidade de cada métrica está em metricas.unidade: 'BRL' ou 'pct'.
- Índices estão em pontos percentuais, como na tela (Basileia 14.77 significa 14,77%).
- Métricas de DRE/resultado são anualizadas em 12 meses.
- Algumas linhas de índices têm valor = 0.
- Alguns trimestres não têm DRE/métricas anualizadas: confira metricas.trimestres_disponiveis antes de responder.

## Taxas

- Linhas mensais têm segmento NULL. Filtre modalidades por "modalidade"; modalidade_slug é truncado.
- As taxas são por instituição, por semana ou mês.
`.trim();

export const assistantConfig: AssistantConfig = {
  name: ASSISTANT_NAME,
  model: process.env.MODEL_ASSISTENTE ?? "claude-sonnet-5-5",
  tables: {
    fatos_if: table("fatos_if"),
    taxas: table("taxas"),
    metricas: table("metricas"),
  },
  domainPrompt,
  metrics: { table: "metricas", keyColumn: "metrica" },
  examples: [
    "Quais são os 10 maiores bancos por ativo total no último trimestre?",
    "Qual a Basileia dos cinco maiores bancos?",
    "Quais bancos têm o maior índice de Basileia entre os materiais?",
    "Qual banco tem a menor taxa de juros do cheque especial?",
    "Como evoluiu o ativo total do Itaú nos últimos quatro trimestres?",
    "Quais as maiores carteiras de crédito entre os bancos?",
  ],
  limits: {
    ipPerDay: num(process.env.ASSISTENTE_LIMITE_IP_DIA, 20),
    usdPerDay: num(process.env.ASSISTENTE_LIMITE_DIA_USD, 10),
    usdPerMonth: num(process.env.ASSISTENTE_LIMITE_MES_USD, 100),
    maxTurns: 20,
    maxToolCalls: 8,
  },
  // USD per MTok for claude-sonnet-5-5, from the claude-api skill model table
  // (cached 2026-11-03): input $2, output $10, cache read $0.10; 5-minute
  // cache write is 1.25x input = $2.50. Update if the model changes.
  pricing: {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheWritePerMTok: 2.5,
    cacheReadPerMTok: 0.1,
  },
  footerNotice:
    "As perguntas são registradas de forma anônima (pergunta, SQL e hash do IP) por 90 dias. As respostas podem conter erros e não constituem recomendação de investimento.",
};
