import { Component, type ErrorInfo, type ReactNode } from "react";

/** Keeps a render error in one part of the page from blanking the dashboard. */
export class ErrorBoundary extends Component<
  { children: ReactNode; resetKey?: string; compact?: boolean },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }
  componentDidUpdate(prior: { resetKey?: string }) {
    if (this.state.failed && prior.resetKey !== this.props.resetKey)
      this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section
        className={this.props.compact ? "panel crash" : "panel crash crash-page"}
        role="alert"
      >
        <h2>Something went wrong showing this {this.props.compact ? "page" : "dashboard"}.</h2>
        <p>
          No data was changed. Try again, choose another page or timeframe, or
          reload.
        </p>
        <div className="actions">
          <button type="button" onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
          <button type="button" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </section>
    );
  }
}
