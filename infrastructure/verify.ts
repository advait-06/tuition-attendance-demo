import { App } from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { TuitionStack } from "./stack.js";
const require = createRequire(import.meta.url);
for (const name of ["lambda", "operator"])
  assert.equal(
    typeof require("./.assets/" + name + "/index.js").handler,
    "function",
  );
assert.ok(
  !readFileSync(".assets/lambda/index.js", "utf8").includes(
    "CREATE ROLE tuition_api",
  ),
);
for (const tier of ["pilot", "production"] as const) {
  const prod = tier === "production";
  const app = new App({
    analyticsReporting: false,
    outdir: "cdk.out-" + tier,
    context: { "@aws-cdk/aws-ec2:restrictDefaultSecurityGroup": false },
  });
  const stack = new TuitionStack(app, tier);
  const template = Template.fromStack(stack);
  const resources = (type: string) =>
    Object.values(template.findResources("AWS::" + type)).map(
      (r) => r.Properties,
    );
  template.resourceCountIs("AWS::EC2::NatGateway", prod ? 2 : 1);
  template.resourceCountIs("AWS::RDS::DBProxy", prod ? 1 : 0);
  template.resourceCountIs("AWS::KMS::Key", 1);
  template.resourceCountIs("AWS::SecretsManager::Secret", 4);
  template.resourceCountIs("AWS::CloudWatch::Alarm", 5);
  for (const resource of Object.values(
    template.findResources("AWS::SecretsManager::Secret"),
  ))
    assert.equal(resource.DeletionPolicy, "Retain");
  template.hasResourceProperties("AWS::RDS::DBInstance", {
    BackupRetentionPeriod: 35,
    MultiAZ: prod,
    StorageEncrypted: true,
    PubliclyAccessible: false,
    DeletionProtection: true,
    DeleteAutomatedBackups: false,
  });
  template.hasResourceProperties("AWS::Cognito::UserPool", {
    MfaConfiguration: "ON",
    AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
  });
  template.hasResourceProperties("AWS::Cognito::UserPoolClient", {
    GenerateSecret: false,
    AllowedOAuthFlows: ["code"],
  });
  template.hasResourceProperties("AWS::S3::Bucket", {
    BucketEncryption: {},
    PublicAccessBlockConfiguration: {
      BlockPublicAcls: true,
      BlockPublicPolicy: true,
      IgnorePublicAcls: true,
      RestrictPublicBuckets: true,
    },
  });
  if (prod)
    template.hasResourceProperties("AWS::RDS::DBProxy", { RequireTLS: true });
  const ingress = resources("EC2::SecurityGroupIngress");
  assert.ok(ingress.length >= 2);
  for (const rule of ingress) {
    assert.ok(
      rule.FromPort === 5432 ||
        rule.FromPort?.["Fn::GetAtt"]?.[1] === "Endpoint.Port",
    );
    assert.deepEqual(rule.FromPort, rule.ToPort);
    assert.ok(rule.SourceSecurityGroupId);
    assert.ok(!rule.CidrIp);
  }
  assert.equal(
    ingress.some(
      (rule) =>
        JSON.stringify(rule.GroupId).includes("DatabaseSecurity") &&
        JSON.stringify(rule.SourceSecurityGroupId).includes("ApiSecurity"),
    ),
    !prod,
  );
  const routes = resources("ApiGatewayV2::Route");
  assert.equal(
    routes.find((r) => r.RouteKey === "ANY /api/v1/{proxy+}").AuthorizationType,
    "JWT",
  );
  assert.deepEqual(
    routes
      .filter((r) => r.AuthorizationType === "NONE")
      .map((r) => r.RouteKey)
      .sort(),
    [
      "GET /api/v1/kiosks/me",
      "GET /health",
      "POST /api/v1/kiosks/pair",
      "POST /api/v1/kiosks/scan",
    ],
  );
  for (const p of resources("Lambda::Permission")) {
    assert.equal(p.Principal, "apigateway.amazonaws.com");
    assert.ok(!JSON.stringify(p.SourceArn).includes("{proxy+}"));
    assert.ok(JSON.stringify(p.SourceArn).includes("Gateway"));
    assert.ok(!JSON.stringify(p.FunctionName).includes("Operator"));
  }
  const functions = resources("Lambda::Function");
  assert.equal(functions.length, 2);
  const api = functions.find((f) => f.Environment.Variables.BIOMETRIC_SECRET);
  assert.equal(api.Environment.Variables.USE_PROXY, prod ? "yes" : "no");
  assert.ok(!api.Environment.Variables.OWNER_SECRET);
  for (const policy of resources("IAM::Policy")) {
    if (JSON.stringify(policy.Roles).includes("ApiServiceRole"))
      assert.ok(
        !JSON.stringify(policy.PolicyDocument).match(
          /DatabaseSecret|OwnerCredential/,
        ),
      );
  }
  const output = JSON.stringify(template.toJSON().Outputs);
  assert.ok(!output.includes("Password") && !output.includes("Secret"));
  console.log(
    tier,
    "validated",
    Object.keys(template.toJSON().Resources).length,
    "resources",
  );
}
