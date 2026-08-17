import type { Locator } from '@playwright/test'
import { expect, test } from './fixtures'

function renderedFlexDirection(locator: Locator): Promise<string> {
  return locator.evaluate((element) => getComputedStyle(element).flexDirection)
}

function renderedGridColumnCount(locator: Locator): Promise<number> {
  return locator.evaluate(
    (element) => getComputedStyle(element).gridTemplateColumns.split(' ').length,
  )
}

test.describe('job map workflow', () => {
  test('dense default map keeps every company marker visible without anonymous clusters', async ({ page }, testInfo) => {
    await page.goto('/')
    if (testInfo.project.name === 'mobile-chromium') {
      await page.getByRole('radio', { name: 'Show office map' }).click()
    }
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const exactPoints = page.locator('[data-company-location-point]')
    const markers = page.locator('[data-map-node-id]')
    await expect.poll(() => exactPoints.count()).toBeGreaterThan(1)
    await expect.poll(() => page.locator('[data-stack-marker-id]').count()).toBeGreaterThan(0)

    const representedIds = await page.evaluate(() =>
      [
        ...Array.from(document.querySelectorAll<HTMLElement>('[data-company-marker-id]')).map(
          (element) => element.dataset.companyMarkerId,
        ),
        ...Array.from(document.querySelectorAll<HTMLElement>('[data-stack-member-id]')).map(
          (element) => element.dataset.stackMemberId,
        ),
      ]
        .filter((id): id is string => Boolean(id))
        .toSorted(),
    )
    const exactIds = await exactPoints.evaluateAll((elements) =>
      elements
        .map((element) => {
          if (!(element instanceof HTMLElement)) {
            throw new Error('Company location point is not an HTML element')
          }
          return element.dataset.companyLocationPoint
        })
        .filter((id): id is string => Boolean(id))
        .toSorted(),
    )
    expect(representedIds).toEqual(['algolia', 'klaviyo', 'squarespace'])
    expect(exactIds).toEqual(['algolia', 'klaviyo', 'squarespace'])

    const firstStack = page.locator('[data-stack-marker-id]').first()
    const stackId = await firstStack.getAttribute('data-stack-marker-id')
    const stackMembers = await firstStack.locator('[data-stack-member-id]').evaluateAll((elements) =>
      elements.map((element) => {
        if (!(element instanceof HTMLElement)) {
          throw new Error('Stack member is not an HTML element')
        }
        const companyId = element.dataset.stackMemberId
        if (companyId === undefined) throw new Error('Stack member is missing its company ID')
        return companyId
      }),
    )
    await firstStack.click()
    for (const companyId of stackMembers) {
      await expect(page.locator(`[data-company-marker-id="${companyId}"]`)).toBeVisible()
    }
    const expandedMember = page.locator(`[data-company-marker-id="${stackMembers[0]}"]`)
    await expandedMember.focus()
    await expandedMember.press('Escape')
    await expect(page.locator(`[data-stack-marker-id="${stackId}"]`)).toBeFocused()

    const overlaps = await markers.evaluateAll((elements) => {
      const boxes = elements.map((element) => {
        if (!(element instanceof HTMLElement)) {
          throw new Error('Map node is not an HTML element')
        }
        const rect = element.getBoundingClientRect()
        return {
          id: element.dataset.mapNodeId,
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        }
      })
      const collisions: string[] = []
      for (let left = 0; left < boxes.length; left += 1) {
        for (let right = left + 1; right < boxes.length; right += 1) {
          const a = boxes[left]!
          const b = boxes[right]!
          const separated =
            a.right + 3 <= b.left ||
            b.right + 3 <= a.left ||
            a.bottom + 3 <= b.top ||
            b.bottom + 3 <= a.top
          if (!separated) collisions.push(`${a.id}/${b.id}`)
        }
      }
      return collisions
    })
    expect(overlaps).toEqual([])

    await page.screenshot({
      path:
        testInfo.project.name === 'mobile-chromium'
          ? 'artifacts/joam-mobile-map.png'
          : 'artifacts/joam-all-companies.png',
      fullPage: true,
    })
  })

  test('unanchored company rail reserves map space and keeps activation camera-free', async ({ page }, testInfo) => {
    await page.goto('/')
    const axiomHeader = page.locator('[data-company-header="axiom-systems"] > button')
    await expect(axiomHeader).toBeVisible()
    await axiomHeader.click()
    await expect(axiomHeader).toHaveAttribute('aria-expanded', 'false')

    if (testInfo.project.name === 'mobile-chromium') {
      await page.getByRole('radio', { name: 'Show office map' }).click()
    }
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const rail = page.getByRole('region', { name: 'Companies without mapped offices' })
    const axiom = rail.getByRole('button', {
      name: 'Axiom Systems, 2 matching jobs',
    })
    const boreal = rail.getByRole('button', {
      name: 'Boreal Studio, 1 matching job',
    })
    await expect(rail.getByRole('button')).toHaveCount(11)
    await expect(axiom).toBeVisible()

    const workspace = rail.locator('..')
    const canvas = workspace.locator('section[aria-label="Job locations map"]')
    const zoomIn = page.getByRole('button', { name: 'Zoom in' })
    const [workspaceRect, canvasRect, railRect, zoomRect] = await Promise.all([
      workspace.boundingBox(),
      canvas.boundingBox(),
      rail.boundingBox(),
      zoomIn.boundingBox(),
    ])
    if (!workspaceRect || !canvasRect || !railRect || !zoomRect) {
      throw new Error('Missing visible map workspace geometry')
    }
    const reservedGeometry = {
      canvasRight: canvasRect.x + canvasRect.width,
      railLeft: railRect.x,
      railRight: railRect.x + railRect.width,
      workspaceRight: workspaceRect.x + workspaceRect.width,
      railWidth: railRect.width,
      zoomRight: zoomRect.x + zoomRect.width,
    }
    expect(reservedGeometry.railLeft - reservedGeometry.canvasRight).toBeGreaterThanOrEqual(88)
    expect(Math.abs(reservedGeometry.railRight - reservedGeometry.workspaceRight)).toBeLessThan(1)
    expect(reservedGeometry.railWidth).toBeGreaterThanOrEqual(44)
    expect(reservedGeometry.zoomRight).toBeLessThanOrEqual(reservedGeometry.canvasRight)

    await axiom.focus()
    await axiom.press('ArrowDown')
    await expect(boreal).toBeFocused()
    await boreal.press('ArrowUp')
    await expect(axiom).toBeFocused()
    await axiom.press('Enter')

    const selectedAxiom = page.locator(
      '[data-unanchored-company-rail-button="axiom-systems"]',
    )
    await expect(selectedAxiom).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('[data-unanchored-company-name]')).toHaveCount(1)
    await expect(page.locator('[data-unanchored-company-name="axiom-systems"]')).toContainText(
      'Axiom Systems',
    )
    await expect(page.getByTestId('test-map')).toHaveAttribute('data-camera-company-ids', '')
    await expect(page.getByTestId('test-map')).toHaveAttribute('data-camera-zoom', '0')
    await expect(page).toHaveURL(/company=axiom-systems/)

    await page.screenshot({
      path:
        testInfo.project.name === 'mobile-chromium'
          ? 'artifacts/joam-unanchored-mobile.png'
          : 'artifacts/joam-unanchored-desktop.png',
      fullPage: true,
    })

    if (testInfo.project.name === 'mobile-chromium') {
      await page.getByRole('button', { name: 'View 2 jobs' }).click()
      await expect(page.getByRole('radio', { name: 'Show job list' })).toBeFocused()
    }
    await expect(axiomHeader).toHaveAttribute('aria-expanded', 'true')
  })

  test('unanchored rail selection exits Street View without revising the camera request', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop detail controls own Street View')
    await page.goto('/')
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    await page.getByRole('button', { name: 'Account Executive, Large Enterprise' }).click()
    const mapBeforeStreetView = page.getByTestId('test-map')
    await expect(mapBeforeStreetView).toHaveAttribute('data-camera-request-revision', '1')
    await expect(mapBeforeStreetView).toHaveAttribute('data-camera-company-ids', 'klaviyo')

    await page.getByRole('button', { name: 'Street View' }).click()
    await expect(page.getByTestId('test-street-view')).toHaveAttribute(
      'aria-label',
      'Street View preview for Klaviyo',
    )

    const unanchoredButton = page
      .getByRole('region', { name: 'Companies without mapped offices' })
      .getByRole('button', {
        name: 'Axiom Systems, 2 matching jobs',
      })
    await unanchoredButton.click()

    const resumedMap = page.getByTestId('test-map')
    await expect(page.getByTestId('test-street-view')).toHaveCount(0)
    await expect(resumedMap).toBeVisible()
    await expect(resumedMap).toHaveAttribute('data-camera-request-revision', '1')
    await expect(resumedMap).toHaveAttribute('data-camera-company-ids', 'klaviyo')
    await expect(page).toHaveURL(/company=axiom-systems/)
    await expect(page.getByRole('complementary', { name: 'Job results' })).toBeVisible()
  })

  test('dense scrolled rail keeps selected labels outside all map geometry', async ({ page }, testInfo) => {
    await page.setViewportSize({
      width: testInfo.project.name === 'mobile-chromium' ? 320 : 1440,
      height: 568,
    })
    await page.goto('/')
    if (testInfo.project.name === 'mobile-chromium') {
      await page.getByRole('radio', { name: 'Show office map' }).click()
    }
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const rail = page.getByRole('region', { name: 'Companies without mapped offices' })
    const buttons = rail.getByRole('button')
    await expect(buttons).toHaveCount(11)
    const railElement = page.locator('[data-unanchored-company-rail]')
    const buttonIds = await buttons.evaluateAll((elements) =>
      elements.map((element) =>
        element instanceof HTMLElement
          ? element.dataset.unanchoredCompanyRailButton
          : undefined,
      ),
    )
    await expect
      .poll(() =>
        railElement.evaluate((element) => {
          const scrollRoot = element.firstElementChild
          return scrollRoot instanceof HTMLElement && scrollRoot.scrollHeight > scrollRoot.clientHeight
        }),
      )
      .toBe(true)

    for (const index of [4, 9]) {
      const selectedId = buttonIds[index]
      if (!selectedId) throw new Error(`Missing rail button ID ${index}`)
      await page.evaluate((companyId) => {
        document.querySelector<HTMLButtonElement>(
          `[data-unanchored-company-rail-button="${companyId}"]`,
        )?.click()
      }, selectedId)
      await railElement.evaluate((element, buttonIndex) => {
        const scrollRoot = element.firstElementChild
        if (!(scrollRoot instanceof HTMLElement)) throw new Error('Missing rail scroll root')
        const target = scrollRoot.querySelectorAll<HTMLElement>(
          '[data-unanchored-company-rail-button]',
        )[buttonIndex]
        if (!target) throw new Error(`Missing rail button ${buttonIndex}`)
        const desiredTop = buttonIndex === 4
          ? target.offsetTop
          : target.offsetTop - scrollRoot.clientHeight + target.offsetHeight
        scrollRoot.scrollTop = desiredTop
        scrollRoot.dispatchEvent(new Event('scroll'))
      }, index)

      const label = page.locator(`[data-unanchored-company-name="${selectedId}"]`)
      await expect(label).toBeVisible()
      const geometry = await railElement.evaluate((rail) => {
        const rectOf = (element: Element) => {
          const rect = element.getBoundingClientRect()
          return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
        }
        const overlaps = (
          left: ReturnType<typeof rectOf>,
          right: ReturnType<typeof rectOf>,
        ) => !(
          left.right <= right.left + 0.5 ||
          right.right <= left.left + 0.5 ||
          left.bottom <= right.top + 0.5 ||
          right.bottom <= left.top + 0.5
        )
        const workspace = rail.parentElement
        if (workspace === null) throw new Error('Missing map workspace')
        const canvas = workspace.querySelector<HTMLElement>('section[aria-label="Job locations map"]')
        const label = workspace.querySelector<HTMLElement>('[data-unanchored-company-name]')
        const selectedButton = workspace.querySelector<HTMLElement>(
          '[data-unanchored-company-rail-button][aria-pressed="true"]',
        )
        if (canvas === null || label === null || selectedButton === null) {
          throw new Error('Missing selected rail geometry element')
        }
        const canvasRect = rectOf(canvas)
        const labelRect = rectOf(label)
        const workspaceRect = rectOf(workspace)
        const railRect = rectOf(rail)
        const buttonRect = rectOf(selectedButton)
        const protectedElements = Array.from(
          canvas.querySelectorAll<HTMLElement>(
            '[aria-label="Zoom in"], [aria-label="Zoom out"], [data-map-node-id], [data-company-location-point], [aria-label="Place data attributions"], .gm-style-cc',
          ),
        )
        return {
          bodyWidth: document.body.scrollWidth,
          rootWidth: document.documentElement.scrollWidth,
          canvasWidth: canvasRect.right - canvasRect.left,
          canvasRight: canvasRect.right,
          labelLeft: labelRect.left,
          labelWidth: labelRect.right - labelRect.left,
          railRight: railRect.right,
          workspaceRight: workspaceRect.right,
          buttonRight: buttonRect.right,
          viewportWidth: window.innerWidth,
          protectedOverlaps: protectedElements
            .filter((element) => overlaps(labelRect, rectOf(element)))
            .map((element) =>
              element.getAttribute('aria-label')
              ?? element.getAttribute('data-map-node-id')
              ?? element.getAttribute('data-company-location-point')
              ?? element.className,
            ),
        }
      })

      expect(geometry.labelLeft).toBeGreaterThanOrEqual(geometry.canvasRight - 0.5)
      expect(geometry.protectedOverlaps).toEqual([])
      expect(Math.abs(geometry.railRight - geometry.workspaceRight)).toBeLessThan(1)
      expect(geometry.buttonRight).toBeGreaterThanOrEqual(geometry.workspaceRight - 8)
      expect(geometry.bodyWidth).toBeLessThanOrEqual(geometry.viewportWidth)
      expect(geometry.rootWidth).toBeLessThanOrEqual(geometry.viewportWidth)
      if (testInfo.project.name === 'desktop-chromium') {
        expect(geometry.labelWidth).toBeGreaterThanOrEqual(175)
      } else {
        expect(geometry.canvasWidth).toBeGreaterThanOrEqual(160)
      }
    }
  })

  test('keyboard navigation stays within markers visible after zoom', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-specific map keyboard flow')
    await page.goto('/')
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })
    const representedIdentityCount = () =>
      page.evaluate(
        () =>
          new Set([
            ...Array.from(document.querySelectorAll<HTMLElement>('[data-company-marker-id]')).map(
              (element) => element.dataset.companyMarkerId,
            ),
            ...Array.from(document.querySelectorAll<HTMLElement>('[data-stack-member-id]')).map(
              (element) => element.dataset.stackMemberId,
            ),
          ]).size,
      )
    await expect.poll(representedIdentityCount).toBeGreaterThan(1)
    const initialIdentityCount = await representedIdentityCount()

    await page.getByRole('button', { name: 'Zoom in' }).click()
    await page.getByRole('button', { name: 'Zoom in' }).click()

    const markers = page.locator('[data-company-marker-id]')
    await expect.poll(() => markers.count()).toBeGreaterThan(1)
    expect(await markers.count()).toBeLessThanOrEqual(initialIdentityCount)
    const visibleIds = await markers.evaluateAll((elements) =>
      elements.map((element) => {
        if (!(element instanceof HTMLElement)) {
          throw new Error('Company marker is not an HTML element')
        }
        return element.dataset.companyMarkerId
      }),
    )

    const first = markers.first()
    await first.focus()
    await first.press('ArrowRight')
    const focusedId = await page.evaluate(() => {
      const activeElement = document.activeElement
      return activeElement instanceof HTMLElement
        ? activeElement.dataset.companyMarkerId
        : undefined
    })
    expect(visibleIds).toContain(focusedId)
  })

  test('minimum desktop rail keeps cards compact and inside the map boundary', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-specific geometry check')
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.goto('/')

    const rail = page.getByRole('complementary', { name: 'Job results' })
    const map = page.getByLabel('Company office map')
    const unanchoredRail = page.getByRole('region', { name: 'Companies without mapped offices' })
    const companyHeader = page.locator('[data-company-header] > button').first()
    const jobRow = page.locator('[data-job-row]').first()
    await expect(rail).toBeVisible()
    await expect(map).toBeVisible()
    await expect(unanchoredRail).toBeVisible()

    await expect.poll(() => renderedGridColumnCount(companyHeader)).toBe(3)
    await expect
      .poll(() => renderedFlexDirection(jobRow.locator('[data-job-row-heading]')))
      .toBe('column')
    await expect
      .poll(() => renderedFlexDirection(jobRow.locator('[data-job-row-actions]')))
      .toBe('column')

    const geometry = await unanchoredRail.evaluate((unanchoredRail) => {
      const rail = document.querySelector<HTMLElement>('aside[aria-label="Job results"]')
      const mapWorkspace = unanchoredRail.parentElement
      const map = mapWorkspace?.closest<HTMLElement>('[aria-label="Company office map"]')
      const mapCanvas = mapWorkspace?.querySelector<HTMLElement>('section[aria-label="Job locations map"]')
      if (rail === null || mapWorkspace === null || map === null || map === undefined || mapCanvas === null || mapCanvas === undefined) {
        throw new Error('Missing desktop map geometry element')
      }
      const railRect = rail.getBoundingClientRect()
      const mapRect = map.getBoundingClientRect()
      const mapWorkspaceRect = mapWorkspace.getBoundingClientRect()
      const mapCanvasRect = mapCanvas.getBoundingClientRect()
      const unanchoredRailRect = unanchoredRail.getBoundingClientRect()
      const overflow = Array.from(
        rail.querySelectorAll<HTMLElement>('[data-company-header], [data-job-row]'),
      ).some((element) => element.getBoundingClientRect().right > railRect.right + 0.5)
      return {
        railRight: railRect.right,
        mapLeft: mapRect.left,
        mapCanvasRight: mapCanvasRect.right,
        unanchoredRailLeft: unanchoredRailRect.left,
        unanchoredRailRight: unanchoredRailRect.right,
        mapWorkspaceRight: mapWorkspaceRect.right,
        overflow,
      }
    })
    expect(Math.abs(geometry.railRight - geometry.mapLeft)).toBeLessThan(1)
    expect(geometry.unanchoredRailLeft - geometry.mapCanvasRight).toBeGreaterThanOrEqual(88)
    expect(Math.abs(geometry.unanchoredRailRight - geometry.mapWorkspaceRight)).toBeLessThan(1)
    expect(geometry.overflow).toBe(false)
  })

  test('desktop search, map focus, and canonical job details', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-specific flow')
    await page.goto('/?q=Klaviyo')

    await expect(page.getByRole('heading', { name: 'Job on a Map' })).toBeVisible()
    await expect(page.getByLabel('Search job titles or companies')).toHaveValue('Klaviyo')
    const searchBar = page.locator('[data-search-bar]')
    const searchResultCount = page.locator('[data-search-result-count]')
    await expect(searchResultCount).toBeVisible()
    await searchBar.evaluate((element) => {
      element.style.flex = '0 0 auto'
      element.style.width = '23rem'
    })
    await expect(searchResultCount).toBeHidden()
    await searchBar.evaluate((element) => {
      element.style.width = '25rem'
    })
    await expect(searchResultCount).toBeVisible()
    await searchBar.evaluate((element) => {
      element.style.removeProperty('flex')
      element.style.removeProperty('width')
    })
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const marker = page.getByRole('button', { name: /^Klaviyo, \d+ open jobs$/i })
    await expect(marker).toBeVisible({ timeout: 20_000 })
    await marker.click()
    const focusedGroup = page.locator('[data-company-group="klaviyo"]')
    await expect(focusedGroup.getByRole('button', { name: /Klaviyo/ }).first()).toBeVisible()
    await page.screenshot({ path: 'artifacts/joam-desktop.png', fullPage: true })
    await marker.press('Escape')
    await expect(page).not.toHaveURL(/company=/)
    await expect(marker).toBeFocused()

    const rail = page.getByRole('complementary', { name: 'Job results' })
    const railMaterial = await rail.evaluate((element) => {
      const style = getComputedStyle(element)
      return {
        backdropFilter: style.backdropFilter,
        backgroundColor: style.backgroundColor,
      }
    })
    expect(railMaterial.backdropFilter).toContain('blur')
    expect(railMaterial.backgroundColor).toContain('0.8')

    const companyGroups = page.locator('[data-company-group]')
    await expect(companyGroups).toHaveCount(1)
    const jobRows = companyGroups.locator('[data-job-row]')
    await expect(jobRows).toHaveCount(2)
    await expect
      .poll(() => renderedFlexDirection(jobRows.first().locator('[data-job-row-actions]')))
      .toBe('row')
    const rowBoxes = await jobRows.evaluateAll((elements) =>
      elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
      }),
    )
    expect(Math.abs(rowBoxes[0]!.left - rowBoxes[1]!.left)).toBeLessThan(1)
    expect(rowBoxes[1]!.top).toBeGreaterThanOrEqual(rowBoxes[0]!.bottom)

    const jobTitleButton = page.getByRole('button', {
      name: 'Account Executive, Large Enterprise',
    })
    await jobTitleButton.click()
    await expect(page.getByRole('complementary', { name: 'Job details' })).toBeVisible()
    const detailFocusTarget = page.locator('[data-job-detail-focus]')
    await expect(detailFocusTarget).toBeFocused()
    const detailCompanyLayout = page.locator('[data-detail-company-identity]')
    await detailFocusTarget.evaluate((element) => {
      element.style.width = '29.5rem'
    })
    await expect
      .poll(() => renderedFlexDirection(detailCompanyLayout))
      .toBe('column')
    await detailFocusTarget.evaluate((element) => {
      element.style.width = '32rem'
    })
    await expect
      .poll(() => renderedFlexDirection(detailCompanyLayout))
      .toBe('row')
    await detailFocusTarget.evaluate((element) => {
      element.style.removeProperty('width')
    })
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Other jobs' }),
    ).toBeVisible()
    const aerialView = page.locator('[data-aerial-view-root]')
    const officeMedia = page.locator('[data-office-media-root]')
    const officeMediaGrid = page.locator('[data-office-media-grid]')
    await expect(aerialView).toHaveCount(1)
    await expect(aerialView).toBeVisible()
    await officeMedia.evaluate((element) => {
      element.style.width = '27rem'
    })
    await expect
      .poll(() => renderedGridColumnCount(officeMediaGrid))
      .toBe(1)
    await officeMedia.evaluate((element) => {
      element.style.width = '29rem'
    })
    await expect
      .poll(() => renderedGridColumnCount(officeMediaGrid))
      .toBe(2)
    await officeMedia.evaluate((element) => {
      element.style.removeProperty('width')
    })
    await expect(page.getByTestId('aerial-view-test-placeholder')).toHaveText(
      'Aerial View test preview for Klaviyo',
    )
    await expect(page.getByTestId('aerial-view-test-placeholder')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Open Street View', exact: true }),
    ).toHaveCount(0)
    const sourceLink = page.getByRole('link', { name: /open original posting/i })
    await expect(sourceLink).toHaveAttribute('href', /^https:\/\//)
    await page.screenshot({ path: 'artifacts/joam-detail.png', fullPage: true })

    await page.getByRole('button', { name: /Account Executive, Mid-Enterprise/ }).click()
    await expect(
      page.getByRole('heading', { name: 'Account Executive, Mid-Enterprise' }),
    ).toBeVisible()
    await expect(detailFocusTarget).toBeFocused()

    await page.getByRole('button', { name: 'Back to results' }).click()
    await expect(page.getByRole('complementary', { name: 'Job results' })).toBeVisible()
    await expect(jobTitleButton).toBeFocused()
  })

  test('mobile map selection returns to a company job list', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile-specific flow')
    await page.goto('/?q=Klaviyo')

    await page.getByRole('radio', { name: 'Show office map' }).click()
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })
    await page.getByRole('button', { name: /^Klaviyo, \d+ open jobs$/i }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer.getByText('Klaviyo', { exact: true })).toBeVisible()
    await expect(drawer.getByText('1251 Avenue of the Americas')).toHaveCount(0)
    await expect
      .poll(() =>
        page.locator('[data-slot="drawer-header"]').evaluate(
          (element) => getComputedStyle(element).textAlign,
        ),
      )
      .toBe('left')
    await page.getByRole('button', { name: /^View \d+ jobs$/i }).click()
    await expect(page.getByRole('radio', { name: 'Show job list' })).toHaveAttribute('data-state', 'on')
    await expect(page.getByRole('radio', { name: 'Show job list' })).toBeFocused()
    await expect(page.getByText('Klaviyo').first()).toBeVisible()

    await page.screenshot({ path: 'artifacts/joam-mobile.png', fullPage: true })
  })

  test('narrow mobile layout does not overflow horizontally', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile-specific layout check')
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto('/?q=Klaviyo')

    const geometry = await page.evaluate(() => ({
      viewport: window.innerWidth,
      body: document.body.scrollWidth,
      root: document.documentElement.scrollWidth,
    }))
    expect(geometry.body).toBeLessThanOrEqual(geometry.viewport)
    expect(geometry.root).toBeLessThanOrEqual(geometry.viewport)
    const narrowJobRow = page.locator('[data-job-row]').first()
    await expect
      .poll(() => renderedFlexDirection(narrowJobRow.locator('[data-job-row-heading]')))
      .toBe('column')
    await expect
      .poll(() => renderedFlexDirection(narrowJobRow.locator('[data-job-row-actions]')))
      .toBe('column')
    const detailsButton = page.getByRole('button', { name: 'View details' }).first()
    await expect(detailsButton).toBeVisible()

    await page.getByLabel('Search job titles or companies').fill('')
    await page.getByRole('radio', { name: 'Show office map' }).click()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })
    const mapRail = page.getByRole('region', { name: 'Companies without mapped offices' })
    await expect(mapRail).toBeVisible()
    const narrowMapGeometry = await mapRail.evaluate((rail) => {
      const workspace = rail.parentElement
      if (workspace === null) throw new Error('Missing narrow map workspace')
      const canvas = workspace.querySelector<HTMLElement>('section[aria-label="Job locations map"]')
      if (canvas === null) throw new Error('Missing narrow map canvas')
      const workspaceRect = workspace.getBoundingClientRect()
      const canvasRect = canvas.getBoundingClientRect()
      const railRect = rail.getBoundingClientRect()
      return {
        viewport: window.innerWidth,
        body: document.body.scrollWidth,
        root: document.documentElement.scrollWidth,
        canvasRight: canvasRect.right,
        railLeft: railRect.left,
        railRight: railRect.right,
        workspaceRight: workspaceRect.right,
      }
    })
    expect(narrowMapGeometry.body).toBeLessThanOrEqual(narrowMapGeometry.viewport)
    expect(narrowMapGeometry.root).toBeLessThanOrEqual(narrowMapGeometry.viewport)
    expect(narrowMapGeometry.railLeft - narrowMapGeometry.canvasRight).toBeGreaterThanOrEqual(88)
    expect(Math.abs(narrowMapGeometry.railRight - narrowMapGeometry.workspaceRight)).toBeLessThan(1)

    await page.getByRole('radio', { name: 'Show job list' }).click()
    await detailsButton.click()

    const detailScroller = page.locator('[data-mobile-detail-scroll]')
    await expect(detailScroller).toBeVisible()
    const mobileMediaGrid = detailScroller.locator('[data-office-media-grid]')
    await expect(mobileMediaGrid).toBeVisible()
    await expect
      .poll(() => renderedGridColumnCount(mobileMediaGrid))
      .toBe(1)
    const detailGeometry = await detailScroller.evaluate((element) => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }))
    expect(detailGeometry.scroll).toBeLessThanOrEqual(detailGeometry.client)
  })
})
