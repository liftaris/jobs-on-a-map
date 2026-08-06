export function AppHeader() {
  return (
    <header className="flex h-16 items-center border-b border-border bg-background/95 px-4 backdrop-blur-xl lg:h-[72px] lg:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 font-mono text-sm font-bold tracking-[-0.08em] text-primary">
          JM
        </div>
        <h1 className="truncate text-base font-semibold tracking-[-0.025em] text-foreground lg:text-lg">
          Job on a Map
        </h1>
      </div>
    </header>
  )
}
