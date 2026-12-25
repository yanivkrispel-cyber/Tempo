import { Link, useInRouterContext } from "react-router";
import styles from "./legal.module.css";

/**
 * The accessibility statement's page, from the screens before sign-in (board #746, O1-2). Through the router, so a
 * studio's path (`/s/<slug>/`) is kept; a plain link where there is no router (the sign-in screen in its own tests).
 */
export function AccessibilityLink({ className = styles.back }: { className?: string }) {
  const routed = useInRouterContext();
  return routed ? (
    <Link to="/accessibility" className={className}>
      הצהרת נגישות
    </Link>
  ) : (
    <a href="/accessibility" className={className}>
      הצהרת נגישות
    </a>
  );
}
