import SearchIcon from 'lucide-react/dist/esm/icons/search.mjs'
import XIcon from 'lucide-react/dist/esm/icons/x.mjs'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group'

export type SearchBarProps = {
  query: string
  onQueryChange: (value: string) => void
  resultCount: number
  companyCount: number
}

export function SearchBar({ query, onQueryChange, resultCount, companyCount }: SearchBarProps) {
  return (
    <div
      data-search-bar
      className="@container/search flex min-w-0 flex-1 items-center gap-3"
    >
      <InputGroup className="h-11 flex-1 border-border bg-secondary/85 shadow-none backdrop-blur-md">
        <InputGroupAddon>
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label="Search job titles or companies"
          autoComplete="off"
          placeholder="Search titles or companies"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />
        {query ? (
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              aria-label="Clear search"
              size="icon-sm"
              onClick={() => onQueryChange('')}
            >
              <XIcon aria-hidden="true" />
            </InputGroupButton>
          </InputGroupAddon>
        ) : null}
      </InputGroup>
      <div
        data-search-result-count
        className="hidden shrink-0 text-right font-mono text-[11px] leading-4 text-muted-foreground @sm/search:block"
      >
        <strong className="block text-sm font-semibold text-foreground">{resultCount}</strong>
        {companyCount} {companyCount === 1 ? 'company' : 'companies'}
      </div>
    </div>
  )
}
