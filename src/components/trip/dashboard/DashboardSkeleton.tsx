"use client";

export function DashboardSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Загрузка обзора">
      <div className="h-56 rounded-3xl shimmer" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(20rem,1fr)] lg:gap-5">
        <div className="space-y-4">
          <div className="h-52 rounded-2xl shimmer" />
          <div className="h-36 rounded-2xl shimmer" />
        </div>
        <div className="h-60 rounded-2xl shimmer" />
      </div>
    </div>
  );
}
