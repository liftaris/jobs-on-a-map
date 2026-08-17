import { writeFileSync } from 'node:fs'
import companySeed from '../data/companies.json' with { type: 'json' }
import type { ParsedJson } from '../src/data/types'
import { buildCompanyBootstrapSql } from './bootstrap-companies-sql'

function parseJson(value: string): ParsedJson {
  return JSON.parse(value)
}

const sql = buildCompanyBootstrapSql(parseJson(JSON.stringify(companySeed)))
const output = new URL('./bootstrap-local.sql', import.meta.url)
writeFileSync(output, sql)
console.log(`Wrote ${output.pathname}`)
