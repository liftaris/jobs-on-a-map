import { spawn } from 'node:child_process'
import path from 'node:path'
import { readFile, rm, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { atomicWriteJson } from './atomic-write'
import { sha256File } from './contracts'

function values(name: string): string[] {
  const output: string[] = []
  for (let index = 0; index < process.argv.length; index += 1) {
    if (process.argv[index] === name && process.argv[index + 1]) output.push(process.argv[index + 1]!)
  }
  return output
}

function value(name: string): string | undefined {
  return values(name)[0]
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

async function expectedPins(manifestPath: string): Promise<Map<string, { bytes: number; sha256: string }>> {
  const root = record(JSON.parse(await readFile(manifestPath, 'utf8')), 'manifest')
  const dol = record(root.dolLca, 'manifest.dolLca')
  if (!Array.isArray(dol.quarters)) throw new Error('manifest.dolLca.quarters must be an array')
  const pins = new Map<string, { bytes: number; sha256: string }>()
  for (const [index, quarterValue] of dol.quarters.entries()) {
    const quarter = record(quarterValue, `manifest.dolLca.quarters[${index}]`)
    for (const role of ['disclosure', 'worksite'] as const) {
      const source = record(quarter[role], `manifest.dolLca.quarters[${index}].${role}`)
      if (
        typeof source.url !== 'string' ||
        typeof source.bytes !== 'number' ||
        !Number.isSafeInteger(source.bytes) ||
        typeof source.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(source.sha256)
      ) {
        throw new Error(`manifest.dolLca.quarters[${index}].${role} is invalid`)
      }
      pins.set(path.basename(new URL(source.url).pathname), {
        bytes: source.bytes,
        sha256: source.sha256,
      })
    }
  }
  return pins
}

async function main(): Promise<void> {
  const disclosures = values('--disclosure')
  const worksites = values('--worksite')
  const output = value('--output')
  const runDate = value('--run-date')
  const manifestPath = value('--manifest') ?? path.resolve('data/curation/manifest.json')
  if (
    disclosures.length === 0 ||
    disclosures.length !== worksites.length ||
    !output ||
    !runDate ||
    !/^\d{4}-\d{2}-\d{2}$/.test(runDate)
  ) {
    throw new Error(
      'Usage: bun discover-dol.ts --disclosure <LCA.xlsx> --worksite <Worksites.xlsx> [repeat pairs] --output <json> --run-date YYYY-MM-DD',
    )
  }

  const sourceFiles = await Promise.all(
    [
      ...disclosures.map((file) => ({ role: 'disclosure' as const, file })),
      ...worksites.map((file) => ({ role: 'worksite' as const, file })),
    ].map(async ({ role, file }) => ({
      role,
      file: path.basename(file),
      bytes: (await stat(file)).size,
      sha256: await sha256File(file),
    })),
  )
  const pins = await expectedPins(manifestPath)
  for (const source of sourceFiles) {
    const expected = pins.get(source.file)
    if (!expected || expected.bytes !== source.bytes || expected.sha256 !== source.sha256) {
      throw new Error(`DOL source does not match manifest pin: ${source.file}`)
    }
  }
  if (sourceFiles.length !== pins.size) throw new Error('DOL input set does not match manifest pins')

  const extractor = path.join(path.dirname(fileURLToPath(import.meta.url)), 'extract_lca_candidates.py')
  const temporaryOutput = `${output}.${process.pid}.extracting`
  const child = spawn(
    'python3',
    [
      extractor,
      ...disclosures.flatMap((input) => ['--disclosure', input]),
      ...worksites.flatMap((input) => ['--worksite', input]),
      '--output',
      temporaryOutput,
      '--run-date',
      runDate,
    ],
    { stdio: 'inherit' },
  )
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
  if (exitCode !== 0) throw new Error(`DOL extractor exited with ${exitCode}`)

  const extracted: unknown = JSON.parse(await readFile(temporaryOutput, 'utf8'))
  await rm(temporaryOutput, { force: true })
  if (typeof extracted !== 'object' || extracted === null || Array.isArray(extracted)) {
    throw new Error('DOL extractor produced an invalid root value')
  }
  await atomicWriteJson(output, { ...extracted, sourceFiles })
}

await main()
