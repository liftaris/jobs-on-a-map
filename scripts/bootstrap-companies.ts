import { writeFileSync } from 'node:fs'
import companySeed from '../data/companies.json' with { type: 'json' }
import { buildCompanyBootstrapSql } from './bootstrap-companies-sql'

const sql = buildCompanyBootstrapSql(companySeed)
const output = new URL('./bootstrap-local.sql', import.meta.url)
writeFileSync(output, sql)
console.log(`Wrote ${output.pathname}`)
