import type { PropsWithChildren } from 'react'

export function AppHeader({ children }: PropsWithChildren) {
  return (
    <header className="flex h-16 items-center border-b border-border bg-background/95 px-3 backdrop-blur-xl sm:px-4 lg:h-[72px] lg:px-6">
      <nav aria-label="Primary" className="flex w-full min-w-0 items-center gap-3 lg:gap-5">
        <div className="flex shrink-0 items-center gap-2.5 lg:gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-primary/40 bg-primary/10 font-mono text-xs font-bold tracking-[-0.08em] text-primary lg:size-10 lg:text-sm">
            JM
          </div>
          <h1 className="text-sm font-semibold tracking-[-0.025em] text-foreground sm:text-base lg:text-lg">
            Job on a Map
          </h1>
        </div>
        {children ? (
          <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
        ) : null}
      </nav>
    </header>
  )
}
