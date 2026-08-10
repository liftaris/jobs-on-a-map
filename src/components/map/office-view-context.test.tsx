import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import {
  OfficeViewProvider,
  useOfficeViewActions,
  useOfficeViewState,
} from './office-view-context'

function OfficeViewHarness() {
  const { mode, streetViewCompanyId } = useOfficeViewState()
  const { openStreetView, showMap } = useOfficeViewActions()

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

function ActionOnlyConsumer({ onRender }: { onRender: () => void }) {
  onRender()
  const { openStreetView } = useOfficeViewActions()

  return (
    <button type="button" onClick={() => openStreetView('acme')}>
      Open from action consumer
    </button>
  )
}

function StateOnlyConsumer() {
  const { mode, streetViewCompanyId } = useOfficeViewState()
  return <output>{`${mode}:${streetViewCompanyId ?? 'none'}`}</output>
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

  it('does not rerender action-only consumers when map-view state changes', async () => {
    const user = userEvent.setup()
    const onActionRender = vi.fn()
    render(
      <OfficeViewProvider>
        <ActionOnlyConsumer onRender={onActionRender} />
        <StateOnlyConsumer />
      </OfficeViewProvider>,
    )

    expect(onActionRender).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Open from action consumer' }))

    expect(screen.getByRole('status')).toHaveTextContent('street-view:acme')
    expect(onActionRender).toHaveBeenCalledTimes(1)
  })
})
