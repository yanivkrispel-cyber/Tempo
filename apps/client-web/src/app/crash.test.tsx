import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiStub, sampleMe } from "../test/api";
import { signedInAuth } from "../test/auth";
import { createStudio, organizationId, testNow } from "../test/studio";
import { App } from "./App";
import { routes } from "./routes";

// A script error on a screen used to show React Router's own English page, with the error's stack (board #708).
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

function open(path: string, broken: Record<string, unknown>) {
  const api = apiStub({ ...createStudio().routes, ...broken });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const onError = vi.fn();
  render(
    <App
      router={router}
      auth={signedInAuth()}
      apiUrl="https://api.test"
      fetch={api.fetch}
      now={testNow}
      onError={onError}
    />,
  );
  return { api, onError };
}

const crashed = () => screen.findByRole("heading", { level: 1, name: "משהו השתבש" });

describe("a screen that crashes", () => {
  it("says so in Hebrew inside the frame, and another tab still opens", async () => {
    const { api, onError } = open("/book", {
      [`GET /api/v1/organizations/${organizationId}/sessions`]: { items: [{ id: "broken" }] },
    });
    expect(await crashed()).toHaveFocus();
    // For the error report (#746 O1-1); a test, like a developer's machine, sends none.
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(TypeError);
    expect(api.requests.some((request) => request.url.includes("client-errors"))).toBe(false);
    expect(screen.getByRole("main")).toHaveClass("tp-page--tabbar");
    expect(screen.queryByText(/Unexpected Application Error|TypeError/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "טעינה מחדש" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "פרופיל" }));
    expect(await screen.findByRole("heading", { level: 1, name: sampleMe.displayName! })).toBeInTheDocument();
    expect(screen.queryByText("משהו השתבש")).not.toBeInTheDocument();
  });

  it("says so outside the frame too", async () => {
    open("/", { "POST /api/v1/session": { ...sampleMe, memberships: undefined } });
    expect(await crashed()).toBeInTheDocument();
    // No tab bar here, so no room left for one.
    expect(screen.getByRole("main")).not.toHaveClass("tp-page--tabbar");
    expect(screen.queryByText(/Unexpected Application Error|TypeError/)).not.toBeInTheDocument();
    // Home is a page load here: a chunk that failed (the terms screen's) stays failed for the router (#708).
    expect(fireEvent.click(screen.getByRole("link", { name: "לדף הבית" })), "left to the browser").toBe(true);
  });
});

describe("a crash above the screens", () => {
  it("says so in Hebrew too, not an empty page, with a way home that needs no router", async () => {
    const auth = signedInAuth();
    vi.spyOn(auth, "subscribe").mockImplementation(() => {
      throw new TypeError("broken");
    });
    const router = createMemoryRouter(routes, { initialEntries: ["/"] });
    const onError = vi.fn();
    render(
      <App
        router={router}
        onError={onError}
        auth={auth}
        apiUrl="https://api.test"
        fetch={apiStub({}).fetch}
        now={testNow}
        studioSlug="mock"
      />,
    );
    expect(await crashed()).toHaveFocus();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "broken" }));
    expect(screen.getByRole("button", { name: "טעינה מחדש" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "לדף הבית" })).toHaveAttribute("href", "/s/mock/");
  });
});
