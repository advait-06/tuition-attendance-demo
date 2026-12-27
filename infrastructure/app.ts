import { App } from "aws-cdk-lib";
import { TuitionStack } from "./stack.js";
const app = new App({ analyticsReporting: false });
const tier = app.node.tryGetContext("tier") ?? "pilot";
if (!["pilot", "production"].includes(tier))
  throw Error("Choose pilot or production");
new TuitionStack(app, tier);
app.synth();
