"use strict";
/**
 * The dev sign-up allow list (#97 option B, board #651 EV-4), without AWS dependencies so the unit test can load it.
 *
 * The list is the text of an SSM parameter: entries separated by commas, spaces or new lines, case ignored.
 *   - `@example.com` lets in every address at example.com and at its subdomains.
 *   - `someone@example.org` lets in that address, and the same address with a `+tag` (someone+x@example.org).
 * Anything else is refused. An empty or missing list refuses every self sign-up.
 */
function parseAllowList(text) {
  return String(text ?? "")
    .split(/[\s,]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.includes("@"));
}

function isAllowed(email, entries) {
  const address = String(email ?? "").trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) {
    return false;
  }
  const local = address.slice(0, at);
  const domain = address.slice(at + 1);
  const untagged = `${local.split("+")[0]}@${domain}`;
  return entries.some((entry) => {
    if (entry.startsWith("@")) {
      const allowed = entry.slice(1);
      return domain === allowed || domain.endsWith(`.${allowed}`);
    }
    return entry === address || entry === untagged;
  });
}

module.exports = { parseAllowList, isAllowed };
