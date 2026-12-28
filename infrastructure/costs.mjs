// Illustrative incremental backend spending, before tax. See COSTS.md.
const fx = Number(process.env.INR_PER_USD || 92.8311);
if (!Number.isFinite(fx) || fx <= 0) throw Error("Invalid INR_PER_USD");
const hours = 730;
for (const [
  name,
  dbHour,
  storage,
  storageRate,
  nat,
  proxyVcpu,
  million,
  natGB,
  billedBackupGB,
  logsGB,
  secretCalls,
] of [
  ["Micro simulation only", 0.021, 20, 0.131, 1, 0, 1, 1, 5, 1, 135000],
  ["Pilot", 0.042, 20, 0.131, 1, 0, 1, 1, 5, 1, 135000],
  ["Production", 0.167, 50, 0.262, 2, 2, 5, 5, 25, 5, 675000],
]) {
  const rows = {
    PostgreSQL: hours * dbHour,
    Storage: storage * storageRate,
    Backups: billedBackupGB * 0.095,
    Proxy: proxyVcpu * hours * 0.017,
    NAT: hours * nat * 0.056 + natGB * 0.056,
    IPv4: hours * nat * 0.005,
    Compute: million * 1e6 * 1 * 0.2 * 0.0000166667,
    Requests: million * (1.05 + 0.2),
    Secrets: 4 * 0.4 + (secretCalls * 0.05) / 10000,
    KMS: 1 + (secretCalls * 0.03) / 10000,
    CloudWatch: 5 * 0.1 + logsGB * (0.67 + 0.03),
  };
  const total = Object.values(rows).reduce((a, b) => a + b, 0);
  console.log(name, "USD", total.toFixed(2), "INR", (total * fx).toFixed(0));
  for (const [label, value] of Object.entries(rows))
    console.log(label, value.toFixed(2));
}
