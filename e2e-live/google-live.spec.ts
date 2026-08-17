import { expect, test } from '@playwright/test'

test('loads one live Google map, selected-office Street View, and Aerial View', async ({
  page,
}) => {
  test.setTimeout(90_000)

  await page.goto('/?q=Klaviyo')
  await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 30_000 })

  const marker = page.getByRole('button', { name: /^Klaviyo, \d+ open jobs,/i })
  await expect(marker).toBeVisible({ timeout: 30_000 })
  await marker.click()
  await page.getByRole('button', { name: 'Account Executive, Large Enterprise' }).click()
  await page.getByRole('button', { name: 'Street View' }).click()
  await expect(page.getByRole('button', { name: 'Street View' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByText('Street View unavailable')).toBeHidden({ timeout: 30_000 })
  await expect(page.getByRole('button', { name: /Exit (the )?Street View/i })).toBeVisible({
    timeout: 30_000,
  })
  await page.getByRole('button', { name: 'Map' }).click()
  const aerialView = page.locator('[data-aerial-view-root]')
  await expect(aerialView).toHaveCount(1)
  await expect(aerialView).toBeVisible()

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
        if (!(element instanceof HTMLVideoElement)) {
          throw new Error('Aerial View media is not a video element')
        }
        return Boolean(element.currentSrc || element.src)
      }),
    ).toBe(true)
    await expect(video).toHaveAttribute('autoplay', '')
    expect(await video.evaluate((element) => {
      if (!(element instanceof HTMLVideoElement)) {
        throw new Error('Aerial View media is not a video element')
      }
      return element.muted
    })).toBe(true)
    await expect(video).toHaveAttribute('playsinline', '')
    await expect(video).toHaveAttribute('controls', '')
    expect(await video.evaluate((element) => {
      if (!(element instanceof HTMLVideoElement)) {
        throw new Error('Aerial View media is not a video element')
      }
      return element.loop
    })).toBe(false)
    expect(await video.getAttribute('loop')).toBeNull()
  }
})
