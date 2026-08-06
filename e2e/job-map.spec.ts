import { expect, test } from '@playwright/test'

test.describe('job map workflow', () => {
  test('dense default map keeps every company marker visible without anonymous clusters', async ({ page }, testInfo) => {
    await page.goto('/')
    if (testInfo.project.name === 'mobile-chromium') {
      await page.getByRole('radio', { name: 'Show office map' }).click()
    }
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const markers = page.locator('[data-company-marker-id]')
    await expect(markers).toHaveCount(20)
    await expect
      .poll(async () => page.locator('[data-constellation-size]:not([data-constellation-size="1"])').count())
      .toBeGreaterThan(0)

    const overlaps = await markers.evaluateAll((elements) => {
      const boxes = elements.map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          id: (element as HTMLElement).dataset.companyMarkerId,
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

    await page.getByRole('button', { name: 'Zoom in' }).click()
    await page.getByRole('button', { name: 'Zoom in' }).click()

    const markers = page.locator('[data-company-marker-id]')
    await expect.poll(() => markers.count()).toBeLessThan(20)
    const visibleIds = await markers.evaluateAll((elements) =>
      elements.map((element) => (element as HTMLElement).dataset.companyMarkerId),
    )
    expect(visibleIds.length).toBeGreaterThan(1)

    const first = markers.first()
    await first.focus()
    await first.press('ArrowRight')
    const focusedId = await page.evaluate(
      () => (document.activeElement as HTMLElement | null)?.dataset.companyMarkerId,
    )
    expect(visibleIds).toContain(focusedId)
  })

  test('desktop search, map focus, and canonical job details', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-specific flow')
    await page.goto('/?q=Klaviyo')

    await expect(page.getByRole('heading', { name: 'Job on a Map' })).toBeVisible()
    await expect(page.getByLabel('Search job titles or companies')).toHaveValue('Klaviyo')
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const marker = page.getByRole('button', { name: /^Klaviyo, \d+ open jobs,/i })
    await expect(marker).toBeVisible({ timeout: 20_000 })
    await marker.click()
    const focusedGroup = page.locator('[data-company-group="klaviyo"]')
    await expect(focusedGroup.getByRole('heading', { name: 'Klaviyo' })).toBeVisible()
    await expect(page.locator('[data-3d-preview-root]')).toHaveCount(1)
    await expect(page.locator('[data-3d-preview-root="compact"]')).toBeVisible()
    await page.getByLabel(/Explore 3D view of Klaviyo/).click()
    await expect(page.getByTestId('test-street-view')).toContainText(
      'Street View preview for Klaviyo',
    )
    await expect(page.getByRole('button', { name: 'Street View' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.getByRole('button', { name: 'Map' }).click()
    await expect(page.getByTestId('test-map')).toBeVisible()
    await page.screenshot({ path: 'artifacts/joam-desktop.png', fullPage: true })
    await marker.press('Escape')
    await expect(page.locator('[data-3d-preview-root="compact"]')).toHaveCount(0)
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
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Other jobs' }),
    ).toBeVisible()
    const aerialView = page.locator('[data-aerial-view-root]')
    await expect(aerialView).toHaveCount(1)
    await expect(aerialView).toBeVisible()
    await expect(page.getByTestId('aerial-view-test-placeholder')).toHaveText(
      'Aerial View test preview for Klaviyo',
    )
    await expect(page.getByTestId('aerial-view-test-placeholder')).toBeVisible()
    await expect(page.locator('[data-3d-preview-root]')).toHaveCount(0)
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

  test('desktop swaps one compact 3D preview for one Aerial View across focus, detail, and back', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'desktop-chromium',
      'Desktop-specific compact 3D/Aerial lifecycle',
    )
    await page.goto('/?q=Klaviyo')
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    await page.getByRole('button', { name: /^Klaviyo, \d+ open jobs,/i }).click()
    await expect(page.locator('[data-3d-preview-root]')).toHaveCount(1)
    await expect(page.locator('[data-3d-preview-root="compact"]')).toBeVisible()
    await expect(page.locator('[data-aerial-view-root]')).toHaveCount(0)

    await page.getByRole('button', { name: 'Account Executive, Large Enterprise' }).click()
    await expect(page.locator('[data-3d-preview-root]')).toHaveCount(0)
    await expect(page.locator('[data-aerial-view-root]')).toHaveCount(1)
    await expect(page.locator('[data-aerial-view-root]')).toBeVisible()
    await expect(page.getByTestId('aerial-view-test-placeholder')).toHaveText(
      'Aerial View test preview for Klaviyo',
    )
    await expect(page.getByTestId('aerial-view-test-placeholder')).toBeVisible()

    await page.getByRole('button', { name: 'Back to results' }).click()
    await expect(page.locator('[data-3d-preview-root]')).toHaveCount(1)
    await expect(page.locator('[data-3d-preview-root="compact"]')).toBeVisible()
    await expect(page.locator('[data-aerial-view-root]')).toHaveCount(0)
  })

  test('mobile map selection returns to a company job list', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile-specific flow')
    await page.goto('/?q=Klaviyo')

    await page.getByRole('radio', { name: 'Show office map' }).click()
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })
    await page.getByRole('button', { name: /^Klaviyo, \d+ open jobs,/i }).click()
    await expect(page.getByText('1251 Avenue of the Americas')).toBeVisible()
    await page.getByRole('button', { name: /^View \d+ jobs$/i }).click()
    await expect(page.getByRole('radio', { name: 'Show job list' })).toHaveAttribute('data-state', 'on')
    await expect(page.getByRole('radio', { name: 'Show job list' })).toBeFocused()
    await expect(page.getByText('Klaviyo').first()).toBeVisible()
    await expect(page.locator('[data-3d-preview-root]')).toHaveCount(0)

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
    const detailsButton = page.getByRole('button', { name: 'View details' }).first()
    await expect(detailsButton).toBeVisible()
    await detailsButton.click()

    const detailScroller = page.locator('[data-mobile-detail-scroll]')
    await expect(detailScroller).toBeVisible()
    const detailGeometry = await detailScroller.evaluate((element) => ({
      client: element.clientWidth,
      scroll: element.scrollWidth,
    }))
    expect(detailGeometry.scroll).toBeLessThanOrEqual(detailGeometry.client)
  })
})
