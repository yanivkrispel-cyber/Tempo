import * as path from "node:path";
import { CfnOutput, Duration, RemovalPolicy, Stack, StackProps } from "aws-cdk-lib";
import {
  AccountRecovery,
  ClientAttributes,
  FeaturePlan,
  Mfa,
  OAuthScope,
  PasskeyUserVerification,
  UserPool,
  UserPoolClient,
  UserPoolOperation
} from "aws-cdk-lib/aws-cognito";
import { Architecture, Code, Function as LambdaFunction, LoggingFormat, Runtime } from "aws-cdk-lib/aws-lambda";
import { StringParameter } from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";
import { TempoEnvironmentConfig, resourceName } from "../../config/environment-config";
import { createLogGroup } from "../constructs/log-group-defaults";
import { applyStandardTags } from "../constructs/tagging";

/** SSM path of the smoke-test user's `email` (String) and `password` (SecureString), created by hand. */
export function smokeTestParameterPath(config: TempoEnvironmentConfig): string {
  return `/tempo/${config.environmentName}/smoke-test`;
}

/**
 * SSM path of the dev sign-up allow list (#97, a String created and edited by hand, never in the repo): addresses and
 * `@domain` entries separated by commas or new lines. docs/runbooks/dev-sign-up-allow-list.md says how to add one.
 */
export function signUpAllowListParameterName(config: TempoEnvironmentConfig): string {
  return `/tempo/${config.environmentName}/identity/sign-up-allow-list`;
}

/**
 * The passkey's relying party (docs/36 F-4): the members app's host, named in the environment config. A passkey works
 * only on that host and its subdomains, so the members' own sign-in screen (ADR-0028) can use it there.
 */
export function passkeyRelyingPartyId(config: TempoEnvironmentConfig): string {
  return config.passkeyRelyingPartyId;
}

export interface IdentityStackProps extends StackProps {
  readonly config: TempoEnvironmentConfig;
}

/**
 * Amazon Cognito User Pool for authentication only (ADR-0007). Cognito owns
 * credentials, challenges and token issuance; Tempo owns internal user
 * identity, organization membership and business authorization - Cognito
 * groups are intentionally never used here as an authorization model.
 *
 * A Hosted UI domain is created because every app client uses the OAuth
 * Authorization Code + PKCE flow against Cognito's `/oauth2/authorize` and
 * `/oauth2/token` endpoints (exact callback/logout URLs only, no wildcards);
 * that flow requires a domain regardless of whether the login page itself
 * uses AWS's default styling or a branded page hosted by each app.
 *
 * Two pools (ADR-0023). `users` holds studio owners, admins, staff and
 * clients: self sign-up is on because studio owners onboard themselves, and
 * a new account gets no tenant access until Tempo grants it. `operators`
 * holds the Tempo team: no self sign-up, MFA (TOTP only; required, or optional
 * where `operatorMfa` says so, dev only) and short sessions. The API accepts each pool's tokens only on its own routes.
 */
export class IdentityStack extends Stack {
  public readonly userPool: UserPool;
  public readonly adminWebClient: UserPoolClient;
  public readonly clientWebClient: UserPoolClient;
  public readonly operatorPool: UserPool;
  public readonly platformAdminWebClient: UserPoolClient;

