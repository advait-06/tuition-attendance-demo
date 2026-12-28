// Resolve from operator configuration only. Never infer the origin from a request.
export const productionOrigin = "https://tuition-attendance-demo.amplify.app";
export const previewOrigin =
  "https://preview-4qpw--tuition-attendance-demo.amplify.app";
export function staffOrigin(mode?: string) {
  if (mode === "totp-production") return productionOrigin;
  if (mode === "totp") return previewOrigin;
  if (mode) throw Error("Unknown staff deployment");
  return null;
}
