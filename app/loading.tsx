import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div className="mx-auto max-w-container px-4 py-12">
      <div className="text-center">
        <Skeleton className="rounded-xl mx-auto mb-3 h-12 w-96" />
        <Skeleton className="rounded-xl mx-auto h-5 w-80" />
      </div>
      <div className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="rounded-xl h-44" />
        ))}
      </div>
    </div>
  );
}
