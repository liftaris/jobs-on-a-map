import AxeBuilder from '@axe-core/playwright'
import { expect, test } from './fixtures'

test('has no serious or critical accessibility violations', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Job on a Map' })).toBeVisible()
  const mapToggle = page.getByRole('radio', { name: 'Show office map' })
  if ((await mapToggle.count()) > 0) await mapToggle.click()
  await expect(page.getByText('Loading map…')).toBeHidden({ timeout: 20_000 })
  await expect(
    page.getByRole('region', { name: 'Companies without mapped offices' }),
  ).toBeVisible()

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
