import type { Metadata } from "next";
import { Inter, Manrope } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

const manrope = Manrope({
  subsets: ["latin"],
  variable: "--font-manrope",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Laboratório de Dados Públicos",
  description:
    "Portal de Dados Abertos do Banco Central do Brasil. Explore e visualize dados financeiros das instituições reguladas.",
  icons: { icon: "/favicon.ico" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR" className={cn(manrope.variable, inter.variable)}>
      <body
        className="bg-background text-foreground font-sans antialiased"
      >
        {children}
      </body>
    </html>
  );
}
