import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ModuleHeaderProps {
  icon: string;
  title: string;
  subtitle?: string;
}

export default function ModuleHeader({
  icon,
  title,
  subtitle,
}: ModuleHeaderProps) {
  return (
    <div className="mb-6">
      <Button
        variant="outline"
        nativeButton={false}
        render={<Link href="/" />}
        className="mb-4 text-muted-foreground no-underline hover:text-primary"
      >
        <ArrowLeftIcon />
        Hub
      </Button>
      <div className="flex items-center gap-3.5">
        <span className="rounded-xl bg-accent p-2.5 text-3xl">{icon}</span>
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
            {title}
          </h1>
          {subtitle && (
            <p className="text-sm text-muted-foreground">{subtitle}</p>
          )}
        </div>
      </div>
    </div>
  );
}
