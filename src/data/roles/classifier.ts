import type { RoleFamily } from '../types'
import type { RoleOverride } from '../company-seed/types'

export type { RoleOverride } from '../company-seed/types'

export const ROLE_RULE_VERSION = '2026-08-07.1'

const NON_ROLE_CHARACTER_PATTERN = /[^a-z0-9+#.]+/g
const ROLE_WHITESPACE_PATTERN = /\s+/g
const PHYSICAL_SECURITY_PATTERN = /\b(?:physical security|security officer|security guard|loss prevention)\b/
const PRODUCT_MARKETING_PATTERN = /\bproduct marketing\b|\bmarketing product\b/
const NON_PRODUCT_DESIGN_PATTERN = /\b(?:brand|graphic|fashion) designer\b|\bdesigner\b.*\b(?:brand|graphic|fashion)\b/
const NONTECHNICAL_SUPPORT_PATTERN = /\b(?:customer support representative|customer service|customer experience|support representative)\b/
const TECHNICAL_CONTEXT_PATTERN = /\b(?:technical|developer|api|integration|engineer)\b/
const TALENT_PATTERN = /\b(?:recruiter|recruiting|talent acquisition|talent partner|sourcer)\b/
const NONTECHNICAL_TITLE_PATTERN = /\b(?:account executive|business development|customer success|finance|financial|accounting|general counsel|legal counsel|attorney|human resources|people partner|partnerships?|strategic sourcing|procurement)\b/
const SALES_MARKETING_TITLE_PATTERN = /\b(?:sales|marketing) (?:manager|director|lead|specialist|representative)\b/
const BUSINESS_OPERATIONS_PATTERN = /\b(?:revenue|sales|business) operations\b/
const NON_SOFTWARE_ENGINEERING_PATTERN = /\b(?:civil|mechanical|facilities|building|construction) engineer\b|\bengineer\b.*\b(?:civil|mechanical|facilities|building|construction)\b/
const SOFTWARE_ENGINEERING_CONTEXT_PATTERN = /\b(?:software|platform|data|cloud|security|devops|site reliability)\b/
const SECURITY_ROLE_PATTERN = /\b(?:application security|information security|cybersecurity|cloud security|security engineer|security architect|security analyst)\b/
const DATA_AI_ROLE_PATTERN = /\b(?:machine learning|ml engineer|ai engineer|artificial intelligence|data scientist|data engineer|analytics engineer|data science)\b/
const INFRASTRUCTURE_ROLE_PATTERN = /\b(?:site reliability|sre|devops|platform engineer|infrastructure engineer|cloud engineer|systems engineer|infrastructure|platform engineering)\b/
const SOLUTIONS_ROLE_PATTERN = /\b(?:solutions? architect|solutions? engineer|sales engineer|customer engineer)\b/
const TECHNICAL_SUPPORT_ROLE_PATTERN = /\b(?:technical support|support engineer|developer support|api support|integration support)\b/
const IT_QA_ROLE_PATTERN = /\b(?:qa automation|quality assurance|quality validation engineering?|qa engineer|test engineer|software tester|it support|systems administrator|network administrator)\b/
const PRODUCT_DESIGN_ROLE_PATTERN = /\b(?:product designer|ux designer|user experience|ux researcher|design systems? designer|product design)\b/
const PRODUCT_ROLE_PATTERN = /\b(?:technical product manager|product manager|product owner|product management)\b/
const ENGINEERING_ROLE_PATTERN = /\b(?:software engineer|software engineering|engineering manager|software architect|frontend|front end|backend|back end|full stack|fullstack|mobile engineer|web engineer|application developer|software developer)\b/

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
    .replace(NON_ROLE_CHARACTER_PATTERN, ' ')
    .trim()
    .replace(ROLE_WHITESPACE_PATTERN, ' ')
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

  if (PHYSICAL_SECURITY_PATTERN.test(title)) {
    return exclude('exclude.physical-security')
  }
  if (PRODUCT_MARKETING_PATTERN.test(title)) {
    return exclude('exclude.product-marketing')
  }
  if (NON_PRODUCT_DESIGN_PATTERN.test(title)) {
    return exclude('exclude.non-product-design')
  }
  if (
    NONTECHNICAL_SUPPORT_PATTERN.test(title) &&
    !TECHNICAL_CONTEXT_PATTERN.test(context)
  ) {
    return exclude('exclude.nontechnical-support')
  }
  if (TALENT_PATTERN.test(title)) {
    return exclude('exclude.talent')
  }
  if (
    NONTECHNICAL_TITLE_PATTERN.test(title) ||
    SALES_MARKETING_TITLE_PATTERN.test(title) ||
    BUSINESS_OPERATIONS_PATTERN.test(title)
  ) {
    return exclude('exclude.non-technical-title')
  }
  if (
    NON_SOFTWARE_ENGINEERING_PATTERN.test(title) &&
    !SOFTWARE_ENGINEERING_CONTEXT_PATTERN.test(context)
  ) {
    return exclude('exclude.non-software-engineering')
  }

  if (SECURITY_ROLE_PATTERN.test(context)) {
    return include('security', 'include.security')
  }
  if (DATA_AI_ROLE_PATTERN.test(context)) {
    return include('data-ai', 'include.data-ai')
  }
  if (INFRASTRUCTURE_ROLE_PATTERN.test(context)) {
    return include('infrastructure-sre-devops', 'include.infrastructure-sre-devops')
  }
  if (SOLUTIONS_ROLE_PATTERN.test(context)) {
    return include(
      'solutions-architecture-engineering',
      'include.solutions-architecture-engineering',
    )
  }
  if (TECHNICAL_SUPPORT_ROLE_PATTERN.test(context)) {
    return include('technical-support', 'include.technical-support')
  }
  if (IT_QA_ROLE_PATTERN.test(context)) {
    return include('it-qa', 'include.it-qa')
  }
  if (PRODUCT_DESIGN_ROLE_PATTERN.test(context)) {
    return include('product-ux-design', 'include.product-ux-design')
  }
  if (PRODUCT_ROLE_PATTERN.test(context)) {
    return include('product', 'include.product')
  }
  if (ENGINEERING_ROLE_PATTERN.test(context)) {
    return include('engineering', 'include.engineering')
  }

  return exclude('exclude.ambiguous')
}
