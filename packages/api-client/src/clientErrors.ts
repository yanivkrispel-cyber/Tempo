import { TempoApiError } from "./client";
import type { components } from "./generated/schema";

/**
 * Tells the API about an error the app's user met (board #746, K3 and O1-1): one small report, no sign-in, no answer
 * awaited. A report never holds what a person could be known by. The API scrubs again, but it cannot recognise a name,
 * so names stop here: nothing in quotes, nothing outside ASCII, and of the API's own errors only their code.
 */

type Report = components["schemas"]["ClientErrorReport"];

export interface ErrorReportOptions {
  app: Report["app"];
  /** The commit the app was built from. */
  version: string;
  /** API origin, or `""` for the same origin. */
  apiUrl: string;
  /** The current route's pattern, from `routePattern`; never the address. */
  route: () => string;
  userAgent?: string;
  /** Where `error` and `unhandledrejection` are heard; the window by default. */
  target?: EventTarget;
  fetch?: typeof globalThis.fetch;
}

/** In one page load: a screen that fails on every render must not fill the log. */
const MAX_REPORTS = 5;
/** The API refuses a body over 8 KB. Everything sent is ASCII, so characters are bytes. */
const MAX_BODY = 8000;

/** Hears what nobody caught, and returns the function for what a crash screen caught. */
export function startErrorReports(options: ErrorReportOptions): (error: unknown) => void {
  const { app, apiUrl, target = window, fetch = globalThis.fetch.bind(globalThis) } = options;
  const sent = new Set<string>();

  const report = (error: unknown) => {
    // An error in here must not become the next thing to report.
    try {
      if (sent.size >= MAX_REPORTS || saysNothing(error)) return;
      const body: Report = {
        app,
        version: options.version.slice(0, 64),
        route: options.route().slice(0, 200),
        message: describe(error).slice(0, 500),
        stack: frames(error)?.slice(0, 4000) ?? null,
        userAgent: (options.userAgent ?? navigator.userAgent).slice(0, 300),
      };
      const key = `${body.route} ${body.message}`;
      if (sent.has(key)) return;
      sent.add(key);
      let json = JSON.stringify(body);
      while (json.length > MAX_BODY && body.stack) {
        body.stack = body.stack.slice(0, body.stack.length / 2);
        json = JSON.stringify(body);
      }
      // `keepalive`: the person's next step after a crash is often a reload.
      fetch(`${apiUrl}/api/v1/client-errors`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: json,
        credentials: "omit",
        keepalive: true,
      }).catch(() => undefined);
    } catch {
      // Not reported, and the person's screen goes on.
    }
  };

  // Without an error object there is nothing to act on: another origin's script, or the browser's own notices.
  target.addEventListener("error", (event) => (event as ErrorEvent).error && report((event as ErrorEvent).error));
  target.addEventListener("unhandledrejection", (event) => report((event as PromiseRejectionEvent).reason));
  return report;
}

/** The matched routes' own paths, joined: `/o/:slug/people/:personId`. `base` stands for the router's basename. */
export function routePattern(matches: readonly { route: { path?: string } }[] | null, base = ""): string {
  let pattern = "";
  for (const { route } of matches ?? []) {
    if (!route.path) continue;
    if (route.path === "*") return "unknown";
    pattern = route.path.startsWith("/") ? route.path : `${pattern.replace(/\/$/, "")}/${route.path}`;
  }
  if (!pattern) return "unknown";
  return pattern === "/" && base ? base : base + pattern;
}

/** A request the person left or lost, and other people's code in the page. */
function saysNothing(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "AbortError" ||
    /^(Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?)$/.test(error.message) ||
    /\b(chrome|moz|safari-web)-extension:/.test(error.stack ?? "")
  );
}

function describe(error: unknown): string {
  if (error instanceof TempoApiError) return `TempoApiError: ${error.status} ${error.code}`;
  if (!(error instanceof Error)) return `Thrown without an error: ${typeof error}`;
  return scrub(`${error.name}: ${withoutQuotes(error.message)}`);
}

/** The stack's frames only: its first lines repeat the message, also one that was changed since. */
function frames(error: unknown): string | null {
  if (!(error instanceof Error) || !error.stack) return null;
  const lines = error.stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /:\d+:\d+\)?$/.test(line) || /^at .*(<anonymous>|native)\)?$/.test(line));
  return scrub(lines.join("\n")) || null;
}

/**
 * From the first quote to the last goes: a parser quotes what it read, quotes inside it included, and that can be a
 * person's data. The names of the code's own properties stay, or a TypeError says nothing.
 */
function withoutQuotes(message: string): string {
  return message
    .replace(/\b(reading|setting|evaluating) '([\w$.]{1,60})'/g, "$1 <$2>")
    .replace(/["'`][^]*["'`]/, "[text]")
    .replace(/\b(reading|setting|evaluating) <([\w$.]{1,60})>/g, "$1 '$2'")
    .replace(/(\[text\] in ).*/, "$1[text]");
}

function scrub(text: string): string {
  return (
    text
      // An address keeps its path, for a script's file name; `?` and `#` carry codes and invitations.
      .replace(/(https?:\/\/[^\s?#"'()]+)[?#][^\s"')]*/g, "$1")
      .replace(/[^\s@"'()<>]+(?:@|%40)[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi, "[email]")
      .replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, "[id]")
      .replace(/eyJ[\w.-]+/g, "[token]")
      .replace(/\+?\d(?:[-. ()]{0,2}\d){6,}/g, "[number]")
      .replace(/[^\x20-\x7e\n]+(?:\s+[^\x20-\x7e\n]+)*/g, "[text]")
  );
}
