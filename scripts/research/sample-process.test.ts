import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { fetchWithDeadline, stopProcessTree } from './run-office-anchor-sample'

describe('office anchor sample process boundaries', () => {
  it('aborts a stalled HTTP request at its per-request deadline', async () => {
    const fetcher = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => (
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
    ))

    await expect(fetchWithDeadline('https://example.test', {}, 1, fetcher)).rejects.toThrow('aborted')
  })

  it('waits for process exit and escalates from SIGTERM to SIGKILL', async () => {
    const child = spawn(process.execPath, [
      '-e',
      "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)",
    ], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    await once(child.stdout!, 'data')

    await stopProcessTree(child, 20)

    expect(child.signalCode).toBe('SIGKILL')
  })

  it('kills a resistant descendant after the group leader exits on SIGTERM', async () => {
    const child = spawn(process.execPath, [
      '-e',
      `const { spawn } = require('node:child_process')
const descendant = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000)"], { stdio: ['ignore', 'pipe', 'ignore'] })
descendant.stdout.once('data', () => process.stdout.write(String(descendant.pid)))
process.on('SIGTERM', () => process.exit(0))
setInterval(() => {}, 1000)`,
    ], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const [data] = await once(child.stdout!, 'data')
    const descendantPid = Number(String(data))

    try {
      await stopProcessTree(child, 20)
      expect(() => process.kill(descendantPid, 0)).toThrow()
    } finally {
      try {
        process.kill(descendantPid, 'SIGKILL')
      } catch {
        // The expected path already removed the descendant.
      }
    }
  })
})
