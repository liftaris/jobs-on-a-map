import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { OfficeAddressConfidence } from './office-address-confidence'

describe('OfficeAddressConfidence', () => {
  it.each([
    {
      confidenceLevel: 1 as const,
      colors: ['bg-red-500', 'bg-transparent', 'bg-transparent'],
      active: ['true', 'false', 'false'],
    },
    {
      confidenceLevel: 2 as const,
      colors: ['bg-orange-500', 'bg-yellow-500', 'bg-transparent'],
      active: ['true', 'true', 'false'],
    },
    {
      confidenceLevel: 3 as const,
      colors: ['bg-green-500', 'bg-green-500', 'bg-green-500'],
      active: ['true', 'true', 'true'],
    },
  ])(
    'renders level $confidenceLevel as ascending bars with supplemental color',
    ({ confidenceLevel, colors, active }) => {
      const { container } = render(<OfficeAddressConfidence confidenceLevel={confidenceLevel} />)

      expect(
        screen.getByRole('img', { name: `Office address confidence: ${confidenceLevel} of 3` }),
      ).toBeInTheDocument()
      const bars = Array.from(container.querySelectorAll('[data-confidence-bar]'))
      expect(bars).toHaveLength(3)
      expect(bars.map((bar) => bar.getAttribute('data-active'))).toEqual(active)
      expect(bars[0]).toHaveClass('h-2', colors[0]!)
      expect(bars[1]).toHaveClass('h-3', colors[1]!)
      expect(bars[2]).toHaveClass('h-4', colors[2]!)
      bars.forEach((bar, index) => {
        if (active[index] === 'true') {
          expect(bar).toHaveClass('forced-colors:bg-[CanvasText]')
        } else {
          expect(bar).toHaveClass('ring-1', 'ring-slate-400', 'forced-colors:border')
        }
      })
    },
  )
})
