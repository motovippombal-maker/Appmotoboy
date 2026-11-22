import assert from "node:assert/strict";
import test from "node:test";
import { marketplaceOperationEnvironment } from "../lib/config/marketplace-operation-mode.mjs";
import { getWorkerOperationContext, runWithWorkerOperationContext } from "../lib/config/worker-operation-context.mjs";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";

const id = "794382dd-bec6-4420-9745-56c27410e718";
const isolated = {
  VERCEL_ENV: "preview",
  MARKETPLACE_OPERATION_MODE: "isolated_test",
  MARKETPLACE_TEST_SUPABASE_URL: "https://audit-lab.supabase.co/",
  NEXT_PUBLIC_SUPABASE_URL: "https://audit-lab.supabase.co",
  MARKETPLACE_TEST_ENVIRONMENT_ID: id,
};
const prodId = "b89e3c1c-0f95-424a-90b4-07ee3317ffaa";
const production = {
  VERCEL: "1",
  VERCEL_ENV: "production",
  VERCEL_TARGET_ENV: "production",
  MARKETPLACE_OPERATION_MODE: "production",
  MARKETPLACE_PRODUCTION_SUPABASE_URL: "https://confirmed-project.supabase.co/",
  NEXT_PUBLIC_SUPABASE_URL: "https://confirmed-project.supabase.co",
  MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: prodId,
};

test("preview só reconhece URL HTTPS dedicada correspondente e declaração explícita", () => {
  assert.deepEqual(marketplaceOperationEnvironment(isolated), { environmentId: id, operationMode: "isolated_test" });
  for (const changes of [
    { NEXT_PUBLIC_SUPABASE_URL: "https://unverified-project.supabase.co" },
    { MARKETPLACE_TEST_SUPABASE_URL: "http://audit-lab.supabase.co" },
    { MARKETPLACE_TEST_SUPABASE_URL: "https://audit-lab.supabase.co/rest/v1" },
    { MARKETPLACE_TEST_ENVIRONMENT_ID: "" },
    { MARKETPLACE_OPERATION_MODE: "live" },
    { MARKETPLACE_OPERATION_MODE: undefined },
    { MARKETPLACE_PRODUCTION_SUPABASE_URL: isolated.NEXT_PUBLIC_SUPABASE_URL },
    { MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: id },
  ]) assert.equal(marketplaceOperationEnvironment({ ...isolated, ...changes }), null);
  assert.equal(marketplaceOperationEnvironment({}), null);
});

test("produção e Preview nunca se habilitam com as configurações do outro ambiente", () => {
  assert.equal(marketplaceOperationEnvironment({ ...isolated, VERCEL_ENV: "production" }), null);
  assert.equal(marketplaceOperationEnvironment({ ...isolated, VERCEL_TARGET_ENV: "production" }), null);
  assert.equal(marketplaceOperationEnvironment({ ...isolated, VERCEL_ENV: "unknown" }), null);
  assert.equal(marketplaceOperationEnvironment({ ...production, VERCEL_ENV: "preview" }), null);
  assert.equal(marketplaceOperationEnvironment({ ...production, VERCEL_TARGET_ENV: "pilot" }), null);
});

test("produção precisa de Vercel Production, modo explícito e destino e identificador correspondentes", () => {
  assert.deepEqual(marketplaceOperationEnvironment(production), { environmentId: prodId, operationMode: "production" });
  for (const changes of [
    { VERCEL: undefined },
    { VERCEL_TARGET_ENV: undefined },
    { MARKETPLACE_OPERATION_MODE: undefined },
    { MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: undefined },
    { MARKETPLACE_PRODUCTION_SUPABASE_URL: "https://another-project.supabase.co" },
    { MARKETPLACE_TEST_SUPABASE_URL: production.NEXT_PUBLIC_SUPABASE_URL },
    { MARKETPLACE_TEST_ENVIRONMENT_ID: prodId },
  ]) assert.equal(marketplaceOperationEnvironment({ ...production, ...changes }), null);
});

const workerOrigin = "https://motopombal.pombal.workers.dev";
const previewOrigin = "https://preview-motopombal.pombal.workers.dev";
const workerProduction = {
  MOTO_DEPLOYMENT_TARGET: "production", NEXT_PUBLIC_SITE_URL: workerOrigin,
  MARKETPLACE_OPERATION_MODE: "production",
  NEXT_PUBLIC_SUPABASE_URL: production.NEXT_PUBLIC_SUPABASE_URL,
  MARKETPLACE_PRODUCTION_SUPABASE_URL: production.MARKETPLACE_PRODUCTION_SUPABASE_URL,
  MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: prodId,
};
const workerPreview = {
  MOTO_DEPLOYMENT_TARGET: "preview", NEXT_PUBLIC_SITE_URL: previewOrigin,
  MARKETPLACE_OPERATION_MODE: "isolated_test",
  NEXT_PUBLIC_SUPABASE_URL: isolated.NEXT_PUBLIC_SUPABASE_URL,
  MARKETPLACE_TEST_SUPABASE_URL: isolated.MARKETPLACE_TEST_SUPABASE_URL,
  MARKETPLACE_TEST_ENVIRONMENT_ID: id,
};