  constructor(scope: Construct, id: string, props: IdentityStackProps) {
    super(scope, id, props);
    const { config } = props;
    // Protection and retain go together: one stops a delete call, the other a stack that goes or replaces the pool.
    const poolRemovalPolicy = config.enableDeletionProtection ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY;

    this.userPool = new UserPool(this, "UserPool", {
      userPoolName: resourceName(config, "users"),
      selfSignUpEnabled: true,
      signInAliases: { email: true, username: false },
      autoVerify: { email: true },
      // A changed email takes effect only after the user verifies it (#124); until then they sign in with the old one.
      keepOriginal: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true }
      },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true
      },
      mfa: Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      // Choice-based sign-in for the members' own screen (ADR-0028, docs/36 section 3): password or passkey first.
      // Email codes wait for an SES sender (#304, docs/36 F-2). Users with TOTP keep password + TOTP; Cognito refuses
      // them passwordless factors (F-3). Essentials is the plan the pool already has, stated so it can't drift.
      featurePlan: FeaturePlan.ESSENTIALS,
      signInPolicy: { allowedFirstAuthFactors: { password: true, passkey: true } },
      passkeyRelyingPartyId: passkeyRelyingPartyId(config),
      passkeyUserVerification: PasskeyUserVerification.PREFERRED,
      deletionProtection: config.enableDeletionProtection,
      removalPolicy: poolRemovalPolicy
    });

    if (config.featureFlags.enableSignUpAllowList) {
      this.addSignUpAllowList(config);
    }

    // Domain prefix is globally unique across all AWS accounts; the account
    // id suffix avoids collisions with any other Cognito user in the world.
    this.userPool.addDomain("Domain", {
      cognitoDomain: { domainPrefix: `tempo-${config.environmentName}-${config.accountId}` }
    });

    this.adminWebClient = this.addBrowserClient(this.userPool, "AdminWebClient", {
      clientName: resourceName(config, "admin-web"),
      callbackUrls: config.cognitoCallbackUrls.adminWeb,
      logoutUrls: config.cognitoLogoutUrls.adminWeb,
      // Two-step sign-in enrollment (O8) calls AssociateSoftwareToken, VerifySoftwareToken and
      // SetUserMFAPreference with the user's access token, which needs this scope. The same token could also
      // change the user's attributes, so this client may write only email (required by Hosted UI sign-up, and a
      // change needs re-verification) and read only email and its verification.
      extraScopes: [OAuthScope.COGNITO_ADMIN],
      readAttributes: new ClientAttributes().withStandardAttributes({ email: true, emailVerified: true }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true })
    });

    this.clientWebClient = this.addBrowserClient(this.userPool, "ClientWebClient", {
      clientName: resourceName(config, "client-web"),
      callbackUrls: config.cognitoCallbackUrls.clientWeb,
      logoutUrls: config.cognitoLogoutUrls.clientWeb,
      // AdminInitiateAuth needs IAM credentials, so browsers cannot use this flow; the smoke test can.
      adminUserPassword: config.featureFlags.enableSmokeTestSignIn === true,
      // The members' own sign-in screen calls USER_AUTH from the browser (ADR-0028); the console stays on the Hosted UI.
      userAuth: true,
      // Tokens from USER_AUTH carry the user-admin scope (docs/36 F-7), so this client may write only email (a change
      // needs verification) and read only email and its verification, like admin-web.
      readAttributes: new ClientAttributes().withStandardAttributes({ email: true, emailVerified: true }),
      writeAttributes: new ClientAttributes().withStandardAttributes({ email: true })
    });

    // Read by tools/scripts/smoke-test.mjs from cdk-outputs.json. Ids, not secrets.
    new CfnOutput(this, "UserPoolId", { value: this.userPool.userPoolId });
    new CfnOutput(this, "ClientWebClientId", { value: this.clientWebClient.userPoolClientId });
    // Read by the deploy workflow to build the web apps (ADR-0027).
    new CfnOutput(this, "AdminWebClientId", { value: this.adminWebClient.userPoolClientId });
    if (config.featureFlags.enableSmokeTestSignIn) {
      new CfnOutput(this, "SmokeTestParameterPath", { value: smokeTestParameterPath(config) });
    }

    this.operatorPool = new UserPool(this, "OperatorPool", {
      userPoolName: resourceName(config, "operators"),
      selfSignUpEnabled: false,
      signInAliases: { email: true, username: false },
      autoVerify: { email: true },
      // A changed email takes effect only after the user verifies it (#124); until then they sign in with the old one.
      keepOriginal: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true }
      },
      passwordPolicy: {
        minLength: 14,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: Duration.days(1)
      },
      mfa: config.operatorMfa === "required" ? Mfa.REQUIRED : Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      deletionProtection: config.enableDeletionProtection,
      removalPolicy: poolRemovalPolicy
    });

    this.operatorPool.addDomain("OperatorDomain", {
      cognitoDomain: { domainPrefix: `tempo-${config.environmentName}-ops-${config.accountId}` }
    });

    this.platformAdminWebClient = this.addBrowserClient(this.operatorPool, "OperatorPlatformAdminWebClient", {
      clientName: resourceName(config, "operators-platform-admin-web"),
      callbackUrls: config.cognitoCallbackUrls.platformAdminWeb,
      logoutUrls: config.cognitoLogoutUrls.platformAdminWeb,
      accessTokenValidity: Duration.minutes(15),
      refreshTokenValidity: Duration.hours(12)
    });

    applyStandardTags(this, config, "identity", "Confidential");
  }

  /**
   * #97 option B (board #651 EV-4): the dev repo is public, so a stranger could sign up and keep Neon awake. A
   * pre-sign-up trigger refuses every self sign-up whose address is not on the SSM list; admin-created users pass.
   * $0: Lambda free tier, a log group with the usual retention, no alarm and no metric.
   */
  private addSignUpAllowList(config: TempoEnvironmentConfig): void {
    const functionName = resourceName(config, "sign-up-allow-list");
    const parameterName = signUpAllowListParameterName(config);
    const logGroup = createLogGroup(this, "SignUpAllowListLogGroup", config, { logGroupName: `/aws/lambda/${functionName}` });
    const trigger = new LambdaFunction(this, "SignUpAllowListFunction", {
      functionName,
      description: "Dev pre-sign-up trigger: self sign-up only for addresses on the SSM allow list (#97)",
      runtime: Runtime.NODEJS_24_X,
      architecture: Architecture.ARM_64,
      memorySize: 128,
      // Cognito waits five seconds for a trigger.
      timeout: Duration.seconds(5),
      loggingFormat: LoggingFormat.JSON,
      logGroup,
      handler: "index.handler",
      code: Code.fromAsset(path.join(__dirname, "../../lambda/sign-up-allow-list"), { exclude: ["*.d.ts"] }),
      environment: { ALLOW_LIST_PARAMETER: parameterName }
    });
    StringParameter.fromStringParameterName(this, "SignUpAllowList", parameterName).grantRead(trigger);
    // The pool's only trigger: packages/api-client/src/auth/cognitoSignIn.ts reads any UserLambdaValidationException
    // as a refused sign-up (#678). A second trigger can throw it on sign-in too: change that mapping with it.
    this.userPool.addTrigger(UserPoolOperation.PRE_SIGN_UP, trigger);
  }

  private addBrowserClient(
    userPool: UserPool,
    id: string,
    props: {
      clientName: string;
      callbackUrls: readonly string[];
      logoutUrls: readonly string[];
      accessTokenValidity?: Duration;
      refreshTokenValidity?: Duration;
      adminUserPassword?: boolean;
      userAuth?: boolean;
      extraScopes?: readonly OAuthScope[];
      readAttributes?: ClientAttributes;
      writeAttributes?: ClientAttributes;
    }
  ): UserPoolClient {
    return new UserPoolClient(this, id, {
      userPool,
      userPoolClientName: props.clientName,
      // Browser-based public clients never receive a client secret.
      generateSecret: false,
      // The console signs in only through the Hosted UI (authorization code), so no password or SRP flow is open to
      // its browser (#124). The members app may also use choice-based sign-in (`userAuth`, ADR-0028). Refresh stays;
      // the admin-only password flow is for the dev smoke test.
      authFlows: { userSrp: false, adminUserPassword: props.adminUserPassword ?? false, user: props.userAuth ?? false },
      preventUserExistenceErrors: true,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE, ...(props.extraScopes ?? [])],
        callbackUrls: [...props.callbackUrls],
        logoutUrls: [...props.logoutUrls]
      },
      readAttributes: props.readAttributes,
      writeAttributes: props.writeAttributes,
      accessTokenValidity: props.accessTokenValidity ?? Duration.hours(1),
      idTokenValidity: props.accessTokenValidity ?? Duration.hours(1),
      refreshTokenValidity: props.refreshTokenValidity ?? Duration.days(30)
    });
  }
}
