import { Component, type ReactNode } from "react";
import { CrashPage } from "./CrashPage";

/**
 * Around the whole app: an error above the router (a provider, the toasts) has no route to show `CrashPage` in, and
 * React then empties the page. `home` is a page load, since no router is left to go there.
 */
export class CrashBoundary extends Component<
  { home: string; onError?: (error: unknown) => void; children: ReactNode },
  { crashed: boolean }
> {
  override state = { crashed: false };
  static getDerivedStateFromError() {
    return { crashed: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }
  override render() {
    return this.state.crashed ? <CrashPage home={this.props.home} /> : this.props.children;
  }
}
