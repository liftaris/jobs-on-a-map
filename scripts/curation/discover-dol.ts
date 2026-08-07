import { spawn } from 'node:child_process'
import path from 'node:path'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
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

async function main(): Promise<void> {
  const disclosures = values('--disclosure')
  const worksites = values('--worksite')
  const output = value('--output')
  const runDate = value('--run-date')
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

  const extractor = path.join(path.dirname(fileURLToPath(import.meta.url)), 'extract_lca_candidates.py')
  const child = spawn(
    'python3',
    [
      extractor,
      ...disclosures.flatMap((input) => ['--disclosure', input]),
      ...worksites.flatMap((input) => ['--worksite', input]),
      '--output',
      output,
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

  const extracted: unknown = JSON.parse(await readFile(output, 'utf8'))
  if (typeof extracted !== 'object' || extracted === null || Array.isArray(extracted)) {
    throw new Error('DOL extractor produced an invalid root value')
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
  await writeFile(output, `${JSON.stringify({ ...extracted, sourceFiles }, null, 2)}\n`)
}

await main()
