# Mumbai backend cost model

Planning snapshot • 27 December 2026 • USD before tax • 730 hours per month

**Pilot $87.80 / ₹8,151**   ·   **Production $286.46 / ₹26,593**

These are separate stack estimates. Running both bills both. No AWS account
or billing data was accessed. The [Reserve Bank of India](https://www.rbi.org.in/)
showed ₹92.8311 per dollar on 24 December 2026. Actual conversion and tax vary.
Recalculate with `node costs.mjs`, or set INR_PER_USD. The script uses unrounded
line items, so displayed cents may differ slightly from the total.

| Monthly item | Pilot USD | Production USD | Rate and source |
|---|---:|---:|---|
| Database | 30.66 | 121.91 | [$0.042/h Single-AZ t4g.small or $0.167/h Multi-AZ t4g.medium](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/ap-south-1/index.csv) |
| gp3 capacity | 2.62 | 13.10 | [20 GB × $0.131 or 50 GB × $0.262](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/ap-south-1/index.csv) |
| Backup overage | 0.48 | 2.38 | [5 or 25 additional GB-months at $0.095](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/ap-south-1/index.csv) |
| RDS Proxy | 0 | 24.82 | [2 vCPUs × $0.017/h](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261218175724/ap-south-1/index.csv) |
| NAT gateways | 40.94 | 82.04 | [1 or 2 gateways at $0.056/h plus 1 or 5 GB processed at $0.056/GB](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/20261224172308/ap-south-1/index.csv) |
| Public IPv4 for NAT | 3.65 | 7.30 | [1 or 2 addresses at $0.005/h](https://aws.amazon.com/vpc/pricing/) |
| Lambda compute | 3.33 | 16.67 | [1 GiB × 0.2 s × 1M or 5M invocations at $0.0000166667 per GB-second](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSLambda/20261210235912/ap-south-1/index.csv) |
| API and Lambda requests | 1.25 | 6.25 | [HTTP API $1.05/M](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonApiGateway/20261210175445/ap-south-1/index.csv) plus [Lambda $0.20/M](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSLambda/20261210235912/ap-south-1/index.csv) |
| Secrets Manager | 2.28 | 4.98 | [4 secrets at $0.40, 135k or 675k reads at $0.05 per 10k](https://aws.amazon.com/secrets-manager/pricing/) |
| KMS | 1.41 | 3.03 | [One $1 key, assumed one $0.03/10k operation per secret read](https://aws.amazon.com/kms/pricing/) |
| CloudWatch | 1.20 | 4.00 | [5 standard alarms at $0.10 plus 1 or 5 GB logging at $0.67 ingestion and $0.03 storage](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonCloudWatch/20261217171758/ap-south-1/index.csv) |

## How to interpret this

The pilot spends about $44.59 each month on NAT and its public address.
The API uses outbound HTTPS for Cognito public signing keys and Secrets Manager.
Removing NAT without another route would break authentication or cold starts.
Production adds a NAT per AZ, database failover and proxy connection pooling.
[Lambda private networking guidance](https://docs.aws.amazon.com/lambda/latest/dg/configuration-vpc-internet.html).

Assume 10 pilot or 100 production direct staff accounts with an available
[Cognito Essentials allowance](https://aws.amazon.com/cognito/pricing/).
Students do not sign in. If the allowance is exhausted, add $0.015 per billable
direct MAU at the illustrated tier. No promotional credits or Lambda free tier
were subtracted. Operator invocations are infrequent and included in the workload
allowance. KMS rotations and additional service calls can change charges.

A dashboard making six calls every 15 seconds for four hours on 26 days
generates about 149,760 requests. A kiosk checking authorization every five
seconds during the same period adds about 74,880 before scans. Re-measure
traffic, response sizes, peak concurrency and biometric processing time in
staging. Billing units for large requests and CORS traffic may increase totals.

Excluded from the incremental model are the existing [Amplify hosting plan](https://aws.amazon.com/amplify/pricing/),
taxes, support, internet and cross-AZ transfer, custom domains, messaging,
burstable CPU credits, storage growth, actual backup usage beyond the assumptions,
restore drills, additional log retention, CDK bootstrap assets, optional security
services and S3 objects or requests. The recovery bucket starts empty.
These are **planning estimates, not billing caps**. Review a budget and alert
recipient before any account action. Stopping traffic does not stop fixed charges.
