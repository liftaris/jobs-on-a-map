import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { OfficeViewProvider, useOfficeView } from './office-view-context'

function OfficeViewHarness() {
  const { mode, streetViewCompanyId, openStreetView, showMap } = useOfficeView()

  return (
    <>
      <output>{`${mode}:${streetViewCompanyId ?? 'none'}`}</output>
      <button type="button" onClick={() => openStreetView('acme')}>
        Open Acme
      </button>
      <button type="button" onClick={() => openStreetView('beta')}>
        Open Beta
      </button>
      <button type="button" onClick={showMap}>
        Show map
      </button>
    </>
  )
}

describe('OfficeViewProvider', () => {
  it('switches deterministically between the map and a selected office Street View', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <OfficeViewHarness />
      </OfficeViewProvider>,
    )

    expect(screen.getByRole('status')).toHaveTextContent('map:none')

    await user.click(screen.getByRole('button', { name: 'Open Acme' }))
    expect(screen.getByRole('status')).toHaveTextContent('street-view:acme')

    await user.click(screen.getByRole('button', { name: 'Open Beta' }))
    expect(screen.getByRole('status')).toHaveTextContent('street-view:beta')

    await user.click(screen.getByRole('button', { name: 'Show map' }))
    expect(screen.getByRole('status')).toHaveTextContent('map:none')
  })
})
