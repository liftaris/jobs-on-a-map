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

  test('desktop search, map focus, and canonical job details', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop-chromium', 'Desktop-specific flow')
    await page.goto('/?q=Klaviyo')

    await expect(page.getByRole('heading', { name: 'Job on a Map' })).toBeVisible()
    await expect(page.getByLabel('Search job titles or companies')).toHaveValue('Klaviyo')
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })

    const marker = page.getByRole('button', { name: /Klaviyo, 2 open jobs/i })
    await expect(marker).toBeVisible({ timeout: 20_000 })
    await marker.click()
    await expect(page.getByText('Focused on Klaviyo')).toBeVisible()
    await page.screenshot({ path: 'artifacts/joam-desktop.png', fullPage: true })
    await marker.press('Escape')
    await expect(page.getByText('Focused on Klaviyo')).toBeHidden()
    await expect(page).not.toHaveURL(/company=/)
    await expect(marker).toBeFocused()

    const detailsButton = page.getByRole('button', { name: 'View details' }).first()
    await detailsButton.click()
    const sourceLink = page.getByRole('link', { name: /open original posting/i })
    await expect(sourceLink).toHaveAttribute('href', /^https:\/\//)
    await page.screenshot({ path: 'artifacts/joam-detail.png', fullPage: true })
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(detailsButton).toBeFocused()
  })

  test('mobile map selection returns to a company job list', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile-chromium', 'Mobile-specific flow')
    await page.goto('/?q=Klaviyo')

    await page.getByRole('radio', { name: 'Show office map' }).click()
    await expect(page.getByLabel('Company office map')).toBeVisible()
    await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })
    await page.getByRole('button', { name: /Klaviyo, 2 open jobs/i }).click()
    await expect(page.getByText('1251 Avenue of the Americas')).toBeVisible()
    await page.getByRole('button', { name: 'View 2 jobs' }).click()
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
    await expect(page.getByRole('button', { name: 'View details' }).first()).toBeVisible()
  })
})
