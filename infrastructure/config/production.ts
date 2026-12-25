import { TempoEnvironmentConfig, validateEnvironmentConfig } from "./environment-config";

/**
 * Production configuration. Not deployed by this change set - it exists so
 * that `cdk synth` validates the production safety invariants (deletion
 * protection, no auto-pause, non-zero minimum ACU, alarm notifications,
 * protected GitHub environment) enforced by validateEnvironmentConfig().
 *
 * TODO before production is actually deployed: replace the placeholder AWS
 * account id, domain, hosted zone id, Cognito callback URLs and alarm email
 * with real, reviewed values. Production must live in its own AWS account
 * per ADR-0014.
 */
const productionConfig: TempoEnvironmentConfig = {
  environmentName: "prod",
  accountId: "000000000000", // placeholder - production account not yet provisioned
  region: "eu-central-1",

  apiName: "tempo-prod-http-api",

  domainName: undefined,
  hostedZoneId: undefined,

  holdsPilot: true,
  enableDeletionProtection: true,

  operatorMfa: "required",

  // Placeholder until the project exists (ADR-0022: one Neon project per environment).
  neon: { projectId: "not-created-yet" },

  lambda: {
    apiMemoryMb: 1024,
    apiTimeoutSeconds: 30,
    workerMemoryMb: 1024,
    workerTimeoutSeconds: 120,
    apiReservedConcurrency: 50,
    workerReservedConcurrency: 20
  },

  observability: {
    enableTracing: true,
    logRetentionDays: 90,
    alarmsEnabled: true,
    alarmNotificationsEnabled: true,
    alarmEmail: "aws-alerts@tempo.example"
  },

  cost: {
    monthlyBudgetUsd: 1,
    alertEmail: "aws-alerts@tempo.example"
  },

  github: {
    owner: "yanivkrispel-cyber",
    ownerId: 282451313,
    repo: "Tempo",
    repoId: 1317067674,
    allowedBranch: "main",
    githubEnvironment: "production"
  },

  featureFlags: {
    enableCustomDomain: false,
    enableFrontendHosting: true,
    enableWaf: true
  },

  // Below the stage's 50 and 100 (board #404, S-A), and all the bursts together below the API's reserved concurrency,
  // so anonymous traffic can never take every execution (a 70-request burst gave 50 503s on 2026-10-20). Per-client
  // limits are the API's own counters.
  publicThrottle: {
    reads: { rateLimit: 10, burstLimit: 12 },
    join: { rateLimit: 2, burstLimit: 4 },
    clientErrors: { rateLimit: 1, burstLimit: 2 }
  },

  corsAllowedOrigins: ["https://app.tempo.example", "https://client.tempo.example"],

  // The members app's host; a change means members register their passkeys again (docs/36 F-4).
  passkeyRelyingPartyId: "client.tempo.example",

  cognitoCallbackUrls: {
    adminWeb: ["https://app.tempo.example/auth/callback"],
    clientWeb: ["https://client.tempo.example/auth/callback"],
    platformAdminWeb: ["https://platform.tempo.example/auth/callback"]
  },
  cognitoLogoutUrls: {
    adminWeb: ["https://app.tempo.example/"],
    clientWeb: ["https://client.tempo.example/"],
    platformAdminWeb: ["https://platform.tempo.example/"]
  },

  tags: {
    owner: "Platform",
    costCenter: "Tempo"
  }
};

export default validateEnvironmentConfig(productionConfig);
