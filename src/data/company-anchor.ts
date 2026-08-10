import type { Company } from './types'

export function companyAnchorText(company: Company): string {
  return company.office.kind === 'exact' ? company.office.address : company.office.label
}

export function companyAnchorLabel(company: Company): string {
  if (company.office.kind !== 'exact') return 'Location'
  return company.office.confidence === 'likely' ? 'Likely Office Address' : 'Office Address'
}

export function hasExactCompanyAnchor(company: Company): boolean {
  return company.office.kind === 'exact'
}
