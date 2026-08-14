import type { AnchorConfidenceLevel } from '@/data/types'
import { cn } from '@/lib/utils'

export type OfficeAddressConfidenceProps = {
  confidenceLevel: AnchorConfidenceLevel
  className?: string
}

const BARS = [
  { level: 1, heightClassName: 'h-2' },
  { level: 2, heightClassName: 'h-3' },
  { level: 3, heightClassName: 'h-4' },
] as const

function confidenceBarColor(confidenceLevel: AnchorConfidenceLevel, barLevel: 1 | 2 | 3): string {
  if (confidenceLevel === 3) return 'bg-green-500 forced-colors:bg-[CanvasText]'
  if (confidenceLevel === 2) {
    if (barLevel === 1) return 'bg-orange-500 forced-colors:bg-[CanvasText]'
    if (barLevel === 2) return 'bg-yellow-500 forced-colors:bg-[CanvasText]'
  }
  if (confidenceLevel === 1 && barLevel === 1) return 'bg-red-500 forced-colors:bg-[CanvasText]'
  return 'bg-transparent ring-1 ring-inset ring-slate-400 forced-colors:border forced-colors:border-[CanvasText] forced-colors:ring-0'
}

export function OfficeAddressConfidence({
  confidenceLevel,
  className,
}: OfficeAddressConfidenceProps) {
  return (
    <span
      role="img"
      aria-label={`Office address confidence: ${confidenceLevel} of 3`}
      className={cn('inline-grid grid-cols-3 items-end gap-0.5', className)}
    >
      {BARS.map((bar) => (
        <span
          key={bar.level}
          data-confidence-bar={bar.level}
          data-active={confidenceLevel >= bar.level ? 'true' : 'false'}
          className={cn(
            'block w-1 rounded-full',
            bar.heightClassName,
            confidenceBarColor(confidenceLevel, bar.level),
          )}
        />
      ))}
    </span>
  )
}
