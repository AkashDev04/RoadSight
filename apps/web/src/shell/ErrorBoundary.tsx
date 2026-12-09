import { Component, type ReactNode } from "react";
export default class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidUpdate(prev: { resetKey: string }) { if (prev.resetKey !== this.props.resetKey && this.state.failed) this.setState({ failed: false }); }
  render() {
    return this.state.failed
      ? <div className="rs-error" role="alert"><strong>This screen failed to load.</strong><div>Your data was not changed. Reload the page or switch screens.</div><button type="button" onClick={() => this.setState({ failed: false })}>Try again</button></div>
      : this.props.children;
  }
}
