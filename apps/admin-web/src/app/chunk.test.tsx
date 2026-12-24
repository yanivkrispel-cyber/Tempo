import { act, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CrashPage } from "./CrashPage";
import { lazyScreen } from "./lazyScreen";

// A chunk the server no longer has. Vite's `vite:preloadError` lets main.tsx reload the page: the import then resolves
// to undefined, and until the reload lands the screen must keep waiting, not flash the crash screen (#728's review).
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

function open(load: () => Promise<unknown>) {
  const route = lazyScreen(load as () => Promise<{ Screen: () => null }>, "Screen");
  const router = createMemoryRouter([{ path: "/", errorElement: <CrashPage />, element: route.element }]);
  render(
    <Suspense fallback={<p>טוענים</p>}>
      <RouterProvider router={router} />
    </Suspense>,
  );
}

describe("a screen whose chunk does not load", () => {
  it("shows the crash screen when nothing reloads the page", async () => {
    open(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    expect(await screen.findByRole("heading", { level: 1, name: "משהו השתבש" })).toBeInTheDocument();
  });

  it("keeps waiting while the page reloads for the new version", async () => {
    open(() => Promise.resolve(undefined));
    // React keeps a fallback on screen for some 300 ms before it shows what came next.
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(screen.getByText("טוענים")).toBeInTheDocument();
    expect(screen.queryByText("משהו השתבש")).not.toBeInTheDocument();
  });
});
