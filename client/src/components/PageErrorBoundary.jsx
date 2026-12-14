import { Component } from 'react';

// Catches a render or lazy-load failure. Without it, one failed chunk download
// leaves the whole page blank. This shows a short message and a reload button.
export class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error('Page failed to render.', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-[#08060d] p-6 text-center text-[#f7f3ea]">
        <p className="m-0 text-base">This page could not load. Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full bg-[#f7f3ea] px-6 py-3 text-sm font-semibold text-[#08060d]"
        >
          Reload
        </button>
      </div>
    );
  }
}
