import { z } from 'zod'

const canonicalDomainPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const caseIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/
const evidenceIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

function boundedText(maximum: number) {
  return z
    .string()
    .min(1)
    .max(maximum)
    .refine((value) => value === value.trim(), 'Text must already be trimmed')
}

const httpsUrlSchema = z
  .string()
  .max(2048)
  .refine((value) => {
    try {
      return new URL(value).protocol === 'https:'
    } catch {
      return false
    }
  }, 'URL must use HTTPS')

export const officeAnchorInputSchema = z
  .object({
    companyName: boundedText(255),
    knownDomain: z
      .string()
      .max(253)
      .regex(canonicalDomainPattern, 'Domain must be a canonical lowercase hostname')
      .optional(),
    knownAliases: z.array(boundedText(255)).max(10),
    canonicalJobUrls: z.array(httpsUrlSchema).max(10),
    observedNycLocationLabels: z.array(boundedText(255)).max(10),
    caseId: z.string().regex(caseIdPattern),
  })
  .strict()

export type OfficeAnchorInput = z.infer<typeof officeAnchorInputSchema>

const evidenceIdSchema = z.string().regex(evidenceIdPattern)

export const officeAnchorReasonCodeSchema = z.enum([
  'no-supported-source',
  'conflicting-addresses',
  'source-blocked',
  'budget-exhausted',
  'provider-unavailable',
  'invalid-company-context',
  'not-nyc',
])

const candidateSchema = z
  .object({
    status: z.literal('candidate'),
    address: boundedText(500),
    evidenceIds: z
      .array(evidenceIdSchema)
      .min(1)
      .max(3)
      .refine((ids) => new Set(ids).size === ids.length, 'Evidence IDs must be unique'),
    claimedConfidence: z.enum(['likely', 'corroborated', 'verified']),
  })
  .strict()

function terminalSchema<Status extends 'no-result' | 'ambiguous' | 'blocked' | 'budget-exhausted'>(
  status: Status,
) {
  return z
    .object({
      status: z.literal(status),
      reasonCode: officeAnchorReasonCodeSchema,
    })
    .strict()
}

export const officeAnchorProposalSchema = z.discriminatedUnion('status', [
  candidateSchema,
  terminalSchema('no-result'),
  terminalSchema('ambiguous'),
  terminalSchema('blocked'),
  terminalSchema('budget-exhausted'),
])

export type OfficeAnchorProposal = z.infer<typeof officeAnchorProposalSchema>

export const officeAnchorModelOutputSchema = z.object({
  status: z.enum(['candidate', 'no-result', 'ambiguous', 'blocked', 'budget-exhausted']),
  address: boundedText(500).optional(),
  evidenceIds: z.array(evidenceIdSchema).max(3).optional(),
  claimedConfidence: z.enum(['likely', 'corroborated', 'verified']).optional(),
  reasonCode: officeAnchorReasonCodeSchema.optional(),
})

export type OfficeAnchorModelOutput = z.infer<typeof officeAnchorModelOutputSchema>
