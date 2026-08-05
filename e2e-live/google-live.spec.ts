import { expect, test } from '@playwright/test'

test('loads one live Google map, photorealistic preview, and selected-office Street View', async ({
  page,
}) => {
  test.setTimeout(90_000)
  const tileResponses: Array<{ status: number; url: string }> = []
  page.on('response', (response) => {
    if (response.url().startsWith('https://tile.googleapis.com/v1/3dtiles/')) {
      tileResponses.push({ status: response.status(), url: response.url() })
    }
  })

  await page.goto('/?q=Klaviyo')
  await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 30_000 })

  const marker = page.getByRole('button', { name: /Klaviyo, 2 open jobs/i })
  await expect(marker).toBeVisible({ timeout: 30_000 })
  await marker.click()

  const compactPreview = page.getByLabel(/Explore 3D view of Klaviyo/).last()
  await expect(compactPreview).toBeVisible()
  await expect(compactPreview.locator('canvas')).toBeVisible({ timeout: 30_000 })
  await expect
    .poll(
      () => tileResponses.filter(({ status }) => status >= 200 && status < 300).length,
      { timeout: 45_000 },
    )
    .toBeGreaterThan(20)
  expect(tileResponses.every(({ url }) => !new URL(url).searchParams.has('key'))).toBe(true)

  await compactPreview.click()
  await expect(page.getByRole('button', { name: 'Street View' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByText('Street View unavailable')).toBeHidden({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /Exit (the )?Street View/i })).toBeVisible({
    timeout: 30_000,
  })
  await page.waitForTimeout(3_000)

  await page.screenshot({ path: 'artifacts/joam-google-live.png', fullPage: true })

  await page.getByRole('button', { name: 'Map' }).click()
  await page.getByRole('button', { name: 'Account Executive, Large Enterprise' }).click()
  const expandedPreview = page.locator('[data-3d-preview-root="expanded"]')
  await expect(expandedPreview.locator('canvas')).toBeVisible({ timeout: 30_000 })
  const previewBox = await expandedPreview.locator('.aspect-video').boundingBox()
  if (!previewBox) throw new Error('Expanded 3D preview has no rendered geometry.')
  expect(previewBox.width / previewBox.height).toBeCloseTo(16 / 9, 1)
  await page.waitForTimeout(3_000)
  await page.screenshot({ path: 'artifacts/joam-google-live-detail.png', fullPage: true })
})
