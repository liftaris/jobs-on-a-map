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

  it('waits for process exit after signaling a detached process group', async () => {
    const child = spawn('sleep', ['60'], {
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore'],
    })

    await stopProcessTree(child, 200)

    expect(child.killed || child.signalCode !== null).toBe(true)
  })

  it('signals descendants in the same detached process group', async () => {
    const child = spawn('sh', [
      '-c',
      'sleep 60 & echo $!; trap "exit 0" TERM; wait',
    ], {
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const [data] = await once(child.stdout!, 'data')
    const descendantPid = Number(String(data))

    try {
      await stopProcessTree(child, 200)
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