function workerConfig(env, url = env.NEXT_PUBLIC_SITE_URL, target = env.MOTO_DEPLOYMENT_TARGET, headers = {}) {
  return runWithWorkerOperationContext(new Request(url, { headers }), target,
    () => marketplaceOperationEnvironment(env, getWorkerOperationContext()));
}

test("Workers Production usa binding e origem exata, inclusive workers.dev, sem simular metadados da Vercel", () => {
  assert.deepEqual(workerConfig(workerProduction, `${workerOrigin}/api/marketplace/orders`), { environmentId: prodId, operationMode: "production" });
  const custom = { ...workerProduction, NEXT_PUBLIC_SITE_URL: "https://compras.motopombal.com.br" };
  assert.deepEqual(workerConfig(custom), { environmentId: prodId, operationMode: "production" });
  for (const url of [previewOrigin, "https://version-42-motopombal.pombal.workers.dev", "https://motopombal.other.workers.dev",
    "https://motopombal.pombal.workers.dev.attacker.invalid", `${workerOrigin}:444`, workerOrigin.replace("https:", "http:")])
    assert.equal(workerConfig(workerProduction, url), null);
});

test("headers de Host/origem encaminhada não autorizam Preview com recursos Production", () => {
  const forged = { host: new URL(workerOrigin).host, "x-forwarded-host": new URL(workerOrigin).host,
    "x-forwarded-proto": "https", origin: workerOrigin, "cf-worker": new URL(workerOrigin).host };
  assert.equal(workerConfig(workerProduction, `${previewOrigin}/api/marketplace/orders`, "production", forged), null);
  assert.deepEqual(workerConfig(workerProduction, workerOrigin, "production", { host: "attacker.invalid", "x-forwarded-host": "attacker.invalid" }),
    { environmentId: prodId, operationMode: "production" });
});

test("Workers exige contexto do fetch, binding consistente, modo e destino Supabase correspondentes", () => {
  assert.equal(marketplaceOperationEnvironment(workerProduction), null);
  assert.equal(marketplaceOperationEnvironment({ ...production, ...workerProduction }), null);
  for (const changes of [
    { MOTO_DEPLOYMENT_TARGET: undefined }, { MOTO_DEPLOYMENT_TARGET: "" },
    { NEXT_PUBLIC_SITE_URL: undefined }, { NEXT_PUBLIC_SITE_URL: `${workerOrigin}/path` },
    { NEXT_PUBLIC_SUPABASE_URL: isolated.NEXT_PUBLIC_SUPABASE_URL },
    { MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: undefined },
    { MARKETPLACE_TEST_ENVIRONMENT_ID: prodId },
    { MARKETPLACE_TEST_SUPABASE_URL: production.NEXT_PUBLIC_SUPABASE_URL },
  ]) assert.equal(workerConfig({ ...workerProduction, ...changes }, workerOrigin, "production"), null);
  for (const target of [undefined, "", "unknown", "preview", "development"])
    assert.equal(workerConfig(workerProduction, workerOrigin, target === undefined ? null : target), null);
  assert.equal(runWithWorkerOperationContext({ url: "malformed" }, "production",
    () => marketplaceOperationEnvironment(workerProduction, getWorkerOperationContext())), null);
});

