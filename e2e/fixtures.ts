import { expect, test as base } from '@playwright/test'

export const test = base.extend({
  page: async ({ page }, provide) => {
    const externalRequests: string[] = []
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      const local =
        url.protocol === 'data:' ||
        url.protocol === 'blob:' ||
        url.hostname === '127.0.0.1' ||
        url.hostname === 'localhost'
      if (local) {
        await route.continue()
      } else {
        externalRequests.push(url.href)
        await route.abort()
      }
    })

    await provide(page)
    expect(externalRequests, 'standard Playwright must remain zero-network').toEqual([])
  },
})

export { expect }
