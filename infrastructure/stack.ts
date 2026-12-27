import {
  App,
  Stack,
  Duration,
  RemovalPolicy,
  CfnParameter,
  CfnOutput,
  Tags,
  aws_ec2 as ec2,
  aws_rds as rds,
  aws_kms as kms,
  aws_secretsmanager as sm,
  aws_lambda as fn,
  aws_logs as logs,
  aws_cloudwatch as cw,
  aws_cloudwatch_actions as actions,
  aws_sns as sns,
  aws_cognito as auth,
  aws_apigatewayv2 as http,
  aws_s3 as s3,
} from "aws-cdk-lib";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import { HttpJwtAuthorizer } from "aws-cdk-lib/aws-apigatewayv2-authorizers";

export class TuitionStack extends Stack {
  constructor(app: App, tier: "pilot" | "production") {
    const prod = tier === "production";
    super(app, "Classroom-" + tier, {
      env: { region: "ap-south-1" },
      terminationProtection: true,
      analyticsReporting: false,
    });
    Tags.of(this).add("Application", "classroom");
    Tags.of(this).add("Environment", tier);
    const origin = new CfnParameter(this, "FrontendOrigin", {
      type: "String",
      allowedPattern: "^https://[a-z0-9-]+(\\.[a-z0-9-]+)+$",
      description: "Exact trusted Amplify HTTPS origin without trailing slash",
    }).valueAsString;
    const vpc = new ec2.Vpc(this, "Network", {
      maxAzs: 2,
      natGateways: prod ? 2 : 1,
      ipAddresses: ec2.IpAddresses.cidr("10.72.0.0/16"),
      subnetConfiguration: [
        { name: "egress", subnetType: ec2.SubnetType.PUBLIC, cidrMask: 24 },
        {
          name: "app",
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 24,
        },
        {
          name: "data",
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });
    const appSubnets = { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      dataSubnets = { subnetType: ec2.SubnetType.PRIVATE_ISOLATED };
    const sg = (id: string) =>
      new ec2.SecurityGroup(this, id, { vpc, allowAllOutbound: false });
    const apiSG = sg("ApiSecurity"),
      operatorSG = sg("OperatorSecurity"),
      dbSG = sg("DatabaseSecurity");
    for (const group of [apiSG, operatorSG])
      group.addEgressRule(
        ec2.Peer.anyIpv4(),
        ec2.Port.tcp(443),
        "Cognito JWKS and Secrets Manager",
      );
    const key = new kms.Key(this, "DataKey", {
      enableKeyRotation: true,
      removalPolicy: RemovalPolicy.RETAIN,
      pendingWindow: Duration.days(30),
    });
    const secret = (id: string, length: number, username?: string) =>
      new sm.Secret(this, id, {
        encryptionKey: key,
        removalPolicy: RemovalPolicy.RETAIN,
        generateSecretString: {
          passwordLength: length,
          excludePunctuation: true,
          ...(username
            ? {
                secretStringTemplate: JSON.stringify({ username }),
                generateStringKey: "password",
              }
            : {}),
        },
      });
    const owner = secret("OwnerCredential", 40, "tuition_owner");
    const runtime = secret("RuntimeCredential", 40, "tuition_api"),
      face = secret("TemplateKey", 32),
      preview = secret("PreviewKey", 48);
    const database = new rds.DatabaseInstance(this, "Database", {
      engine: rds.DatabaseInstanceEngine.postgres({
        version: rds.PostgresEngineVersion.VER_17,
      }),
      port: 5432,
      databaseName: "tuition",
      credentials: rds.Credentials.fromSecret(owner, "tuition_owner"),
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T4G,
        prod ? ec2.InstanceSize.MEDIUM : ec2.InstanceSize.SMALL,
      ),
      vpc,
      vpcSubnets: dataSubnets,
      securityGroups: [dbSG],
      publiclyAccessible: false,
      multiAz: prod,
      storageEncrypted: true,
      storageEncryptionKey: key,
      allocatedStorage: prod ? 50 : 20,
      maxAllocatedStorage: prod ? 250 : 100,
      storageType: rds.StorageType.GP3,
      backupRetention: Duration.days(35),
      preferredBackupWindow: "19:00-19:30",
      preferredMaintenanceWindow: "sun:20:00-sun:20:30",
      autoMinorVersionUpgrade: true,
      allowMajorVersionUpgrade: false,
      copyTagsToSnapshot: true,
      deleteAutomatedBackups: false,
      deletionProtection: true,
      removalPolicy: RemovalPolicy.SNAPSHOT,
      parameters: {
        "rds.force_ssl": "1",
        log_statement: "none",
        log_min_error_statement: "panic",
      },
    });

    const port = ec2.Port.tcp(5432);
    operatorSG.connections.allowTo(dbSG, port);
    let host = database.dbInstanceEndpointAddress;
    if (prod) {
      const proxySG = sg("ProxySecurity");
      const proxy = database.addProxy("ConnectionPool", {
        dbProxyName: "classroom-production",
        vpc,
        vpcSubnets: dataSubnets,
        securityGroups: [proxySG],
        secrets: [runtime],
        requireTLS: true,
        iamAuth: false,
        debugLogging: false,
        maxConnectionsPercent: 70,
        borrowTimeout: Duration.seconds(5),
      });
      apiSG.connections.allowTo(proxySG, port);
      host = proxy.endpoint;
    } else apiSG.connections.allowTo(dbSG, port);
    const users = new auth.UserPool(this, "Users", {
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      mfa: auth.Mfa.REQUIRED,
      mfaSecondFactor: { otp: true, sms: false },
      featurePlan: auth.FeaturePlan.ESSENTIALS,
      accountRecovery: auth.AccountRecovery.EMAIL_ONLY,
      standardAttributes: { email: { required: true, mutable: true } },
      deletionProtection: true,
      removalPolicy: RemovalPolicy.RETAIN,
      passwordPolicy: {
        minLength: 14,
        requireDigits: true,
        requireSymbols: true,
        requireUppercase: true,
        requireLowercase: true,
      },
    });
    const domain = users.addDomain("Hosted", {
      cognitoDomain: { domainPrefix: "classroom-" + tier + "-" + this.account },
    });
    const client = users.addClient("Browser", {
      generateSecret: false,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      accessTokenValidity: Duration.minutes(60),
      idTokenValidity: Duration.minutes(60),
      refreshTokenValidity: Duration.days(1),
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [auth.OAuthScope.OPENID, auth.OAuthScope.EMAIL],
        callbackUrls: [origin + "/login/"],
        logoutUrls: [origin + "/login/"],
      },
    });
    const group = (id: string) =>
      new logs.LogGroup(this, id, {
        retention: logs.RetentionDays.ONE_MONTH,
        removalPolicy: RemovalPolicy.RETAIN,
      });
    const common = {
      runtime: fn.Runtime.NODEJS_24_X,
      vpc,
      vpcSubnets: appSubnets,
      handler: "index.handler",
      memorySize: 1024,
      architecture: fn.Architecture.X86_64,
    };
    const api = new fn.Function(this, "Api", {
      ...common,
      code: fn.Code.fromAsset(".assets/lambda"),
      logGroup: group("ApiLogs"),
      securityGroups: [apiSG],
      timeout: Duration.seconds(28),
      reservedConcurrentExecutions: prod ? 25 : 5,
      environment: {
        DB_HOST: host,
        USE_PROXY: prod ? "yes" : "no",
        RUNTIME_SECRET: runtime.secretArn,
        BIOMETRIC_SECRET: face.secretArn,
        PREVIEW_SECRET: preview.secretArn,
        COGNITO_USER_POOL_ID: users.userPoolId,
        COGNITO_CLIENT_ID: client.userPoolClientId,
      },
    });
    for (const s of [runtime, face, preview]) s.grantRead(api);
    const operator = new fn.Function(this, "Operator", {
      ...common,
      code: fn.Code.fromAsset(".assets/operator"),
      logGroup: group("SetupLogs"),
      securityGroups: [operatorSG],
      timeout: Duration.minutes(3),
      reservedConcurrentExecutions: 1,
      environment: {
        DB_HOST: database.dbInstanceEndpointAddress,
        OWNER_SECRET: owner.secretArn,
        RUNTIME_SECRET: runtime.secretArn,
      },
    });
    owner.grantRead(operator);
    runtime.grantRead(operator);
    const gateway = new http.HttpApi(this, "Gateway", {
      createDefaultStage: false,
      corsPreflight: {
        allowOrigins: [origin],
        allowMethods: [
          http.CorsHttpMethod.GET,
          http.CorsHttpMethod.POST,
          http.CorsHttpMethod.DELETE,
          http.CorsHttpMethod.PATCH,
          http.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ["authorization", "content-type", "x-institute-id"],
        maxAge: Duration.minutes(10),
      },
    });
    const jwt = new HttpJwtAuthorizer("Staff", users.userPoolProviderUrl, {
      jwtAudience: [client.userPoolClientId],
    });
    const integration = new HttpLambdaIntegration("ApiEvent", api, {
      timeout: Duration.seconds(29),
      scopePermissionToRoute: false,
    });
    gateway.addRoutes({
      path: "/api/v1/{proxy+}",
      methods: [http.HttpMethod.ANY],
      integration,
      authorizer: jwt,
      authorizationScopes: ["openid"],
    });
    for (const path of [
      "/health",
      "/api/v1/kiosks/pair",
      "/api/v1/kiosks/me",
      "/api/v1/kiosks/scan",
    ]) {
      gateway.addRoutes({
        path,
        methods: [
          path === "/health" || path.endsWith("/me")
            ? http.HttpMethod.GET
            : http.HttpMethod.POST,
        ],
        integration,
      });
    }
    const access = group("AccessLogs");
    new http.CfnStage(this, "Live", {
      apiId: gateway.apiId,
      stageName: "$default",
      autoDeploy: true,
      defaultRouteSettings: {
        throttlingRateLimit: prod ? 100 : 15,
        throttlingBurstLimit: prod ? 150 : 30,
      },
      accessLogSettings: {
        destinationArn: access.logGroupArn,
        format: JSON.stringify({
          requestId: "$context.requestId",
          status: "$context.status",
          route: "$context.routeKey",
          latency: "$context.responseLatency",
        }),
      },
    });
    const bucket = new s3.Bucket(this, "Recovery", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: key,
      bucketKeyEnabled: true,
      versioned: true,
      removalPolicy: RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          expiration: Duration.days(30),
          noncurrentVersionExpiration: Duration.days(7),
          abortIncompleteMultipartUploadAfter: Duration.days(1),
        },
      ],
    });
    const topic = new sns.Topic(this, "Alerts", { enforceSSL: true });
    const alarm = (
      name: string,
      metric: cw.IMetric,
      threshold: number,
      low = false,
    ) => {
      const a = new cw.Alarm(this, name, {
        metric,
        threshold,
        evaluationPeriods: 2,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
        comparisonOperator: low
          ? cw.ComparisonOperator.LESS_THAN_THRESHOLD
          : cw.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
      });
      a.addAlarmAction(new actions.SnsAction(topic));
    };
    alarm("ServerErrors", gateway.metricServerError({ statistic: "Sum" }), 1);
    alarm("FunctionErrors", api.metricErrors(), 1);
    alarm("Throttled", api.metricThrottles(), 1);
    alarm("CpuHigh", database.metricCPUUtilization(), 80);
    alarm("StorageLow", database.metricFreeStorageSpace(), 5 * 1024 ** 3, true);
    for (const [id, value] of Object.entries({
      ApiOrigin: gateway.apiEndpoint,
      UserPool: users.userPoolId,
      ClientId: client.userPoolClientId,
      CognitoDomain: domain.baseUrl(),
      DatabaseId: database.instanceIdentifier,
      OperatorName: operator.functionName,
      ApiName: api.functionName,
      AlertTopic: topic.topicArn,
      RecoveryBucket: bucket.bucketName,
    }))
      new CfnOutput(this, id, { value });
  }
}
