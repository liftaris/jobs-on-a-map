import type { ApprovedEmployer } from './registry/types'

/**
 * Production remains empty until Task 9 adds evidence-complete reviewed employers.
 * The legacy browser registry is deliberately not an ingestion trust boundary.
 */
export const approvedEmployerRegistry: readonly ApprovedEmployer[] = []
