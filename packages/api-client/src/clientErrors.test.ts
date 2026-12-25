import { describe, expect, it, vi } from "vitest";
import { TempoApiError } from "./client";
import { routePattern, startErrorReports, type ErrorReportOptions } from "./clientErrors";

function setup(options: Partial<ErrorReportOptions> = {}) {
  const target = new EventTarget();
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 202 }));
  const report = startErrorReports({
    app: "client-web",
    version: "abc123",
    apiUrl: "https://api.test",
    route: () => "/classes/:sessionId",
    userAgent: "Mozilla/5.0 (test)",
    target,
    fetch,
    ...options,
  });
  const sent = () => fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, string>);
  return { target, fetch, report, sent };
}

const event = (type: string, values: object) => Object.assign(new Event(type), values);

describe("error reports (board #746 K3, O1-1)", () => {
  it("sends the app, its version, the route's pattern, the message and the frames, with no sign-in", () => {
    const { report, fetch, sent } = setup();
    const error = new TypeError("Cannot read properties of undefined (reading 'startsAt')");
    error.stack = `TypeError: ${error.message}\n    at ClassScreen (https://app.test/assets/ClassScreen-Dk3f9a1b.js:1:200)`;
    report(error);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.test/api/v1/client-errors");
    expect(init).toMatchObject({ method: "POST", credentials: "omit", keepalive: true });
    expect(new Headers(init?.headers).get("Authorization")).toBeNull();
    expect(sent()).toEqual([
      {
        app: "client-web",
        version: "abc123",
        route: "/classes/:sessionId",
        message: "TypeError: Cannot read properties of undefined (reading 'startsAt')",
        stack: "at ClassScreen (https://app.test/assets/ClassScreen-Dk3f9a1b.js:1:200)",
        userAgent: "Mozilla/5.0 (test)",
      },
    ]);
  });

  it("hears what nobody caught, and stays quiet about what says nothing", () => {
    const { target, sent } = setup();
    target.dispatchEvent(event("error", { error: new RangeError("too deep") }));
    target.dispatchEvent(event("unhandledrejection", { reason: new TypeError("x is not a function") }));
    expect(sent().map((report) => report.message)).toEqual(["RangeError: too deep", "TypeError: x is not a function"]);
    target.dispatchEvent(event("error", { message: "Script error.", error: null }));
    target.dispatchEvent(event("unhandledrejection", { reason: new DOMException("stopped", "AbortError") }));
    // Offline, there is nobody to tell.
    for (const message of ["Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource."])
      target.dispatchEvent(event("unhandledrejection", { reason: new TypeError(message) }));
    const extension = new TypeError("not ours");
    extension.stack = "TypeError: not ours\n    at chrome-extension://abcdef/content.js:1:1";
    target.dispatchEvent(event("error", { error: extension }));
    expect(sent()).toHaveLength(2);
  });

  it.each([
    ["an email address", new Error("no account for dana.levi@example.com today"), /dana|example\.com/],
    ["a Hebrew name", new Error("לא נמצאה דנה לוי"), /[א-ת]/],
    [
      "a name in the text a parser quotes",
      new SyntaxError(`Unexpected token 'D', "Dana Levi" is not valid JSON`),
      /Dana/,
    ],
    ["one word that a parser quotes", new SyntaxError(`Unexpected identifier "Dana"`), /Dana/],
    ["a phone", new Error("bad phone 050-1234567 or +972501234567"), /1234567/],
    ["an address at the end of a sentence", new Error("no mail to dana@example.com."), /dana|example/],
    ["a name inside quoted JSON", new SyntaxError(`"{"name":"Dana Levi"}" is not valid JSON`), /Dana/],
    [
      "a name in quoted text of two lines",
      new SyntaxError(`Unexpected token, "{\n Dana"... is not valid JSON`),
      /Dana/,
    ],
    [
      "a value that the engine prints",
      new TypeError("Cannot use 'in' operator to search for 'id' in Dana Levi"),
      /Dana/,
    ],
    ["a value that the engine quotes", new TypeError("Cannot create property 'id' on string 'Dana'"), /Dana/],
    [
      "a message that changed after the stack was made",
      Object.assign(new Error("Dana Levi"), { message: "something else" }),
      /Dana/,
    ],
    ["an id", new Error("person 0199e5a1-0000-7000-8000-000000000a0b"), /0199e5a1/],
    ["a token", new Error("refused eyJhbGciOi.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl"), /eyJ/],
    ["an invitation's secret", new Error("cannot open https://app.test/invite#s3cr3t?code=77"), /s3cr3t|77/],
    ["what someone threw instead of an error", "Dana Levi", /Dana/],
    [
      "the API's words",
      new TempoApiError(new Response(null, { status: 409 }), {
        status: 409,
        code: "booking.full",
        detail: "Dana Levi took the last place",
      }),
      /Dana/,
    ],
  ])("never sends %s", (_, thrown, secret) => {
    const { report, fetch, sent } = setup();
    report(thrown);
    expect(sent()).toHaveLength(1);
    expect(String(fetch.mock.calls[0]![1]?.body)).not.toMatch(secret);
  });

  it("names a refused request by its status and code", () => {
    const { report, sent } = setup();
    report(new TempoApiError(new Response(null, { status: 409 }), { status: 409, code: "booking.full", detail: "d" }));
    expect(sent()[0]!.message).toBe("TempoApiError: 409 booking.full");
  });

  it("sends five at most, and the same one once", () => {
    const { report, sent } = setup();
    for (let i = 0; i < 3; i++) report(new Error("again"));
    expect(sent()).toHaveLength(1);
    for (const letter of "abcdefgh") report(new Error(`fault ${letter}`));
    expect(sent()).toHaveLength(5);
  });

  it("stays under 8 KB and within the contract's lengths", () => {
    const { report, fetch, sent } = setup({ version: "v".repeat(90), userAgent: "u".repeat(900) });
    const error = new Error("m ".repeat(900));
    error.stack = `Error: ${error.message}\n${'    at "x\\y" (https://app.test/a.js:1:1)\n'.repeat(900)}`;
    report(error);
    const { version, message, stack, userAgent } = sent()[0]!;
    expect([version!.length, message!.length, userAgent!.length]).toEqual([64, 500, 300]);
    expect(stack!.length).toBeLessThanOrEqual(4000);
    expect(String(fetch.mock.calls[0]![1]?.body).length).toBeLessThanOrEqual(8000);
  });

  it("never throws and never retries, whatever fails", async () => {
    const offline = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("Failed to fetch"));
    const { report } = setup({ fetch: offline });
    report(new Error("one"));
    await Promise.resolve();
    expect(offline).toHaveBeenCalledTimes(1);
    const broken = setup({
      route: () => {
        throw new Error("no route");
      },
    });
    expect(() => broken.report(new Error("two"))).not.toThrow();
    const hostile = {
      get message(): string {
        throw new Error("no");
      },
    };
    expect(() => broken.report(Object.setPrototypeOf(hostile, Error.prototype))).not.toThrow();
  });
});

describe("routePattern", () => {
  it("joins the matched paths, and never the address", () => {
    const matches = (...paths: (string | undefined)[]) => paths.map((path) => ({ route: { path } }));
    expect(routePattern(matches(undefined, "/o/:slug", undefined, "people/:personId"))).toBe(
      "/o/:slug/people/:personId",
    );
    expect(routePattern(matches(undefined, "/"))).toBe("/");
    expect(routePattern(matches("/classes/:sessionId"), "/s/:slug")).toBe("/s/:slug/classes/:sessionId");
    expect(routePattern(matches("/"), "/s/:slug")).toBe("/s/:slug");
    expect(routePattern(matches(undefined, "*"))).toBe("unknown");
    expect(routePattern(null)).toBe("unknown");
  });
});
