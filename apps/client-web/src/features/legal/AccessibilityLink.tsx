import styles from "./legal.module.css";

/** The accessibility statement's page, from the screens before sign-in (board #746, O1-2). A full load: it is public. */
export function AccessibilityLink() {
  return (
    <a href="/accessibility" className={styles.back}>
      הצהרת נגישות
    </a>
  );
}
