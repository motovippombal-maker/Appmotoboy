import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cloudflareRoot, cloudflareBuildEnvironment, cloudflareOutputConfig, cloudflareManifestPath, cloudflareBuildManifest, validateCloudflareDeployment } from "./cloudflare-config.mjs";

// Keep tool state local without bringing Sites auth or deployment hooks along.
process.env.CLOUDFLARE_CF_FETCH_ENABLED ||= "false";
process.env.WRANGLER_SEND_METRICS ||= "false";
process.env.WRANGLER_WRITE_LOGS ||= "false";
process.env.WRANGLER_LOG_PATH ||= path.join(cloudflareRoot, ".wrangler/cloudflare/logs");
process.env.WRANGLER_REGISTRY_PATH ||= path.join(cloudflareRoot, ".wrangler/cloudflare/dev-registry");
process.env.MINIFLARE_REGISTRY_PATH ||= path.join(cloudflareRoot, ".wrangler/cloudflare/registry");

const [command, ...args] = process.argv.slice(2);
const allowed = new Set(["--dry-run", "--skip-build"]);
if (!["build", "check", "deploy"].includes(command) || args.some((arg) => !allowed.has(arg))) throw new Error("Uso: cloudflare.mjs build|check|deploy [--dry-run] [--skip-build].");
if (command !== "deploy" && args.length) throw new Error("As opções só se aplicam a deploy.");
process.env.CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV = "false";
process.env.CLOUDFLARE_INCLUDE_PROCESS_ENV = "false";
const expected = cloudflareBuildEnvironment();
// The production Worker is the top-level config, not a named Wrangler env.
if (process.env.CLOUDFLARE_ENV === "production") delete process.env.CLOUDFLARE_ENV;

async function build() {
  // Vite builds the three environments without the CLI's dependency upgrades,
  // prerender pass, deployment, database commands or Sites package hooks.
  const { createBuilder } = await import("vite");
  const output = path.resolve(cloudflareRoot, "dist");
  if (output !== path.join(cloudflareRoot, "dist")) throw new Error("Diretório de build inesperado.");
  rmSync(output, { recursive: true, force: true });
  const builder = await createBuilder({ root: cloudflareRoot, configFile: path.join(cloudflareRoot, "vite.cloudflare.config.ts"), mode: "production", logLevel: "warn" });
  if (builder.config.plugins.some((plugin) => plugin.name === "sites")) throw new Error("O build de produção não pode carregar o plugin Sites.");
  await builder.buildApp();
  if (!existsSync(cloudflareOutputConfig)) throw new Error("O build não gerou a configuração de Worker esperada.");
  // Stamp only the copied asset; do not dirty public/sw.js while packaging.
  const serviceWorker = path.join(cloudflareRoot, "dist/client/sw.js");
  const { randomUUID } = await import("node:crypto");
  const revision = randomUUID().replaceAll("-", "").slice(0, 12);
  const content = readFileSync(serviceWorker, "utf8");
  const stamped = content.replace(/^const SW_BUILD_ID = "[^"]+";$/m, `const SW_BUILD_ID = "${revision}";`);
  if (stamped === content) throw new Error("Marcador do service worker não encontrado no pacote.");
  writeFileSync(serviceWorker, stamped);
  const config = JSON.parse(readFileSync(cloudflareOutputConfig, "utf8"));
  writeFileSync(cloudflareManifestPath, JSON.stringify(cloudflareBuildManifest(config), null, 2) + "\n");
  validateCloudflareDeployment(expected);
  console.log(`Worker ${expected.name} empacotado (${expected.target}); nenhuma publicação executada.`);
}

if (command === "build" || command === "deploy" && !args.includes("--skip-build")) await build();
if (command === "check") {
  validateCloudflareDeployment(expected);
  console.log(`Pacote de ${expected.name}: configuração, entrada e origem conferidas.`);
}
if (command === "deploy") {
  validateCloudflareDeployment(expected);
  const cli = fileURLToPath(new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url));
  const dryRun = args.includes("--dry-run");
  const secretsFile = !dryRun && process.env.MOTO_WORKER_SECRETS_FILE?.trim();
  if (secretsFile && !existsSync(secretsFile)) throw new Error("MOTO_WORKER_SECRETS_FILE não aponta para um arquivo existente.");
  const result = spawnSync(process.execPath, [cli, "deploy", "--config", cloudflareOutputConfig,
    ...(dryRun ? ["--dry-run", "--outdir", path.join(cloudflareRoot, "work/cloudflare-dry-run")] : []),
    ...(secretsFile ? ["--secrets-file", secretsFile] : [])], { cwd: cloudflareRoot, stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
