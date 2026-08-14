import {
  isAnchoredCompany,
  isExactAnchoredCompany,
  type Company,
  type ExactAnchoredCompany,
} from './types'

export function companyAnchorText(company: Company): string {
  if (!isAnchoredCompany(company)) {
    return company.location.office?.address ?? 'Map point pending'
  }
  return company.location.office.kind === 'exact'
    ? company.location.office.address
    : company.location.office.label
}

export function companyAnchorLabel(company: Company): string {
  const office = company.location.office
  if (office === undefined || office.kind !== 'exact') return 'Location'
  return office.confidenceLevel === 1
    ? 'Likely Office Address'
    : 'Office Address'
}

export function hasExactCompanyAnchor(company: Company): company is ExactAnchoredCompany {
  return isExactAnchoredCompany(company)
}
