import { WorkerEntrypoint } from 'cloudflare:workers'

export { OfficeAnchorResearchAgent } from './agent'
export { OfficeAnchorResearchWorkflow } from './workflow'

export default class OfficeAnchorResearchService extends WorkerEntrypoint<Env> {
  health(): { status: 'ready' } {
    return { status: 'ready' }
  }
}
