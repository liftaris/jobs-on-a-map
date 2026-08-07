import type { Company } from './types'

export function companyAnchorText(company: Company): string {
  return company.office.kind === 'exact' ? company.office.address : company.office.label
}

export function hasExactCompanyAnchor(company: Company): boolean {
  return company.office.kind === 'exact'
}
