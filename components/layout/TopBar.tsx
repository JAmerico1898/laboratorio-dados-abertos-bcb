import Link from "next/link";
import Image from "next/image";
import { APP_TITLE } from "@/lib/constants";
import NavLinks, { MobileNav } from "./NavLinks";

export default function TopBar() {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto max-w-container px-4 py-3">
        <div className="flex items-center justify-between">
          <Link href="/" className="flex items-center gap-3 no-underline">
            <Image
              src="/logo/finlab-transparent.png"
              alt="FinLab"
              width={48}
              height={48}
              priority
              className="h-12 w-auto"
            />
            <div>
              <span className="font-heading text-xl font-bold text-foreground">
                {APP_TITLE}
              </span>
              <span className="hidden text-sm text-muted-foreground sm:block">
                Portal de Dados Abertos do BCB
              </span>
            </div>
          </Link>
          <MobileNav />
        </div>
        <div className="mt-2 hidden md:block">
          <NavLinks />
        </div>
      </div>
    </header>
  );
}
