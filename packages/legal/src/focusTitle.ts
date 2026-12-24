/** How long to wait for the next page's title: its code and its first read may still be on their way. */
const waitMs = 10_000;

function focusNow(): boolean {
  const title = document.querySelector<HTMLElement>("h1");
  if (!title) return false;
  title.tabIndex = -1;
  // A title is not a control, so it wears no ring (the design system draws the ring as a shadow).
  title.style.outline = "none";
  title.style.boxShadow = "none";
  title.focus();
  return true;
}

/**
 * Moves the focus to the page's title once there is one. The button that was pressed is gone with its screen, and a
 * screen reader would otherwise start from nothing. A person who already moved on, to a field or a dialog, stays there.
 */
export function focusNextTitle(): void {
  if (focusNow()) return;
  const stop = () => {
    clearTimeout(timer);
    watch.disconnect();
  };
  const watch = new MutationObserver(() => {
    const at = document.activeElement;
    if ((at && at !== document.body) || focusNow()) stop();
  });
  const timer = setTimeout(stop, waitMs);
  watch.observe(document.body, { childList: true, subtree: true });
}
