import { memo } from "react";
import { AlertCircleIcon } from "lucide-react";
import Markdown from "./Markdown";
import ChartBlock from "./ChartBlock";
import { Skeleton } from "@/components/ui/skeleton";
import type { ChartSpec } from "@/lib/assistente/types";

export type UiMessage = {
  id: number;
  role: "user" | "assistant";
  text: string;
  charts?: ChartSpec[];
  error?: string;
  pending?: boolean;
};

function MessageView({ message }: { message: UiMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words text-primary-foreground">
          {message.text}
        </p>
      </div>
    );
  }
  return (
    <div className="min-w-0 max-w-full text-sm text-foreground">
      {message.pending && !message.text && !message.charts?.length && (
        <div className="space-y-2 py-1" role="status" aria-label="Consultando os dados">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      )}
      {message.text && <Markdown text={message.text} />}
      {message.charts?.map((c, i) => <ChartBlock key={i} spec={c} />)}
      {message.error && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          <span>{message.error}</span>
        </p>
      )}
    </div>
  );
}

// patch() in Chat keeps the identity of untouched messages, so only the streaming one re-renders.
export default memo(MessageView);
