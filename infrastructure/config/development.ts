import { TempoEnvironmentConfig, validateEnvironmentConfig } from "./environment-config";

/**
 * Development environment configuration.
 *
 * The dev environment runs in the Organization's management account
 * (687239340846). The member account tempo-dev (254631022581) never finished
 * AWS activation, so on 2026-10-13 the user moved dev here (status page
 * decision D1, revised). Root domain and hosted zone are not configured, so
 * featureFlags.enableCustomDomain stays false and the HTTP API uses its
 * default execute-api endpoint.
 */
const developmentConfig: TempoEnvironmentConfig = {
  environmentName: "dev",
  accountId: "687239340846",
  region: "eu-central-1",

  apiName: "tempo-dev-http-api",

  domainName: undefined,
  hostedZoneId: undefined,

  // The pilot runs here unless Kris picks a separate environment (board #746, Q-1; protection on is Q-5's default).
  holdsPilot: true,
  enableDeletionProtection: true,

  // Testing phase (Kris, 2026-10-17): operators sign in with a password; TOTP stays available to whoever sets it up.
  operatorMfa: "optional",

  // tempo-dev in Frankfurt, created 2026-10-14 (ADR-0022).
  neon: {
    projectId: "wild-darkness-22822656",
    pooledHost: "ep-bold-art-b94ii1t4-pooler.c-7.eu-central-1.aws.neon.tech",
    databaseName: "neondb"
  },

  // The API runs at production's 1024 MB: Lambda's CPU grows with memory, and a
  // new instance's first request took about 0.4 s instead of 0.8 s (2026-12-13).
  // The account refused more than 512 MB on 2026-10-14; that cap is gone.
  lambda: {
    apiMemoryMb: 1024,
    apiTimeoutSeconds: 30,
    workerMemoryMb: 512,
    workerTimeoutSeconds: 60,
    apiReservedConcurrency: 20,
    workerReservedConcurrency: 5
  },

  observability: {
    enableTracing: true,
    logRetentionDays: 14,
    // ADR-0012 amendment: no alarms in development. The ten free alarms are
    // shared by the whole Organization and are kept for production.
    alarmsEnabled: false,
    // Four alarms for the pilot (board #746 K5), ready and off: the topic has no subscriber until Q-4 is answered.
    pilotAlarmsEnabled: false,
    // No approved alarm channel provided for dev yet; production requires this to be true.
    alarmNotificationsEnabled: false,
    alarmEmail: undefined
  },

  // ADR-0021: $1 budget that alerts on the first cent; alerts go to the
  // address chosen for decision D2 on 2026-10-13.
  cost: {
    monthlyBudgetUsd: 1,
    alertEmail: "yaniv.krispel+tempo-app@gmail.com",
    // Created by AWS when Cost Explorer was enabled in the management account on 2026-10-13.
    existingAnomalyMonitorArn: "arn:aws:ce::687239340846:anomalymonitor/2426a559-1df4-4d63-9375-c8fe4ca7a971"
  },

  github: {
    owner: "yanivkrispel-cyber",
    ownerId: 282451313,
    repo: "Tempo",
    repoId: 1317067674,
    allowedBranch: "main",
    githubEnvironment: undefined
  },

  // The edge stack is off in dev: AWS refused CloudFront for this account on
  // 2026-10-17 (support case 179198465900800), with no date. The apps live on
  // Cloudflare Pages instead and call the API on its execute-api URL
  // (ADR-0027). Turn both flags back on if AWS later allows CloudFront.
  featureFlags: {
    enableCustomDomain: false,
    enableFrontendHosting: false,
    enableWaf: false,
    enableSmokeTestSignIn: true,
    enableDevCanary: true,
    enableSignUpAllowList: true
  },

  // The Cloudflare Pages sites come first: the API builds invitation and join
  // links from the first callback of each app (ADR-0027). localhost stays for
  // developers running the apps on their machines.
  // Below the stage's 50 and 100 (board #404, S-A), and all the bursts together below the API's reserved concurrency,
  // so anonymous traffic can never take every execution (a 70-request burst gave 50 503s on 2026-10-20). Per-client
  // limits are the API's own counters.
  publicThrottle: {
    reads: { rateLimit: 10, burstLimit: 12 },
    join: { rateLimit: 2, burstLimit: 4 },
    clientErrors: { rateLimit: 1, burstLimit: 2 }
  },

  corsAllowedOrigins: [
    "https://tempo-studio-console.pages.dev",
    "https://tempo-members.pages.dev",
    "http://localhost:5173",
    "http://localhost:5174",
    "http://localhost:5175"
  ],

  // The members app's host; a change means members register their passkeys again (docs/36 F-4).
  passkeyRelyingPartyId: "tempo-members.pages.dev",

  cognitoCallbackUrls: {
    adminWeb: ["https://tempo-studio-console.pages.dev/auth/callback", "http://localhost:5173/auth/callback"],
    clientWeb: ["https://tempo-members.pages.dev/auth/callback", "http://localhost:5174/auth/callback"],
    platformAdminWeb: ["http://localhost:5175/auth/callback"]
  },
  cognitoLogoutUrls: {
    adminWeb: ["https://tempo-studio-console.pages.dev/", "http://localhost:5173/"],
    clientWeb: ["https://tempo-members.pages.dev/", "http://localhost:5174/"],
    platformAdminWeb: ["http://localhost:5175/"]
  },

  tags: {
    owner: "Platform",
    costCenter: "Tempo"
  }
};

export default validateEnvironmentConfig(developmentConfig);
