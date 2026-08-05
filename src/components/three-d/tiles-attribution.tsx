import { cn } from '@/lib/utils'

export function TilesAttribution({
  attribution,
  className,
}: {
  attribution: string
  className?: string
}) {
  return (
    <p
      data-testid="3d-tiles-attribution"
      className={cn(
        'm-0 min-w-0 bg-ink px-2 py-1 font-mono text-[8px] leading-3 text-card',
        className,
      )}
    >
      {attribution}
    </p>
  )
}