test("Preview Workers fica isolado e recusa trocar para modo de produção ou compartilhar banco/identificador", () => {
  assert.deepEqual(workerConfig(workerPreview), { environmentId: id, operationMode: "isolated_test" });
  assert.deepEqual(workerConfig({ ...workerPreview, MOTO_DEPLOYMENT_TARGET: "development" }), { environmentId: id, operationMode: "isolated_test" });
  assert.equal(workerConfig(workerProduction, previewOrigin, "preview"), null);
  assert.equal(workerConfig({ ...workerPreview, MARKETPLACE_OPERATION_MODE: "production" }), null);
  assert.equal(workerConfig({ ...workerPreview, MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: id }), null);
  assert.equal(workerConfig({ ...workerPreview, MARKETPLACE_PRODUCTION_SUPABASE_URL: workerPreview.NEXT_PUBLIC_SUPABASE_URL }), null);
  assert.equal(workerConfig(workerPreview, workerOrigin), null);
  assert.equal(workerConfig({ ...workerPreview, MOTO_DEPLOYMENT_TARGET: "production" }), null);
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("contexto ALS não vaza entre requisições concorrentes, exceções ou fora do fetch", async () => {
  assert.equal(getWorkerOperationContext(), null);
  const first = deferred(), second = deferred();
  const productionRequest = runWithWorkerOperationContext(new Request(`${workerOrigin}/api/path?token=not-stored`), "production", async () => {
    const snapshot = getWorkerOperationContext();
    assert.equal(Object.isFrozen(snapshot), true);
    assert.equal(JSON.stringify(snapshot).includes("token"), false);
    await first.promise;
    assert.equal(getWorkerOperationContext(), snapshot);
    return marketplaceOperationEnvironment(workerProduction, snapshot);
  });
  const previewRequest = runWithWorkerOperationContext(new Request(previewOrigin), "preview", async () => {
    await second.promise;
    assert.equal(getWorkerOperationContext().requestOrigin, previewOrigin);
    assert.deepEqual(marketplaceOperationEnvironment(workerPreview, getWorkerOperationContext()), { environmentId: id, operationMode: "isolated_test" });
    throw new Error("isolated-request-error");
  });
  assert.equal(getWorkerOperationContext(), null);
  const rejected = assert.rejects(previewRequest, /isolated-request-error/);
  second.resolve();
  first.resolve();
  await rejected;
  assert.deepEqual(await productionRequest, { environmentId: prodId, operationMode: "production" });
  assert.equal(getWorkerOperationContext(), null);
});

test("duas instâncias do módulo servidor compartilham o contêiner ALS sem guardar contexto global", async () => {
  const other = await import(new URL("../lib/config/worker-operation-context.mjs?server-environment=second", import.meta.url).href);
  assert.equal(other.getWorkerOperationContext(), null);
  await runWithWorkerOperationContext(new Request(workerOrigin), "production", async () => {
    const snapshot = getWorkerOperationContext();
    await Promise.resolve();
    assert.equal(other.getWorkerOperationContext(), snapshot);
  });
  assert.equal(other.getWorkerOperationContext(), null);
  assert.equal(getWorkerOperationContext(), null);
});

const backendSource = readFileSync(new URL("../lib/backend/marketplace-operation-mode.ts", import.meta.url), "utf8");
const backendParsed = ts.createSourceFile("operation-mode.ts", backendSource, ts.ScriptTarget.Latest, true);
const stateFunction = backendParsed.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === "marketplaceOperationState");
assert.ok(stateFunction);
const backendExecutable = ts.transpileModule(stateFunction.getText(backendParsed).replace(/^export\s+/, ""), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
function operationFixture(env, data = true, error = null) {
  const calls = [];
  const context = createContext({
    process: { env: {} }, getWorkerOperationContext,
    marketplaceOperationEnvironment: (_processEnv, requestContext) => marketplaceOperationEnvironment(env, requestContext),
    supabase: { rpc: async (name, args) => { calls.push({ name, args }); return { data, error }; } },
  });
  runInContext(backendExecutable, context);
  return { calls, read: () => runInContext("marketplaceOperationState(supabase)", context) };
}

test("backend exige aprovação explícita da RPC do Supabase depois de validar o Worker e falha fechado", async () => {
  for (const [data, error, expected] of [[true, null, "enabled"], [false, null, "disabled"],
    [null, { code: "PGRST202" }, "disabled"], [null, { code: "NETWORK_ERROR" }, "unavailable"]]) {
    const fixture = operationFixture(workerProduction, data, error);
    const state = await runWithWorkerOperationContext(new Request(workerOrigin), "production", fixture.read);
    assert.equal(state, expected);
    assert.equal(fixture.calls.length, 1);
    assert.equal(fixture.calls[0].name, "market_confirm_operation_environment");
    assert.equal(fixture.calls[0].args.p_environment_id, prodId);
    assert.equal(fixture.calls[0].args.p_operation_mode, "production");
  }
});

test("backend não consulta nem permite aprovação do Supabase quando falta contexto ou a origem é de Preview", async () => {
  const outside = operationFixture(workerProduction);
  assert.equal(await outside.read(), "disabled");
  assert.deepEqual(outside.calls, []);
  const preview = operationFixture(workerProduction);
  assert.equal(await runWithWorkerOperationContext(new Request(previewOrigin), "production", preview.read), "disabled");
  assert.deepEqual(preview.calls, []);
  const legacy = operationFixture(production);
  assert.equal(await legacy.read(), "enabled");
  assert.equal(legacy.calls[0].args.p_operation_mode, "production");
});
