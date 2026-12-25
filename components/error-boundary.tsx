"use client";

import { Component, type ReactNode } from "react";

interface Props {
  children: ReactNode;
  fallback: ReactNode;
}

/** Swaps in `fallback` when anything below it throws while rendering. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  static getDerivedStateFromError() {
    return { failed: true };
  }

  constructor(props: Props) {
    super(props);
    this.state = { failed: false };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
