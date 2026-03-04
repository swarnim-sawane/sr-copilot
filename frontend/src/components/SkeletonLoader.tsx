export function SRListSkeleton() {
  return (
    <div className="space-y-1 p-3">
      {[...Array(5)].map((_, i) => (
        <div key={i} className="p-3 rounded-lg border border-border animate-pulse">
          <div className="h-3 bg-muted rounded w-24 mb-2" />
          <div className="h-4 bg-muted rounded w-full mb-2" />
          <div className="h-4 bg-muted rounded w-3/4 mb-3" />
          <div className="flex gap-2">
            <div className="h-5 bg-muted rounded w-16" />
            <div className="h-5 bg-muted rounded w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SRDetailSkeleton() {
  return (
    <div className="p-6 space-y-6 animate-pulse">
      <div>
        <div className="h-8 bg-muted rounded w-48 mb-2" />
        <div className="h-5 bg-muted rounded w-full mb-4" />
        <div className="flex gap-2">
          <div className="h-6 bg-muted rounded w-24" />
          <div className="h-6 bg-muted rounded w-32" />
          <div className="h-6 bg-muted rounded w-20" />
        </div>
      </div>

      <div className="h-32 bg-muted rounded" />
      <div className="h-48 bg-muted rounded" />
    </div>
  );
}

export function AnalyticsSkeleton() {
  return (
    <div className="p-8 animate-pulse">
      <div className="h-10 bg-muted rounded w-64 mb-8" />
      
      <div className="grid grid-cols-4 gap-6 mb-8">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-32 bg-muted rounded" />
        ))}
      </div>

      <div className="grid grid-cols-2 gap-6">
        {[...Array(2)].map((_, i) => (
          <div key={i} className="h-80 bg-muted rounded" />
        ))}
      </div>
    </div>
  );
}
