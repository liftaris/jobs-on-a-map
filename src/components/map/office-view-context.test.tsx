import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { OfficeViewStateValue } from './office-view-context'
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

function CameraRequestConsumer() {
  const { mode, cameraRequest } = useOfficeViewState()

  return (
    <output aria-label="Camera state">
      {JSON.stringify({
        mode,
        cameraRequest,
      })}
    </output>
  )
}

function CameraRequestHarness() {
  const { focusOffice, focusStack, zoomToOffice, openStreetView } = useOfficeViewActions()

  const focusAndMutateStack = () => {
    const companyIds = ['acme', 'beta']
    focusStack(companyIds)
    companyIds.splice(0, companyIds.length, 'mutated')
  }

  return (
    <>
      <CameraRequestConsumer />
      <button type="button" onClick={() => focusOffice('acme')}>
        Focus Acme
      </button>
      <button type="button" onClick={focusAndMutateStack}>
        Focus stack
      </button>
      <button type="button" onClick={() => zoomToOffice('acme')}>
        Zoom Acme
      </button>
      <button type="button" onClick={() => openStreetView('acme')}>
        Open Acme Street View
      </button>
    </>
  )
}

function ActionOnlyConsumer({ onRender }: { onRender: () => void }) {
  onRender()
  const { focusOffice } = useOfficeViewActions()

  return (
    <button type="button" onClick={() => focusOffice('acme')}>
      Focus from action consumer
    </button>
  )
}

function expectCameraState(cameraState: OfficeViewStateValue) {
  expect(screen.getByRole('status', { name: 'Camera state' })).toHaveTextContent(
    JSON.stringify(cameraState),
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

  it('creates a new revision for every office request, including repeated targets', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <CameraRequestHarness />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Focus Acme' }))
    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'office', companyId: 'acme', revision: 1 },
    })

    await user.click(screen.getByRole('button', { name: 'Focus Acme' }))
    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'office', companyId: 'acme', revision: 2 },
    })
  })

  it('copies company IDs into stack requests', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <CameraRequestHarness />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Focus stack' }))

    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 },
    })
  })

  it('shares revisions across camera request kinds and returns from Street View to the map', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <CameraRequestHarness />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Open Acme Street View' }))
    expectCameraState({ mode: 'street-view' })

    await user.click(screen.getByRole('button', { name: 'Focus Acme' }))
    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'office', companyId: 'acme', revision: 1 },
    })

    await user.click(screen.getByRole('button', { name: 'Open Acme Street View' }))
    await user.click(screen.getByRole('button', { name: 'Focus stack' }))
    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'stack', companyIds: ['acme', 'beta'], revision: 2 },
    })

    await user.click(screen.getByRole('button', { name: 'Open Acme Street View' }))
    await user.click(screen.getByRole('button', { name: 'Zoom Acme' }))
    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'zoom-3d', companyId: 'acme', revision: 3 },
    })
  })

  it('does not rerender action-only consumers when camera requests change', async () => {
    const user = userEvent.setup()
    const onActionRender = vi.fn()
    render(
      <OfficeViewProvider>
        <ActionOnlyConsumer onRender={onActionRender} />
        <CameraRequestConsumer />
      </OfficeViewProvider>,
    )

    expect(onActionRender).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Focus from action consumer' }))

    expectCameraState({
      mode: 'map',
      cameraRequest: { kind: 'office', companyId: 'acme', revision: 1 },
    })
    expect(onActionRender).toHaveBeenCalledTimes(1)
  })
})
