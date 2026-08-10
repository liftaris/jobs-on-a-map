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
        .map((element) => (element as HTMLElement).dataset.companyLocationPoint)
        .filter((id): id is string => Boolean(id))
        .toSorted(),
    )
    expect(representedIds).toEqual(['algolia', 'klaviyo', 'mixpanel', 'squarespace'])
    expect(exactIds).toEqual(['algolia', 'klaviyo', 'squarespace'])

    const firstStack = page.locator('[data-stack-marker-id]').first()
    const stackId = await firstStack.getAttribute('data-stack-marker-id')
    const stackMembers = await firstStack.locator('[data-stack-member-id]').evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.stackMemberId!),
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
        const rect = element.getBoundingClientRect()
        return {
          id: (element as HTMLElement).dataset.mapNodeId,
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
    expect(await markers.count()).toBeLessThan(initialIdentityCount)
    const visibleIds = await markers.evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.companyMarkerId),
    )

    const first = markers.first()
    await first.focus()
    await first.press('ArrowRight')
    const focusedId = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset.companyMarkerId,
    )
    expect(visibleIds).toContain(focusedId)
  })

  test('minimum desktop rail keeps cards compact and inside the map boundary', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-specific geometry check')
    await page.setViewportSize({ width: 1024, height: 768 })
    await page.goto('/?q=Klaviyo')

    const rail = page.getByRole('complementary', { name: 'Job results' })
    const map = page.getByLabel('Company office map')
    const companyHeader = page.locator('[data-company-header] > button').first()
    const jobRow = page.locator('[data-job-row]').first()
    await expect(rail).toBeVisible()
    await expect(map).toBeVisible()

    await expect.poll(() => renderedGridColumnCount(companyHeader)).toBe(3)
    await expect
      .poll(() => renderedFlexDirection(jobRow.locator('[data-job-row-heading]')))
      .toBe('column')
    await expect
      .poll(() => renderedFlexDirection(jobRow.locator('[data-job-row-actions]')))
      .toBe('column')

    const geometry = await page.evaluate(() => {
      const rail = document.querySelector<HTMLElement>('aside[aria-label="Job results"]')!
      const map = document.querySelector<HTMLElement>('section[aria-label="Company office map"]')!
      const railRect = rail.getBoundingClientRect()
      const mapRect = map.getBoundingClientRect()
      const overflow = Array.from(
        rail.querySelectorAll<HTMLElement>('[data-company-header], [data-job-row]'),
      ).some((element) => element.getBoundingClientRect().right > railRect.right + 0.5)
      return {
        railRight: railRect.right,
        mapLeft: mapRect.left,
        overflow,
      }
    })
    expect(Math.abs(geometry.railRight - geometry.mapLeft)).toBeLessThan(1)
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

    const marker = page.getByRole('button', { name: /^Klaviyo, \d+ open jobs,/i })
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
    await page.getByRole('button', { name: /^Klaviyo, \d+ open jobs,/i }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer.getByText('1251 Avenue of the Americas')).toBeVisible()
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
