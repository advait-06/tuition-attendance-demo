// Offline planning model. See PHASE_9B.md for assumptions and AWS sources.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (name) =>
  readFileSync(new URL("../" + name, import.meta.url), "utf8");
assert.match(read("shared.js"), /refresh\(true\);\s*}, 15000\)/);
assert.match(read("kiosk.js"), /Date.now\(\) - verified > 5000/);
function estimate(hours, days, pairs) {
  // All institutes use the same backend during the same continuous daily window.
  const awake = days * (hours + 5 / 60);
  const requests = hours * days * pairs * ((6 * 3600) / 15 + 3600 / 5);
  // 19 unchanged checks followed by one full reconciliation every five minutes.
  const idleRequests = hours * days * pairs * (25 * 12 + 3600 / 5);
  const min = awake * 0.5;
  return {
    hours,
    days,
    pairs,
    requests,
    idleRequests,
    overviewBefore: hours * days * pairs * (4 * 240 + 720),
    overviewIdle: hours * days * pairs * (23 * 12 + 720),
    minimumBCUh: +min.toFixed(2),
    peakRateBCUh: +awake.toFixed(2),
    exceedsEvenAtMinimum: min > 100,
    cpuMsPerRequestIfAllProxied: +((5 * 3600000) / requests).toFixed(2),
  };
}
assert.equal(estimate(4, 26, 1).idleRequests, 106080);
assert.equal(estimate(4, 26, 1).requests, 224640);
assert.equal(estimate(4, 26, 5).minimumBCUh, estimate(4, 26, 1).minimumBCUh);
assert.equal(estimate(8, 26, 1).exceedsEvenAtMinimum, true);
const args = process.argv.slice(2).map(Number);
if (
  args.length &&
  !(
    args.length === 3 &&
    args.every(Number.isFinite) &&
    args[0] > 0 &&
    args[0] <= 23.9 &&
    Number.isInteger(args[1]) &&
    args[1] >= 1 &&
    args[1] <= 31 &&
    Number.isSafeInteger(args[2]) &&
    args[2] > 0
  )
)
  throw Error(
    "Expected daily hours (0–23.9), operating days (1–31), simultaneous dashboard/kiosk pairs (integer >=1)",
  );
console.table(
  (args.length
    ? [args]
    : [
        [2, 26, 1],
        [4, 26, 1],
        [4, 26, 5],
        [8, 26, 1],
      ]
  ).map((row) => estimate(...row)),
);
