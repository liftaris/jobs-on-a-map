import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIST = path.join(ROOT, 'dist')
const CLIENT = path.join(DIST, 'client')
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
const LAZY_FEATURE_SENTINELS = [
  'GMP_visgl_rgmlibrary',
  'Company markers could not be placed.',
  'Google Places photos',
  'Aerial View lookup failed',
] as const
const MAX_CLIENT_CSS_BYTES = 110_000
const MAX_OFFICE_MEDIA_CHUNK_BYTES = 20_000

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

const allEmittedFiles = await files(DIST)
const privateEnvironmentArtifacts = allEmittedFiles.filter(
  (file) => path.basename(file) === '.dev.vars' || path.basename(file).startsWith('.env.'),
)
if (privateEnvironmentArtifacts.length > 0) {
  throw new Error(
    `Production output contains private environment artifacts: ${privateEnvironmentArtifacts
      .map((file) => path.relative(DIST, file))
      .join(', ')}`,
  )
}

const emittedFiles = allEmittedFiles.filter(
  (file) => file === CLIENT || file.startsWith(`${CLIENT}${path.sep}`),
)
const artifactByPath = new Map(
  await Promise.all(
    emittedFiles.map(async (file) => [file, await readFile(file)] as const),
  ),
)
const completeBundle = Buffer.concat([...artifactByPath.values()])
const completeText = completeBundle.toString('utf8')
const leaked = FORBIDDEN.filter((sentinel) => completeText.includes(sentinel))
if (leaked.length > 0) {
  throw new Error(`Production client contains forbidden sentinels: ${leaked.join(', ')}`)
}

const javascript = emittedFiles.filter((file) => file.endsWith('.js'))
const sourceByPath = new Map(
  javascript.map((file) => [file, artifactByPath.get(file)!.toString('utf8')] as const),
)
const javascriptText = [...sourceByPath.values()].join('\n')

const html = await readFile(path.join(CLIENT, 'index.html'), 'utf8')
const entryMatch = html.match(/<script[^>]+src="([^"?]+\.js)"/)
if (!entryMatch?.[1]) throw new Error('Production client entry script was not found')
const entryPath = path.join(CLIENT, entryMatch[1].replace(/^\//, ''))
const eagerPaths = new Set<string>()
const pendingPaths = [entryPath]
while (pendingPaths.length > 0) {
  const currentPath = pendingPaths.pop()!
  if (eagerPaths.has(currentPath)) continue
  const currentSource = sourceByPath.get(currentPath)
  if (currentSource === undefined) {
    throw new Error(`Production entry imports a missing JavaScript asset: ${currentPath}`)
  }
  eagerPaths.add(currentPath)

  const staticImportPattern = /(?:\bfrom\s*|\bimport\s*)["'](\.\/[^"']+\.js)["']/g
  for (const match of currentSource.matchAll(staticImportPattern)) {
    if (match[1]) pendingPaths.push(path.resolve(path.dirname(currentPath), match[1]))
  }
}
const eagerText = [...eagerPaths].map((file) => sourceByPath.get(file)!).join('\n')
const eagerFeatures = LAZY_FEATURE_SENTINELS.filter((sentinel) => eagerText.includes(sentinel))
if (eagerFeatures.length > 0) {
  throw new Error(`Production entry eagerly contains lazy features: ${eagerFeatures.join(', ')}`)
}
const missingFeatures = LAZY_FEATURE_SENTINELS.filter(
  (sentinel) => !javascriptText.includes(sentinel),
)
if (missingFeatures.length > 0) {
  throw new Error(`Production client omitted expected lazy features: ${missingFeatures.join(', ')}`)
}

const clientCssBytes = emittedFiles
  .filter((file) => file.endsWith('.css'))
  .reduce((total, file) => total + (artifactByPath.get(file)?.byteLength ?? 0), 0)
if (clientCssBytes > MAX_CLIENT_CSS_BYTES) {
  throw new Error(
    `Production client CSS is ${clientCssBytes} bytes; budget is ${MAX_CLIENT_CSS_BYTES} bytes`,
  )
}

const officeMediaPath = javascript.find((file) => {
  const source = sourceByPath.get(file)
  return source?.includes('Google Places photos') && source.includes('Aerial View lookup failed')
})
if (officeMediaPath === undefined) throw new Error('Office media lazy chunk was not found')
const officeMediaBytes = artifactByPath.get(officeMediaPath)?.byteLength ?? 0
if (officeMediaBytes > MAX_OFFICE_MEDIA_CHUNK_BYTES) {
  throw new Error(
    `Office media lazy chunk is ${officeMediaBytes} bytes; budget is ${MAX_OFFICE_MEDIA_CHUNK_BYTES} bytes`,
  )
}

console.info(
  JSON.stringify({
    status: 'ok',
    checked: FORBIDDEN.length,
    lazyChecked: LAZY_FEATURE_SENTINELS.length,
    entry: path.relative(CLIENT, entryPath),
    eagerFiles: eagerPaths.size,
    clientCssBytes,
    officeMediaBytes,
    client: 'dist/client',
  }),
)
