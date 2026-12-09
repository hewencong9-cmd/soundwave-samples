export default function SoundsLoading() {
  return (
    <div className="mx-auto max-w-[1500px] px-4 py-5 md:px-6 lg:px-7" aria-busy="true" aria-label="正在加载采样库">
      <div className="animate-pulse">
        <div className="h-3 w-16 rounded bg-subtle" />
        <div className="mt-3 h-8 w-48 rounded bg-subtle" />
        <div className="mt-3 h-3 w-72 max-w-full rounded bg-subtle" />

        <div className="mt-5 h-10 rounded-[6px] border border-line-strong bg-subtle-soft" />
        <div className="mt-3 flex gap-2">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="h-7 w-16 rounded-[6px] bg-subtle" />
          ))}
        </div>
        <div className="mt-3 flex gap-3 border-b border-line-strong pb-2">
          {Array.from({ length: 4 }).map((_, index) => (
            <div key={index} className="h-4 w-20 rounded bg-subtle" />
          ))}
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, index) => (
            <div key={index} className="overflow-hidden rounded-[10px] border border-line bg-card">
              <div className="aspect-square w-full bg-subtle-soft" />
              <div className="space-y-2 p-2.5">
                <div className="h-3 w-2/3 rounded bg-subtle" />
                <div className="h-2.5 w-1/2 rounded bg-subtle" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
