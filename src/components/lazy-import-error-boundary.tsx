import { Component, type ReactNode } from 'react'

type LazyImportErrorBoundaryProps = {
  children: ReactNode
  onRetry: () => void
  renderError: (error: Error, onRetry: () => void) => ReactNode
}

type LazyImportErrorBoundaryState = {
  error?: Error
}

function normalizeError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error(String(cause))
}

export class LazyImportErrorBoundary extends Component<
  LazyImportErrorBoundaryProps,
  LazyImportErrorBoundaryState
> {
  state: LazyImportErrorBoundaryState = {}

  static getDerivedStateFromError(cause: unknown): LazyImportErrorBoundaryState {
    return { error: normalizeError(cause) }
  }

  render() {
    const { children, onRetry, renderError } = this.props
    return this.state.error ? renderError(this.state.error, onRetry) : children
  }
}
