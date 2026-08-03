export function MapLegend() {
  return (
    <aside
      aria-label="Map legend"
      className="pointer-events-none absolute top-3 left-3 z-20 max-w-40 rounded-lg border border-border/80 bg-card/95 px-2.5 py-1.5 text-left text-card-foreground shadow-lg backdrop-blur-sm sm:max-w-56 sm:px-3 sm:py-2"
    >
      <p className="font-mono text-[9px] font-semibold tracking-[0.12em] uppercase text-paper-subtle">
        Marker key
      </p>
      <p className="mt-0.5 text-[10px] leading-3 sm:text-[11px] sm:leading-4">
        <span className="sm:hidden">Logo + jobs. Dense offices fan out.</span>
        <span className="hidden sm:inline">
          Company logo + matching jobs. Dense or shared offices fan into constellations.
        </span>
      </p>
    </aside>
  )
}
