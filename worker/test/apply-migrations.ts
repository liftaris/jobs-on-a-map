import { applyD1Migrations, type D1Migration } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach } from 'vitest'

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS?: D1Migration[]
    }
  }
}

beforeEach(async () => {
  if (env.TEST_MIGRATIONS === undefined) throw new Error('TEST_MIGRATIONS is missing')
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM office_anchor_research_proposal_evidence'),
    env.DB.prepare('DELETE FROM office_anchor_research_activations'),
    env.DB.prepare('DELETE FROM office_anchor_geocode_debt'),
    env.DB.prepare('DELETE FROM office_anchor_research_proposals'),
    env.DB.prepare('DELETE FROM office_anchor_research_dispatch'),
    env.DB.prepare('DELETE FROM office_anchor_research_runs'),
    env.DB.prepare('DELETE FROM office_anchor_research_leases'),
    env.DB.prepare('DELETE FROM office_anchor_research_admissions'),
    env.DB.prepare('DELETE FROM office_anchor_research_input_state'),
    env.DB.prepare('DELETE FROM job_observations'),
    env.DB.prepare('DELETE FROM jobs'),
    env.DB.prepare('DELETE FROM board_state'),
    env.DB.prepare('DELETE FROM board_runs'),
    env.DB.prepare('DELETE FROM company_anchors'),
    env.DB.prepare('DELETE FROM publication_state'),
    env.DB.prepare('DELETE FROM refresh_runs'),
    env.DB.prepare('DELETE FROM company_sources'),
    env.DB.prepare('DELETE FROM company_source_aliases'),
    env.DB.prepare('DELETE FROM companies'),
  ])
})
