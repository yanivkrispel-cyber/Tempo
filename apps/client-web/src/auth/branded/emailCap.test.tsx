import { CognitoSignIn } from "@tempo/api-client/auth";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SheetSignUp } from "../../features/public/SheetSignUp";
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
const noMoreEmails =
  "כרגע אי אפשר לשלוח עוד מיילים. השליחה נפתחת מחדש כל יום ב־12:00 בצהריים. נסו שוב אז, או פנו לסטודיו.";
const expiredCode = { status: 400, body: { __type: "ExpiredCodeException", message: "Invalid code provided." } };

interface Answer {
  status: number;
  body: object;
}
const choosePassword: Answer = {
  status: 200,
  body: { ChallengeName: "SELECT_CHALLENGE", Session: "s", AvailableChallenges: ["PASSWORD"] },
};

/** The real client on a fake Cognito: one answer per action, or a list to answer from in turn. */
function fakeCognito(answers: Record<string, Answer | Answer[]>) {
  const calls: string[] = [];
  const fetch = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
    const action = new Headers(init?.headers).get("X-Amz-Target")?.split(".").pop() ?? "";
    calls.push(action);
    const entry = answers[action];
    const answer = Array.isArray(entry) ? entry.shift() : entry;
    if (!answer) throw new Error(`unexpected ${action}`);
    return Promise.resolve(new Response(JSON.stringify(answer.body), { status: answer.status }));
  });
  return { cognito: new CognitoSignIn({ region: "eu-central-1", clientId: "client", fetch }), calls };
}

function setup(answers: Record<string, Answer | Answer[]>, initialView: "email" | "signup") {
  const { cognito, calls } = fakeCognito(answers);
  const user = userEvent.setup();
  render(
    <BrandedSignIn
      brand={{ name: "סטודיו נשימה", accent: "terracotta" }}
      cognito={cognito}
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

async function askForReset(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("אימייל"), "noga@example.com");
  await user.click(screen.getByRole("button", { name: "המשך" }));
  await user.click(await screen.findByRole("button", { name: "שכחתי סיסמה" }));
  await user.click(await screen.findByRole("button", { name: "שליחת קוד" }));
}

describe("the day's emails ran out", () => {
  it("sign-up: stays on the form with one Hebrew line, not a general failure", async () => {
    const { user, calls } = setup({ SignUp: capReached }, "signup");
    await signUp(user);

    expect((await screen.findByRole("alert")).textContent).toBe(noMoreEmails);
    expect(screen.queryByLabelText("קוד בן שש ספרות")).not.toBeInTheDocument();
    expect(calls).toEqual(["SignUp"]);
  });

  it("forgot password: the same line, and no code field to wait at", async () => {
    const { user } = setup({ InitiateAuth: choosePassword, ForgotPassword: capReached }, "email");
    await askForReset(user);

    expect((await screen.findByRole("alert")).textContent).toBe(noMoreEmails);
    expect(screen.queryByLabelText("קוד בן שש ספרות")).not.toBeInTheDocument();
  });

  async function expiredSignUpCode(resend: Answer = capReached) {
    const { user, calls } = setup(
      {
        SignUp: { status: 200, body: { Session: "s" } },
        ConfirmSignUp: expiredCode,
        ResendConfirmationCode: resend,
      },
      "signup",
    );
    await signUp(user);
    await user.type(await screen.findByLabelText("קוד בן שש ספרות"), "123456");
    await user.click(screen.getByRole("button", { name: "אישור" }));
    return { alert: await screen.findByRole("alert"), calls };
  }

  async function expiredResetCode(resend: Answer = capReached) {
    const { user, calls } = setup(
      {
        InitiateAuth: choosePassword,
        ForgotPassword: [{ status: 200, body: {} }, resend],
        ConfirmForgotPassword: expiredCode,
      },
      "email",
    );
    await askForReset(user);
    await user.type(await screen.findByLabelText("קוד בן שש ספרות"), "123456");
    await user.type(screen.getByLabelText("סיסמה חדשה"), "New-Password-12");
    await user.click(screen.getByRole("button", { name: "שמירת הסיסמה" }));
    return { alert: await screen.findByRole("alert"), calls };
  }

  /** The same sign-up inside "שריינו לי מקום". */
  async function expiredSheetCode(resend: Answer = capReached) {
    const { cognito, calls } = fakeCognito({
      SignUp: { status: 200, body: { Session: "s" } },
      ConfirmSignUp: expiredCode,
      ResendConfirmationCode: resend,
    });
    const user = userEvent.setup();
    render(<SheetSignUp cognito={cognito} onSignedIn={vi.fn()} onSignIn={vi.fn()} onRead={vi.fn()} />);
    await user.type(screen.getByLabelText("שם מלא"), "נגה");
    await user.type(screen.getByLabelText("אימייל"), "noga@example.com");
    await user.type(screen.getByLabelText("סיסמה"), "Correct-Horse-9");
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "שלחו קוד ושריינו" }));
    await user.type(await screen.findByLabelText("קוד בן שש ספרות"), "123456");
    await user.click(screen.getByRole("button", { name: "אישור ושריון" }));
    return { alert: await screen.findByRole("alert"), calls };
  }

  const signUpCalls = ["SignUp", "ConfirmSignUp", "ResendConfirmationCode"];
  const flows = [
    ["an expired sign-up code", expiredSignUpCode, signUpCalls],
    ["an expired code in the reserve sheet", expiredSheetCode, signUpCalls],
    [
      "an expired reset code",
      expiredResetCode,
      ["InitiateAuth", "ForgotPassword", "ConfirmForgotPassword", "ForgotPassword"],
    ],
  ] as const;

  it.each(flows)("%s: says that no new code came, and when to try again", async (_, flow, expected) => {
    const { alert, calls } = await flow();
    expect(alert.textContent).toBe(`הקוד פג, ולא נשלח קוד חדש. ${noMoreEmails}`);
    expect(calls).toEqual(expected);
  });

  it.each(flows)("%s: says that a new code was sent once it was", async (_, flow) => {
    expect((await flow({ status: 200, body: {} })).alert.textContent).toBe("הקוד פג. שלחנו קוד חדש.");
  });

  it.each(flows)("%s: any other failure asks to try again", async (_, flow) => {
    const failed = { status: 400, body: { __type: "CodeDeliveryFailureException", message: "m" } };
    expect((await flow(failed)).alert.textContent).toBe("הקוד פג, ולא נשלח קוד חדש. נסו שוב.");
  });

  // Cognito refuses a resend to a confirmed account. Sign-up never tells that an address is taken (docs/36 T-2).
  it.each(flows)("%s: a confirmed account reads as any other", async (_, flow) => {
    const confirmed = {
      status: 400,
      body: { __type: "InvalidParameterException", message: "User is already confirmed." },
    };
    expect((await flow(confirmed)).alert.textContent).toBe("הקוד פג. שלחנו קוד חדש.");
  });
});
