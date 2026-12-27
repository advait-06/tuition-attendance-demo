import { build } from "esbuild";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
const certificates = (await readFile("ap-south-1-bundle.pem", "utf8")).match(
  /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
);
if (
  !certificates?.length ||
  certificates.some((p) => !new X509Certificate(p).ca)
)
  throw Error("Invalid RDS CA bundle");
for (const name of ["lambda", "operator"]) {
  const dir = ".assets/" + name;
  await rm(dir, { force: true, recursive: true });
  await mkdir(dir, { recursive: true });
  await build({
    entryPoints: ["../backend/src/" + name + ".ts"],
    outfile: dir + "/index.js",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node24",
    external: ["pg-native"],
    legalComments: "eof",
  });
  await cp("ap-south-1-bundle.pem", dir + "/ap-south-1-bundle.pem");
  if (name === "operator")
    await cp("../backend/migrations", dir + "/migrations", { recursive: true });
  await writeFile(dir + "/package.json", '{"type":"commonjs"}');
}
