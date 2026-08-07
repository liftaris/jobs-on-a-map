import type { RoleFamily } from '../types'
import type { RoleOverride } from '../registry/types'

export type { RoleOverride } from '../registry/types'

export const ROLE_RULE_VERSION = '2026-08-07.1'

export type RoleClassificationInput = {
  providerJobId?: string
  title: string
  team?: string
  department?: string
}

export type RoleDecision =
  | {
      eligible: true
      roleFamily: RoleFamily
      ruleId: string
      ruleVersion: typeof ROLE_RULE_VERSION
    }
  | {
      eligible: false
      ruleId: string
      ruleVersion: typeof ROLE_RULE_VERSION
    }

function normalized(value: string | undefined): string {
  return (value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function include(roleFamily: RoleFamily, ruleId: string): RoleDecision {
  return { eligible: true, roleFamily, ruleId, ruleVersion: ROLE_RULE_VERSION }
}

function exclude(ruleId: string): RoleDecision {
  return { eligible: false, ruleId, ruleVersion: ROLE_RULE_VERSION }
}

export function classifyRole(
  input: RoleClassificationInput,
  overrides: readonly RoleOverride[] = [],
): RoleDecision {
  const override = input.providerJobId
    ? overrides.find((candidate) => candidate.providerJobId === input.providerJobId)
    : undefined
  if (override) {
    if (override.decision === 'exclude') return exclude('override.reviewed-exclude')
    if (!override.roleFamily) {
      throw new Error('Reviewed role include override must specify a role family')
    }
    return include(override.roleFamily, 'override.reviewed-include')
  }

  const title = normalized(input.title)
  const team = normalized(input.team)
  const department = normalized(input.department)
  const context = `${title} ${team} ${department}`.trim()

  if (/\b(?:physical security|security officer|security guard|loss prevention)\b/.test(title)) {
    return exclude('exclude.physical-security')
  }
  if (/\bproduct marketing\b|\bmarketing product\b/.test(title)) {
    return exclude('exclude.product-marketing')
  }
  if (
    /\b(?:brand|graphic|fashion) designer\b|\bdesigner\b.*\b(?:brand|graphic|fashion)\b/.test(
      title,
    )
  ) {
    return exclude('exclude.non-product-design')
  }
  if (
    /\b(?:customer support representative|customer service|customer experience|support representative)\b/.test(
      title,
    ) &&
    !/\b(?:technical|developer|api|integration|engineer)\b/.test(context)
  ) {
    return exclude('exclude.nontechnical-support')
  }
  if (/\b(?:recruiter|recruiting|talent acquisition|talent partner|sourcer)\b/.test(title)) {
    return exclude('exclude.talent')
  }
  if (
    /\b(?:account executive|business development|customer success|finance|financial|accounting|general counsel|legal counsel|attorney|human resources|people partner|partnerships?|strategic sourcing|procurement)\b/.test(
      title,
    ) ||
    /\b(?:sales|marketing) (?:manager|director|lead|specialist|representative)\b/.test(title) ||
    /\b(?:revenue|sales|business) operations\b/.test(title)
  ) {
    return exclude('exclude.non-technical-title')
  }
  if (
    /\b(?:civil|mechanical|facilities|building|construction) engineer\b|\bengineer\b.*\b(?:civil|mechanical|facilities|building|construction)\b/.test(
      title,
    ) &&
    !/\b(?:software|platform|data|cloud|security|devops|site reliability)\b/.test(context)
  ) {
    return exclude('exclude.non-software-engineering')
  }

  if (
    /\b(?:application security|information security|cybersecurity|cloud security|security engineer|security architect|security analyst)\b/.test(
      context,
    )
  ) {
    return include('security', 'include.security')
  }
  if (
    /\b(?:machine learning|ml engineer|ai engineer|artificial intelligence|data scientist|data engineer|analytics engineer|data science)\b/.test(
      context,
    )
  ) {
    return include('data-ai', 'include.data-ai')
  }
  if (
    /\b(?:site reliability|sre|devops|platform engineer|infrastructure engineer|cloud engineer|systems engineer|infrastructure|platform engineering)\b/.test(
      context,
    )
  ) {
    return include('infrastructure-sre-devops', 'include.infrastructure-sre-devops')
  }
  if (
    /\b(?:solutions? architect|solutions? engineer|sales engineer|customer engineer)\b/.test(context)
  ) {
    return include(
      'solutions-architecture-engineering',
      'include.solutions-architecture-engineering',
    )
  }
  if (
    /\b(?:technical support|support engineer|developer support|api support|integration support)\b/.test(
      context,
    )
  ) {
    return include('technical-support', 'include.technical-support')
  }
  if (
    /\b(?:qa automation|quality assurance|quality validation engineering?|qa engineer|test engineer|software tester|it support|systems administrator|network administrator)\b/.test(
      context,
    )
  ) {
    return include('it-qa', 'include.it-qa')
  }
  if (
    /\b(?:product designer|ux designer|user experience|ux researcher|design systems? designer|product design)\b/.test(
      context,
    )
  ) {
    return include('product-ux-design', 'include.product-ux-design')
  }
  if (/\b(?:technical product manager|product manager|product owner|product management)\b/.test(context)) {
    return include('product', 'include.product')
  }
  if (
    /\b(?:software engineer|software engineering|engineering manager|software architect|frontend|front end|backend|back end|full stack|fullstack|mobile engineer|web engineer|application developer|software developer)\b/.test(
      context,
    )
  ) {
    return include('engineering', 'include.engineering')
  }

  return exclude('exclude.ambiguous')
}
