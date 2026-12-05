"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MenuIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  NavigationMenu,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
} from "@/components/ui/navigation-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

const NAV_ITEMS = [
  { href: "/", label: "Home" },
  { href: "/modulos/ativos-passivos", label: "Ativos e Passivos" },
  { href: "/modulos/resultado", label: "Resultado" },
  { href: "/modulos/credito-pf", label: "Crédito PF" },
  { href: "/modulos/credito-pj", label: "Crédito PJ" },
  { href: "/modulos/taxas-juros", label: "Taxas de Juros" },
  { href: "/modulos/indices", label: "Índices Financeiros" },
  { href: "/modulos/credito-regiao", label: "Crédito por Região" },
  { href: "/modulos/cartograma", label: "Crédito Total por Região" },
  { href: "/modulos/assistente", label: "Fale com Delfos" },
];

const LINK_CLASS =
  "rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground no-underline transition-colors hover:bg-accent hover:text-primary";

function useItems() {
  const pathname = usePathname();
  return NAV_ITEMS.filter((item) => item.href !== pathname);
}

/** Desktop: horizontal row of module links (the current page is left out). */
export default function NavLinks() {
  const items = useItems();
  return (
    <NavigationMenu className="max-w-none justify-start">
      <NavigationMenuList className="flex-wrap justify-start gap-1">
        {items.map((item) => (
          <NavigationMenuItem key={item.href}>
            <NavigationMenuLink
              render={<Link href={item.href} />}
              className={LINK_CLASS}
            >
              {item.label}
            </NavigationMenuLink>
          </NavigationMenuItem>
        ))}
      </NavigationMenuList>
    </NavigationMenu>
  );
}

/** Mobile: the same links in a side sheet. */
export function MobileNav() {
  const items = useItems();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="icon-lg"
            aria-label="Abrir menu"
            className="md:hidden"
          />
        }
      >
        <MenuIcon />
      </SheetTrigger>
      <SheetContent side="right">
        <SheetHeader>
          <SheetTitle className="sr-only">Menu</SheetTitle>
        </SheetHeader>
        <nav className="flex flex-col gap-1 px-4">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className={LINK_CLASS}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
