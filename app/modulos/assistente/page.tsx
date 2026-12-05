import type { Metadata } from "next";
import ModuleHeader from "@/components/layout/ModuleHeader";
import Chat from "@/components/assistente/Chat";
import { assistantConfig } from "@/assistente.config";

export const metadata: Metadata = { title: "Fale com Delfos" };

// Adapter: the chat core only receives plain props, never the config module.
export default function AssistentePage() {
  return (
    <>
      <ModuleHeader
        icon="💬"
        title="Delfos — assistente de dados"
        subtitle="Pergunte em português sobre balanços, crédito e taxas de juros"
      />
      <Chat
        name={assistantConfig.name}
        examples={assistantConfig.examples}
        footerNotice={assistantConfig.footerNotice}
      />
    </>
  );
}
