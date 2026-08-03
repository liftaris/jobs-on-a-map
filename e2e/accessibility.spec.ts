import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('has no serious or critical accessibility violations', async ({ page }) => {
  await page.goto('/?q=Klaviyo')
  await expect(page.getByRole('heading', { name: 'Job on a Map' })).toBeVisible()

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze()

  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  )
  expect(blocking).toEqual([])
})

test('job detail surfaces have no serious or critical accessibility violations', async ({ page }) => {
  await page.goto('/?q=Klaviyo')
  await page.getByRole('button', { name: 'View details' }).first().click()
  await expect(page.getByRole('link', { name: /open original posting/i })).toBeVisible()

  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze()

  const blocking = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious',
  )
  expect(blocking).toEqual([])
})
