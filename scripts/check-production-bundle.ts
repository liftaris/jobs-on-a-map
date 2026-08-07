import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT = path.join(ROOT, 'dist/client')
const FORBIDDEN = [
  'Alpha Labs',
  'Beta Systems',
  'Klaviyo',
  'Squarespace',
  'Deterministic test mode',
  'VITE_JOB_DATA_TEST_MODE',
  'job-dataset',
  'boards-api.greenhouse.io',
  'api.ashbyhq.com',
  'api.lever.co',
] as const

async function files(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const target = path.join(directory, entry.name)
      return entry.isDirectory() ? files(target) : [target]
    }),
  )
  return nested.flat()
}

const bundle = Buffer.concat(await Promise.all((await files(CLIENT)).map((file) => readFile(file))))
const text = bundle.toString('utf8')
const leaked = FORBIDDEN.filter((sentinel) => text.includes(sentinel))
if (leaked.length > 0) throw new Error(`Production client contains forbidden sentinels: ${leaked.join(', ')}`)
console.info(JSON.stringify({ status: 'ok', checked: FORBIDDEN.length, client: 'dist/client' }))
