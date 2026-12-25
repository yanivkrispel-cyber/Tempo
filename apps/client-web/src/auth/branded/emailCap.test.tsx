import { CognitoSignIn } from "@tempo/api-client/auth";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { memoryStorage } from "../../test/auth";
import { BrandedSignIn } from "./BrandedSignIn";

/**
 * What a member sees once Cognito's own sender has used up its day: 50 emails for the whole AWS account, until 09:00
 * UTC (#304, board #746 K7). Cognito then answers `LimitExceededException`. The real client runs here against a fake
 * Cognito, from the exception's name to the Hebrew text.
 */
const capReached = {
  status: 400,
  body: {
    __type: "LimitExceededException",
    message: "Exceeded daily email limit for the operation or the account.",
  },
};
const expiredCode = { status: 400, body: { __type: "ExpiredCodeException", message: "Invalid code provided." } };

function setup(answers: Record<string, { status: number; body: object }>, initialView: "email" | "signup") {
  const calls: string[] = [];
  const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    const action = new Headers(init?.headers).get("X-Amz-Target")?.split(".").pop() ?? "";
    calls.push(action);
    const answer = answers[action];
    if (!answer) throw new Error(`unexpected ${action}`);
    return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
  });
  const user = userEvent.setup();
  render(
    <BrandedSignIn
      brand={{ name: "סטודיו נשימה", accent: "terracotta" }}
      cognito={new CognitoSignIn({ region: "eu-central-1", clientId: "client", fetch })}
      initialView={initialView}
      onSignedIn={vi.fn()}
      onHostedUi={vi.fn()}
      deviceStorage={memoryStorage()}
    />,
  );
  return { user, calls };
}

async function signUp(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("אימייל"), "noga@example.com");
  await user.type(screen.getByLabelText("סיסמה"), "Correct-Horse-9");
  await user.click(screen.getByRole("button", { name: "יצירת חשבון" }));
}

describe("the day's emails ran out", () => {
  it("sign-up: stays on the form with one Hebrew line, not a general failure", async () => {
    const { user, calls } = setup({ SignUp: capReached }, "signup");
    await signUp(user);

    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("משהו השתבש");
    expect(alert).toHaveTextContent("יותר מדי ניסיונות.");
    expect(screen.queryByLabelText("קוד בן שש ספרות")).not.toBeInTheDocument();
    expect(calls).toEqual(["SignUp"]);
  });

  it("forgot password: the same line, and no code field to wait at", async () => {
    const { user } = setup(
      {
        InitiateAuth: {
          status: 200,
          body: { ChallengeName: "SELECT_CHALLENGE", Session: "s", AvailableChallenges: ["PASSWORD"] },
        },
        ForgotPassword: capReached,
      },
      "email",
    );
    await user.type(screen.getByLabelText("אימייל"), "noga@example.com");
    await user.click(screen.getByRole("button", { name: "המשך" }));
    await user.click(await screen.findByRole("button", { name: "שכחתי סיסמה" }));
    await user.click(await screen.findByRole("button", { name: "שליחת קוד" }));

    const alert = await screen.findByRole("alert");
    expect(alert).not.toHaveTextContent("משהו השתבש");
    expect(alert).toHaveTextContent("יותר מדי ניסיונות.");
    expect(screen.queryByLabelText("קוד בן שש ספרות")).not.toBeInTheDocument();
  });

  // Known faults, filed on board #746 for the apps lane. When one is fixed its test turns red: make it a plain `it`.
  it.fails("does not say that a new code was sent when it was not", async () => {
    const { user, calls } = setup(
      {
        SignUp: { status: 200, body: { Session: "s" } },
        ConfirmSignUp: expiredCode,
        ResendConfirmationCode: capReached,
      },
      "signup",
    );
    await signUp(user);
    await user.type(await screen.findByLabelText("קוד בן שש ספרות"), "123456");
    await user.click(screen.getByRole("button", { name: "אישור" }));

    const alert = await screen.findByRole("alert");
    if (!calls.includes("ResendConfirmationCode")) return; // Not the case under test: this would turn the test red.
    expect(alert).not.toHaveTextContent("שלחנו קוד חדש");
  });

  it.fails("does not promise that a few minutes are enough", async () => {
    const { user } = setup({ SignUp: capReached }, "signup");
    await signUp(user);
    expect(await screen.findByRole("alert")).not.toHaveTextContent("בעוד כמה דקות");
  });
});
