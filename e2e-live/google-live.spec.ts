import { expect, test } from '@playwright/test'

test('loads one live Google map, compact photorealistic preview, selected-office Street View, and Aerial View', async ({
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
  const aerialView = page.locator('[data-aerial-view-root]')
  await expect(aerialView).toHaveCount(1)
  await expect(aerialView).toBeVisible()
  await expect(page.locator('[data-3d-preview-root]')).toHaveCount(0)
  await expect(page.locator('[data-3d-preview-root="expanded"]')).toHaveCount(0)

  const video = aerialView.locator('video')
  const documentedOutcome = video
    .or(
      aerialView.getByText('Aerial View is still processing for this office address.', {
        exact: true,
      }),
    )
    .or(
      aerialView.getByText('Aerial View unavailable for this office address.', {
        exact: true,
      }),
    )
    .or(
      aerialView.getByText('Aerial View could not be generated for this office address.', {
        exact: true,
      }),
    )
  await expect(documentedOutcome).toHaveCount(1, { timeout: 30_000 })
  await expect(aerialView.getByRole('alert')).toHaveCount(0)

  if ((await video.count()) === 1) {
    expect(
      await video.evaluate((element) => {
        const media = element as HTMLVideoElement
        return Boolean(media.currentSrc || media.src)
      }),
    ).toBe(true)
    await expect(video).toHaveAttribute('autoplay', '')
    expect(await video.evaluate((element) => (element as HTMLVideoElement).muted)).toBe(true)
    await expect(video).toHaveAttribute('playsinline', '')
    await expect(video).toHaveAttribute('controls', '')
    expect(await video.evaluate((element) => (element as HTMLVideoElement).loop)).toBe(false)
    expect(await video.getAttribute('loop')).toBeNull()
  }
})
