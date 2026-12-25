import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiStub, membershipAs, sampleMe } from "../test/api";
import { signedInAuth } from "../test/auth";
import { App } from "./App";
import { routes } from "./routes";

// A script error on a page used to show React Router's own English page, with the error's stack (board #708).
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const membership = membershipAs("owner");
const base = `/api/v1/organizations/${membership.organization.id}`;

function open(path: string, answers: Record<string, unknown>) {
  const api = apiStub({ "POST /api/v1/session": { ...sampleMe, memberships: [membership] }, ...answers });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} auth={signedInAuth()} apiUrl="https://api.test" fetch={api.fetch} />);
}

const crashed = () => screen.findByRole("heading", { level: 1, name: "משהו השתבש" });

describe("a page that crashes", () => {
  it("says so in Hebrew inside the console, and the menu still opens another page", async () => {
    open(`/o/${membership.organization.slug}/rooms`, {
      [`GET ${base}/rooms`]: { items: [null] },
      [`GET ${base}/people`]: { items: [], nextBefore: null },
      [`GET ${base}/tags`]: { items: [], nextBefore: null },
    });
    expect(await crashed()).toHaveFocus();
    expect(screen.queryByText(/Unexpected Application Error|TypeError/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "טעינה מחדש" })).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("link", { name: "אנשים" })[0]!);
    expect(await screen.findByRole("heading", { level: 1, name: "אנשים" })).toBeInTheDocument();
    expect(screen.queryByText("משהו השתבש")).not.toBeInTheDocument();
  });

  it("says so outside the console too", async () => {
    open("/", { "POST /api/v1/session": { ...sampleMe, memberships: undefined } });
    expect(await crashed()).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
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
    render(<App router={router} auth={auth} apiUrl="https://api.test" fetch={apiStub({}).fetch} />);
    expect(await crashed()).toHaveFocus();
    expect(screen.getByRole("button", { name: "טעינה מחדש" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "לדף הבית" })).toHaveAttribute("href", "/");
  });
});

describe("a crash above the screens", () => {
  it("says so in Hebrew too, not an empty page, with a way home that needs no router", async () => {
    const auth = signedInAuth();
    vi.spyOn(auth, "subscribe").mockImplementation(() => {
      throw new TypeError("broken");
    });
    const router = createMemoryRouter(routes, { initialEntries: ["/"] });
    render(<App router={router} auth={auth} apiUrl="https://api.test" fetch={apiStub({}).fetch} />);
    expect(await crashed()).toHaveFocus();
    expect(screen.getByRole("button", { name: "טעינה מחדש" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "לדף הבית" })).toHaveAttribute("href", "/");
  });
});
