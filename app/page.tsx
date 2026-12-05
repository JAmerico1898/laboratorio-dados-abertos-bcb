import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  Building2,
  ChartColumn,
  ChartSpline,
  Globe,
  Map,
  MessageSquare,
  Percent,
  User,
  Wallet,
} from "lucide-react";
import TopBar from "@/components/layout/TopBar";
import Footer from "@/components/layout/Footer";
import { Card } from "@/components/ui/card";
import { APP_TITLE, APP_SUBTITLE } from "@/lib/constants";

interface HubCard {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
}

const ROWS: HubCard[][] = [
  [
    {
      href: "/modulos/ativos-passivos",
      icon: Wallet,
      title: "Ativos e Passivos",
      description:
        "Visualização em Treemap da composição patrimonial das instituições financeiras brasileiras.",
    },
    {
      href: "/modulos/resultado",
      icon: ChartColumn,
      title: "Resultado",
      description:
        "Análise detalhada de performance e lucratividade do setor bancário nacional.",
    },
    {
      href: "/modulos/credito-pf",
      icon: User,
      title: "Crédito PF",
      description: "Operações de crédito voltadas para pessoa física",
    },
  ],
  [
    {
      href: "/modulos/credito-pj",
      icon: Building2,
      title: "Crédito PJ",
      description:
        "Fluxo de capitais e crédito para o setor corporativo e industrial.",
    },
    {
      href: "/modulos/taxas-juros",
      icon: Percent,
      title: "Taxas de Juros",
      description:
        "Série histórica e comparativos de taxas praticadas por modalidades.",
    },
    {
      href: "/modulos/indices",
      icon: ChartSpline,
      title: "Índices",
      description:
        "Principais índices financeiros e de perfomance das entidades reguladas",
    },
  ],
  [
    {
      href: "/modulos/credito-regiao",
      icon: Map,
      title: "Crédito Regional",
      description:
        "Distribuição geográfica da oferta de crédito no território nacional.",
    },
    {
      href: "/modulos/cartograma",
      icon: Globe,
      title: "Crédito Total",
      description: "Cartograma com o total de crédito por região do Brasil",
    },
    {
      href: "/modulos/assistente",
      icon: MessageSquare,
      title: "Fale com Delfos",
      description:
        "Pergunte em português e receba respostas com gráfico e a consulta aos dados.",
    },
  ],
];

function HubLink({ card, wide }: { card: HubCard; wide: boolean }) {
  const Icon = card.icon;
  const icon = (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-accent text-primary transition-transform group-hover:scale-110">
      <Icon className="size-6" />
    </div>
  );
  return (
    <Link href={card.href} className="group block rounded-xl no-underline">
      <Card className="h-full gap-0 p-8 shadow-sm transition-all group-hover:shadow-md group-hover:ring-primary/30">
        {wide ? (
          <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
            {icon}
            <div>
              <h3 className="mb-2 text-xl font-bold text-foreground">
                {card.title}
              </h3>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {card.description}
              </p>
            </div>
          </div>
        ) : (
          <>
            <div className="mb-6">{icon}</div>
            <h3 className="mb-3 text-xl font-bold text-foreground">
              {card.title}
            </h3>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {card.description}
            </p>
          </>
        )}
      </Card>
    </Link>
  );
}

export default function Home() {
  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-7xl px-6 pb-24 pt-24">
        {/* Hero Section */}
        <section className="mx-auto mb-20 max-w-4xl text-center">
          <h1 className="mb-8 font-heading text-5xl font-extrabold leading-[1.1] tracking-tight text-foreground md:text-7xl md:leading-none">
            {APP_TITLE}
          </h1>
          <p className="mx-auto mb-12 max-w-3xl text-lg font-light leading-relaxed text-muted-foreground md:text-xl md:leading-7">
            {APP_SUBTITLE}
          </p>

          {/* Hero Visual */}
          <div className="group relative mb-24 aspect-21/9 w-full overflow-hidden rounded-2xl border bg-card shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt="Visualização de Dados em Rede Neural"
              className="h-full w-full scale-105 object-cover transition-transform duration-1000 group-hover:scale-100"
              src="https://lh3.googleusercontent.com/aida-public/AB6AXuCusXiFho4042nBiYm-ebflBcMD3ULZ0J-D4rUPC7ZCTFLRQoYjxBuXm_sKIwN6rODmjRDKpyyUKPmFWNxYt_S9hLVwU96s36w-8dOfVF3PvB5JMByF3gTVseqWl4y6HtNGwnVeb4fc8s6B78sVp66cIkH0jYM2t8r8_ElTmwG8x1t-NKOpv1x8rGCyGnXyBej0plwdbLo0zCatWJHqoU1G5alVGdBgHIJtY917eY4PSp5eIh_llhsLihpMLB0pE11rGXbwMTDvkXP4"
            />
          </div>
        </section>

        {/* Data Grid */}
        <div className="space-y-6">
          {ROWS.map((row, i) => (
            <div
              key={i}
              className={`grid grid-cols-1 gap-6 ${row.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"}`}
            >
              {row.map((card) => (
                <HubLink key={card.href} card={card} wide={row.length === 2} />
              ))}
            </div>
          ))}
        </div>
      </main>
      <Footer />
    </>
  );
}
