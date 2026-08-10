import SearchXIcon from 'lucide-react/dist/esm/icons/search-x.mjs'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'

export function EmptyResults({ onReset }: { onReset: () => void }) {
  return (
    <Empty className="min-h-80 border border-dashed border-border bg-secondary/30">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SearchXIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>No matching jobs</EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="secondary" onClick={onReset}>
          Reset search
        </Button>
      </EmptyContent>
    </Empty>
  )
}
