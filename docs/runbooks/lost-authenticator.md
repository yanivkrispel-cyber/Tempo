# Runbook: an owner or staff member lost their authenticator

Board #746 (PLAN-27, L3). For the pilot: an owner, admin or coach who used a TOTP app (two-step sign-in, #127) and
lost the phone, or reset it, cannot sign in to the console. With one owner, the studio has no one who can manage it
until this is done. The fix is one Cognito admin call by the project owner, after an identity check.

The repo is public: no names, emails or phone numbers of real people go into an issue, a PR or this file. Use the
person's Cognito `sub` in anything written down.

## Prevent it first

- **Two admins per studio.** The pilot offer asks every studio for at least two people with the owner or admin
  role (`docs/pilot/pilot-offer.md`). The second admin can keep the studio running; only the project owner can
  reset the first one's authenticator.
- **The owner saves the authenticator's setup** where their authenticator app allows a backup (most cloud-synced
  apps do). Say so in the first-hour call (`docs/pilot/owner-first-hour.md`).

## 1. Check who is asking

Do nothing on a message alone. Before the reset:

1. The request comes from the email address of the login, or by phone from a number the studio gave at onboarding
   (kept outside the repo, with the studio's contacts).
2. Call back on that number, or, for a staff member, have the studio's other admin confirm the person.
3. Write in the private contact log (outside the repo): the date, the login's `sub`, who confirmed and how.

If any step fails, do not reset. An attacker who has the password asks exactly this.

## 2. Reset (the project owner, on their machine)

Needs the `tempo` AWS profile. Pool id from the identity stack's outputs:

```text
pool=$(aws cloudformation describe-stacks --stack-name TempoDev-Identity --profile tempo --region eu-central-1 \
  --query "Stacks[0].Outputs[?OutputKey=='UserPoolId'].OutputValue" --output text)

# Find the login and its sub (the address the person gave):
aws cognito-idp list-users --user-pool-id $pool --filter "email = \"<address>\"" \
  --profile tempo --region eu-central-1 --query "Users[0].[Username,Attributes[?Name=='sub'].Value|[0]]"

# Turn TOTP off for that login:
aws cognito-idp admin-set-user-mfa-preference --user-pool-id $pool --username <Username> \
  --software-token-mfa-settings Enabled=false,PreferredMfa=false --profile tempo --region eu-central-1
```

MFA is optional in the pool (`identity-stack.ts`), so the person can now sign in with the password alone. Nothing
asks them to enrol again while `TEMPO_REQUIRE_OWNER_MFA` is off: tell them to open the console's
`/account/security` page and set up two-step sign-in on the new phone, and check with them that it is done.

If `TEMPO_REQUIRE_OWNER_MFA` is on (#303), the API refuses owner and admin routes until the new enrolment, which is
what we want: the person is let in only to enrol again.

## 3. If the password is lost too

```text
aws cognito-idp admin-reset-user-password --user-pool-id $pool --username <Username> --profile tempo --region eu-central-1
```

This sends a reset code by email through Cognito's sender (the daily cap on that sender applies, see #304). The
person sets a new password on the sign-in page.

## 4. Afterwards

- Cognito records the admin call in CloudTrail (`AdminSetUserMFAPreference`), with the time and the AWS identity
  that made it. Nothing is written to Tempo's own audit log, because the API is not involved.
- Tell the studio's owner (or the person) that it is done, and remind them to enrol and back up the new
  authenticator.
- A line in the private contact log: the time of the reset.
