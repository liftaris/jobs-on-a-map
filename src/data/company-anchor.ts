import {
  isAnchoredCompany,
  isExactAnchoredCompany,
  type Company,
  type ExactAnchoredCompany,
} from './types'

export function companyAnchorText(company: Company): string {
  if (!isAnchoredCompany(company)) return 'Map point pending'
  return company.location.office.kind === 'exact'
    ? company.location.office.address
    : company.location.office.label
}

export function companyAnchorLabel(company: Company): string {
  if (!isAnchoredCompany(company)) return 'Location'
  if (company.location.office.kind !== 'exact') return 'Location'
  return company.location.office.confidence === 'likely'
    ? 'Likely Office Address'
    : 'Office Address'
}

export function hasExactCompanyAnchor(company: Company): company is ExactAnchoredCompany {
  return isExactAnchoredCompany(company)
}
