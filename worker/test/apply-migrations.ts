import { applyD1Migrations, type D1Migration } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach } from 'vitest'

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: D1Migration[]
    }
  }
}

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM job_observations'),
    env.DB.prepare('DELETE FROM jobs'),
    env.DB.prepare('DELETE FROM board_state'),
    env.DB.prepare('DELETE FROM board_runs'),
    env.DB.prepare('DELETE FROM publication_state'),
    env.DB.prepare('DELETE FROM refresh_runs'),
    env.DB.prepare('DELETE FROM registry_employers'),
    env.DB.prepare('DELETE FROM registry_state'),
    env.DB.prepare('DELETE FROM company_anchors'),
    env.DB.prepare('DELETE FROM company_sources'),
    env.DB.prepare('DELETE FROM company_source_aliases'),
    env.DB.prepare('DELETE FROM companies'),
  ])
})
