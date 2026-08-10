import { Component, type ReactNode } from 'react'

type LazyImportErrorBoundaryProps = {
  children: ReactNode
  onRetry: () => void
  renderError: (error: Error, onRetry: () => void) => ReactNode
}

type LazyImportErrorBoundaryState = {
  error?: Error
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error))
}

export class LazyImportErrorBoundary extends Component<
  LazyImportErrorBoundaryProps,
  LazyImportErrorBoundaryState
> {
  state: LazyImportErrorBoundaryState = {}

  static getDerivedStateFromError(error: unknown): LazyImportErrorBoundaryState {
    return { error: normalizeError(error) }
  }

  render() {
    const { children, onRetry, renderError } = this.props
    return this.state.error ? renderError(this.state.error, onRetry) : children
  }
}
