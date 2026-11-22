import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parsePublicSiteUrl, parseSupabaseUrl } from "../lib/config/public-site-url.mjs";
import { marketplaceOperationEnvironment } from "../lib/config/marketplace-operation-mode.mjs";

export const cloudflareRoot = fileURLToPath(new URL("../", import.meta.url));
export const cloudflareOutputConfig = path.join(cloudflareRoot, "dist/server/wrangler.json");
export const cloudflareManifestPath = path.join(cloudflareRoot, "dist/cloudflare-deployment.json");
const publicNames = ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY"];
const runtimeNames = ["ROUTING_BASE_URL", "PIX_PROVIDER", "VAPID_SUBJECT"];
const required = (env, name) => {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Configure ${name} antes do build Cloudflare.`);
  return value;
};
const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

export function validateSupabasePublicKey(value) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return;
  try {
    const parts = value.split(".");
    if (parts.length === 3 && parts.every(Boolean) && JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")).role === "anon") return;
  } catch { /* Only a publishable key or the legacy anon role may reach clients. */ }
  throw new Error("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY deve ser sb_publishable_ ou JWT legado com role anon; chaves secret/service_role são proibidas no cliente.");
}

/** @param {Record<string,string|undefined>} [env] */
export function cloudflareBuildEnvironment(env = process.env) {
  const selected = env.CLOUDFLARE_ENV?.trim() || "production";
  if (!["production", "preview"].includes(selected)) throw new Error("CLOUDFLARE_ENV deve ser production ou preview.");
  if (selected === "production" && env.WORKERS_CI === "1" && env.WORKERS_CI_BRANCH !== "main") {
    throw new Error("Produção nos Workers Builds só pode executar a partir da branch main.");
  }
  const vars = Object.fromEntries([...publicNames, ...runtimeNames].filter((name) => env[name]?.trim()).map((name) => [name, env[name].trim()]));
  vars.MOTO_DEPLOYMENT_TARGET = selected;
  vars.NEXT_PUBLIC_SITE_URL = parsePublicSiteUrl(required(env, "NEXT_PUBLIC_SITE_URL"), { required: true });
  vars.NEXT_PUBLIC_SUPABASE_URL = parseSupabaseUrl(required(env, "NEXT_PUBLIC_SUPABASE_URL"));
  validateSupabasePublicKey(required(env, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"));
  const operationNames = selected === "production"
    ? ["MARKETPLACE_PRODUCTION_ENVIRONMENT_ID", "MARKETPLACE_PRODUCTION_SUPABASE_URL"]
    : ["MARKETPLACE_TEST_ENVIRONMENT_ID", "MARKETPLACE_TEST_SUPABASE_URL"];
  for (const name of ["MARKETPLACE_OPERATION_MODE", ...operationNames]) if (env[name]?.trim()) vars[name] = env[name].trim();
  if (selected === "preview") {
    if (vars.MARKETPLACE_OPERATION_MODE !== "isolated_test" ||
      parseSupabaseUrl(required(env, "MARKETPLACE_TEST_SUPABASE_URL")) !== vars.NEXT_PUBLIC_SUPABASE_URL ||
      !env.MARKETPLACE_TEST_ENVIRONMENT_ID?.trim()) throw new Error("Preview Cloudflare exige Supabase separado e configuração isolated_test.");
    if (env.MARKETPLACE_PRODUCTION_SUPABASE_URL?.trim() &&
      parseSupabaseUrl(env.MARKETPLACE_PRODUCTION_SUPABASE_URL) === vars.NEXT_PUBLIC_SUPABASE_URL) throw new Error("Preview não pode usar o Supabase de produção.");
  }
  if (vars.MARKETPLACE_OPERATION_MODE && !marketplaceOperationEnvironment({ ...env, ...vars }, {
    platform: "cloudflare", deploymentTarget: selected, requestOrigin: vars.NEXT_PUBLIC_SITE_URL,
  })) throw new Error("Configuração de Compras incompatível com o alvo Cloudflare, identificador ou URL do Supabase.");
  return { target: selected, name: selected === "production" ? "appmotoboy" : "appmotoboy-preview", vars };
}

export function validateCloudflareDeployment(expected = cloudflareBuildEnvironment()) {
  if (!existsSync(cloudflareOutputConfig) || !existsSync(cloudflareManifestPath)) throw new Error("Execute npm run build:cloudflare antes de publicar.");
  const config = JSON.parse(readFileSync(cloudflareOutputConfig, "utf8"));
  const manifest = JSON.parse(readFileSync(cloudflareManifestPath, "utf8"));
  if (config.name !== expected.name || config.preview_urls !== false || config.vars?.MOTO_DEPLOYMENT_TARGET !== expected.target ||
    config.vars?.NEXT_PUBLIC_SITE_URL !== expected.vars.NEXT_PUBLIC_SITE_URL || config.vars?.NEXT_PUBLIC_SUPABASE_URL !== expected.vars.NEXT_PUBLIC_SUPABASE_URL ||
    manifest.target !== expected.target || manifest.configHash !== digest(cloudflareOutputConfig)) throw new Error("Build Cloudflare incompatível com o alvo; refaça o build.");
  for (const name of new Set([...Object.keys(config.vars || {}), ...Object.keys(expected.vars)])) {
    if (config.vars?.[name] !== expected.vars[name]) throw new Error(`O build usa outro valor de ${name}; refaça o build.`);
  }
  if (config.assets?.run_worker_first !== true || config.assets?.binding !== "ASSETS") throw new Error("A guarda de origem deve executar antes de todos os assets.");
  if (path.resolve(path.dirname(cloudflareOutputConfig), config.assets.directory) !== path.join(cloudflareRoot, "dist/client")) throw new Error("Diretório de assets inesperado.");
  if (config.keep_vars !== true || !config.secrets?.required?.includes("SUPABASE_SECRET_KEY")) throw new Error("O pacote deve preservar vars do painel e declarar o segredo obrigatório do Supabase.");
  for (const binding of ["d1_databases", "r2_buckets", "kv_namespaces", "durable_objects", "migrations", "queues", "services"]) {
    const value = config[binding];
    if (hasConfiguredBinding(value)) throw new Error(`Binding não autorizado no Worker: ${binding}.`);
  }
  for (const name of Object.keys(config.vars || {})) if (!Object.hasOwn(expected.vars, name)) throw new Error(`Variável não esperada no pacote: ${name}.`);
  const entry = path.resolve(path.dirname(cloudflareOutputConfig), config.main);
  if (!entry.startsWith(path.join(cloudflareRoot, "dist") + path.sep) || manifest.entryHash !== digest(entry)) throw new Error("Entrada do Worker ausente ou alterada após o build.");
  return { config, entry, manifest };
}

function hasConfiguredBinding(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === "object") return Object.values(value).some(hasConfiguredBinding);
  return Boolean(value);
}

export function cloudflareBuildManifest(config) {
  const entry = path.resolve(path.dirname(cloudflareOutputConfig), config.main);
  return { format: 1, target: config.vars.MOTO_DEPLOYMENT_TARGET, builtAt: new Date().toISOString(), configHash: digest(cloudflareOutputConfig), entryHash: digest(entry) };
}
