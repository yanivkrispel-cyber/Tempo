# Dev sign-up allow list (#97 option B)

Since 2026-12-08 (board #651, EV-4) the dev customer pool (`tempo-dev-users`) refuses a self sign-up unless its
address is on a list. The repo is public, so anyone can find the dev API; this keeps strangers from signing up and
keeping Neon awake. Production has no list (a separate decision before launch).

- **Who passes:** an address on the list, any address at a listed `@domain` or its subdomains, and every user created
  with `admin-create-user` (the smoke user, the e2e and live-check members, the dev test users), which needs IAM.
- **Where the list lives:** the SSM String parameter `/tempo/dev/identity/sign-up-allow-list`, account 687239340846,
  eu-central-1. Never in the repo: it holds real addresses.
- **Format:** entries separated by commas or new lines, case ignored. `@example.com` lets in a domain;
  `owner@studio.example` lets in that address and its `+tag` forms (`owner+test@studio.example`). `@example.com` stays
  on the list for the e2e suites.
- **Refused sign-up:** Cognito answers `PreSignUp failed with error Sign-up on the development environment is by
  invitation only.` The function logs the refusal without the address.
- **If the parameter is missing or unreadable,** every self sign-up is refused (admin-created users still pass).

## Add an address (a person does this)

Read the list, then write it back with the new entry. A change applies within a minute (the trigger caches it for 60 s).

```text
aws ssm get-parameter --name /tempo/dev/identity/sign-up-allow-list --profile tempo-mgmt --region eu-central-1 --query Parameter.Value --output text
aws ssm put-parameter --name /tempo/dev/identity/sign-up-allow-list --type String --overwrite --value "<the old list>,new.owner@studio.example" --profile tempo-mgmt --region eu-central-1
```

A pilot studio's owner goes on the list before they sign up (`pilot-onboarding.md`, step 1). Members who join through
the studio's link need their own entries, or the studio's domain if it has one.

Code: `infrastructure/lambda/sign-up-allow-list/`, wired in `identity-stack.ts` behind
`featureFlags.enableSignUpAllowList` (dev only; the config check refuses it in production). $0: Lambda free tier, a log
group with the usual retention, no alarm and no metric.
