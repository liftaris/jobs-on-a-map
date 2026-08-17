import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { parseFeedStream } from '../src/data/feed/validation'
import type { ParsedJson } from '../src/data/types'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4187
const ORIGIN = `http://127.0.0.1:${PORT}`
const OMITTED_TOP_LEVEL = new Set([
  '.git',
  '.wrangler',
  'artifacts',
  'dist',
  'node_modules',
  'test-results',
])

function parseJsonLine(line: string): ParsedJson {
  return JSON.parse(line)
}

function waitForExit(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Command exited with ${code ?? 'no status'}`))
    })
  })
}

async function run(command: string, args: string[], cwd: string): Promise<void> {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, CI: '1' },
    stdio: 'inherit',
  })
  await waitForExit(child)
}

async function waitForHealth(): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(`${ORIGIN}/api/health`)
      if (response.ok) return
    } catch (error) {
      lastError = error
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Local Worker did not become ready: ${String(lastError)}`)
}

function stopProcessTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return
  try {
    process.kill(-child.pid, 'SIGTERM')
  } catch {
    child.kill('SIGTERM')
  }
}

async function main(): Promise<void> {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'joam-local-worker-'))
  let server: ChildProcess | undefined
  const serverOutput: string[] = []
  try {
    await cp(ROOT, temp, {
      recursive: true,
      filter(source) {
        const relative = path.relative(ROOT, source)
        if (!relative) return true
        return !OMITTED_TOP_LEVEL.has(relative.split(path.sep)[0]!)
      },
    })
    await symlink(path.join(ROOT, 'node_modules'), path.join(temp, 'node_modules'), 'dir')
    await mkdir(path.join(temp, 'dist'), { recursive: true })

    await run(
      'bunx',
      ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--config', 'wrangler.integration.jsonc'],
      temp,
    )
    await run(
      'bunx',
      [
        'wrangler',
        'd1',
        'execute',
        'DB',
        '--local',
        '--config',
        'wrangler.integration.jsonc',
        '--file',
        'scripts/bootstrap-local.sql',
      ],
      temp,
    )

    server = spawn(
      'bunx',
      [
        'vite',
        '--config',
        'vite.integration.config.ts',
        '--host',
        '127.0.0.1',
        '--port',
        String(PORT),
        '--strictPort',
      ],
      {
        cwd: temp,
        detached: true,
        env: { ...process.env, VITE_GOOGLE_MAPS_TEST_MODE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    server.stdout?.on('data', (chunk) => serverOutput.push(String(chunk)))
    server.stderr?.on('data', (chunk) => serverOutput.push(String(chunk)))
    await waitForHealth()

    const browser = await chromium.launch({ headless: true })
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
      const externalRequests: string[] = []
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url())
        if (url.hostname === '127.0.0.1' && url.port === String(PORT)) {
          await route.continue()
        } else {
          externalRequests.push(url.href)
          await route.abort()
        }
      })

      await page.goto(ORIGIN)
      await page.getByText('Alpha Labs', { exact: true }).first().waitFor({ timeout: 10_000 })
      if ((await page.getByText('Fixture Company 22', { exact: true }).count()) !== 0) {
        throw new Error('UI did not expose the first company before the delayed company')
      }
      await page.getByText('Fixture Company 22', { exact: true }).first().waitFor({ timeout: 10_000 })
      if (externalRequests.length > 0) {
        throw new Error(`Browser attempted external requests: ${externalRequests.join(', ')}`)
      }
    } finally {
      await browser.close()
    }

    const warm = await fetch(`${ORIGIN}/api/jobs/feed`, {
      headers: { Accept: 'application/x-ndjson' },
    })
    if (warm.status !== 200) throw new Error(`Warm feed returned HTTP ${warm.status}`)
    const records = (await warm.text())
      .split('\n')
      .filter(Boolean)
      .map(parseJsonLine)
    const parsed = parseFeedStream(records)
    const companyIds = parsed.companies.map(({ company }) => company.id)
    if (companyIds.length !== 22 || new Set(companyIds).size !== 22 || parsed.terminal.type !== 'completion') {
      throw new Error('Warm feed did not publish 22 distinct controlled companies and completion')
    }
    const logs = serverOutput.join('')
    if (/boards-api\.greenhouse|api\.ashbyhq|api\.lever\.co|maps\.googleapis/i.test(logs)) {
      throw new Error('Controlled local Worker attempted a provider or Google request')
    }

    console.info(
      JSON.stringify({
        status: 'ok',
        state: 'isolated',
        strictPort: PORT,
        progressiveCompanies: ['alpha-labs', 'fixture-22'],
        publishedCompanyCount: companyIds.length,
        externalBrowserRequests: 0,
        warmFeed: true,
      }),
    )
  } finally {
    if (server) stopProcessTree(server)
    await rm(temp, { recursive: true, force: true })
  }
}

await main()
