export default function DepartmentReceiptsLoading() {
  return (
    <div className="min-w-0 space-y-6 px-5 py-6 md:px-8 md:py-7" aria-busy="true">
      <div className="h-14 animate-pulse border border-border bg-bone" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="h-20 animate-pulse border border-border bg-bone" />
        <div className="h-20 animate-pulse border border-border bg-bone" />
        <div className="h-20 animate-pulse border border-border bg-bone" />
        <div className="h-20 animate-pulse border border-border bg-bone" />
      </div>
      <div className="h-64 animate-pulse border border-border bg-bone" />
    </div>
  );
}
