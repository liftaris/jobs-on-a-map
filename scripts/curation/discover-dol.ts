import path from 'node:path'
import { spawn } from 'node:child_process'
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
  const inputs = values('--input')
  const output = value('--output')
  const runDate = value('--run-date')
  if (inputs.length === 0 || !output || !runDate || !/^\d{4}-\d{2}-\d{2}$/.test(runDate)) {
    throw new Error(
      'Usage: bun discover-dol.ts --input <LCA.xlsx> [--input <LCA.xlsx>...] --output <json> --run-date YYYY-MM-DD',
    )
  }

  const extractor = path.join(path.dirname(fileURLToPath(import.meta.url)), 'extract_lca_candidates.py')
  const child = spawn(
    'python3',
    [
      extractor,
      ...inputs.flatMap((input) => ['--input', input]),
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
    inputs.map(async (input) => ({
      file: path.basename(input),
      bytes: (await stat(input)).size,
      sha256: await sha256File(input),
    })),
  )
  await writeFile(
    output,
    `${JSON.stringify({ ...extracted, sourceFiles }, null, 2)}\n`,
  )
}

await main()
