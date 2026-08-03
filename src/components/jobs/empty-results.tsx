import { SearchXIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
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
        <EmptyDescription>
          Try a broader title or return to every company in the snapshot.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="secondary" onClick={onReset}>
          Reset search
        </Button>
      </EmptyContent>
    </Empty>
  )
}
