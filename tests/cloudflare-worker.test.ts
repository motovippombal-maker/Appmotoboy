import assert from "node:assert/strict";
import test from "node:test";
import { cloudflareRequestBlock } from "../lib/config/worker-origin.mjs";
import { cloudflareStaticAssetResponse } from "../lib/config/worker-assets.mjs";
import { cloudflareBuildEnvironment, validateSupabasePublicKey } from "../scripts/cloudflare-config.mjs";

const production = { MOTO_DEPLOYMENT_TARGET: "production", NEXT_PUBLIC_SITE_URL: "https://appmotoboy.unit.test" };
test("production reaches APIs only on the exact configured origin", () => {
  assert.equal(cloudflareRequestBlock(new Request("https://appmotoboy.unit.test/api/marketplace/merchant"), production), null);
  const forged = new Request("https://other.appmotoboy.unit.test/api/marketplace/merchant", { headers: { "X-Forwarded-Host": "appmotoboy.unit.test", Origin: production.NEXT_PUBLIC_SITE_URL } });
  assert.equal(cloudflareRequestBlock(forged, production)?.status, 403);
  assert.equal(cloudflareRequestBlock(new Request("http://appmotoboy.unit.test/api/rides/request"), production)?.status, 403);
  assert.equal(cloudflareRequestBlock(new Request("https://preview-appmotoboy.workers.dev/"), production)?.status, 403);
});
test("a missing deployment binding or canonical URL fails closed", () => {
  assert.equal(cloudflareRequestBlock(new Request(production.NEXT_PUBLIC_SITE_URL), {})?.status, 503);
  assert.equal(cloudflareRequestBlock(new Request(production.NEXT_PUBLIC_SITE_URL), { MOTO_DEPLOYMENT_TARGET: "production" })?.status, 503);
});
test("client Supabase keys accept publishable/anon and reject administrative keys", () => {
  validateSupabasePublicKey("sb_publishable_test_only");
  const jwt = (role: string) => `e30.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
  validateSupabasePublicKey(jwt("anon"));
  assert.throws(() => validateSupabasePublicKey(jwt("service_role")), /proibidas/);
  assert.throws(() => validateSupabasePublicKey("sb_secret_not_a_public_key"), /proibidas/);
  assert.throws(() => validateSupabasePublicKey("not-a-jwt"), /proibidas/);
});
test("a production commercial opt-in is checked before bundling and secrets are omitted", () => {
  const env = { NEXT_PUBLIC_SITE_URL: production.NEXT_PUBLIC_SITE_URL, NEXT_PUBLIC_SUPABASE_URL: "https://supabase.unit.test", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_only", SUPABASE_SECRET_KEY: "server-value-never-in-config" };
  assert.equal(cloudflareBuildEnvironment(env).vars.SUPABASE_SECRET_KEY, undefined);
  assert.throws(() => cloudflareBuildEnvironment({ ...env, MARKETPLACE_OPERATION_MODE: "production" }), /Compras incompatível/);
  const config = cloudflareBuildEnvironment({ ...env, MARKETPLACE_OPERATION_MODE: "production", MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: "550e8400-e29b-41d4-a716-446655440001", MARKETPLACE_PRODUCTION_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL });
  assert.equal(config.name, "appmotoboy");
  assert.equal(config.vars.MOTO_DEPLOYMENT_TARGET, "production");
});
test("Workers Builds production rejects every branch other than main", () => {
  const env = { NEXT_PUBLIC_SITE_URL: production.NEXT_PUBLIC_SITE_URL, NEXT_PUBLIC_SUPABASE_URL: "https://supabase.unit.test", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_only", WORKERS_CI: "1" };
  assert.throws(() => cloudflareBuildEnvironment({ ...env, WORKERS_CI_BRANCH: "infra/cloudflare-workers" }), /branch main/);
  assert.throws(() => cloudflareBuildEnvironment(env), /branch main/);
  assert.equal(cloudflareBuildEnvironment({ ...env, WORKERS_CI_BRANCH: "main" }).name, "appmotoboy");
});
test("preview requires an isolated project and never copies production marketplace bindings", () => {
  const env = {
    CLOUDFLARE_ENV: "preview", WORKERS_CI: "1", WORKERS_CI_BRANCH: "feature/merchant",
    NEXT_PUBLIC_SITE_URL: "https://preview.unit.test", NEXT_PUBLIC_SUPABASE_URL: "https://test-supabase.unit.test",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_only", MARKETPLACE_OPERATION_MODE: "isolated_test",
    MARKETPLACE_TEST_ENVIRONMENT_ID: "550e8400-e29b-41d4-a716-446655440002", MARKETPLACE_TEST_SUPABASE_URL: "https://test-supabase.unit.test",
    MARKETPLACE_PRODUCTION_ENVIRONMENT_ID: "550e8400-e29b-41d4-a716-446655440001", MARKETPLACE_PRODUCTION_SUPABASE_URL: "https://prod-supabase.unit.test",
  };
  const preview = cloudflareBuildEnvironment(env);
  assert.equal(preview.name, "appmotoboy-preview");
  assert.equal(preview.vars.MOTO_DEPLOYMENT_TARGET, "preview");
  assert.ok(!Object.keys(preview.vars).some((name) => name.startsWith("MARKETPLACE_PRODUCTION_")));
  assert.throws(() => cloudflareBuildEnvironment({ ...env, NEXT_PUBLIC_SUPABASE_URL: env.MARKETPLACE_PRODUCTION_SUPABASE_URL, MARKETPLACE_TEST_SUPABASE_URL: env.MARKETPLACE_PRODUCTION_SUPABASE_URL }), /Preview não pode usar/);
});
test("framework JS/CSS read requests use ASSETS and preserve its MIME and caching", async () => {
  for (const method of ["GET", "HEAD"]) for (const [pathname, mime] of [["chunks/index.js", "text/javascript; charset=utf-8"], ["css/layout.css", "text/css; charset=utf-8"]]) {
    const request = new Request(`https://appmotoboy.unit.test/_next/static/${pathname}?v=1`, { method });
    const native = new Response(method === "GET" ? "asset" : null, { headers: { "Content-Type": mime, "Cache-Control": "public, max-age=31536000, immutable" } });
    const forwarded: Request[] = [];
    const response = await cloudflareStaticAssetResponse(request, { ASSETS: { fetch: async (input) => { forwarded.push(input); return native; } } });
    assert.equal(response, native);
    assert.deepEqual(forwarded, [request]);
    assert.equal(response?.headers.get("Content-Type"), mime);
    assert.equal(response?.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  }
});
test("asset delegation never intercepts app/API/service-worker routes or writes", () => {
  const unexpected = { ASSETS: { fetch: async () => { throw new Error("Unexpected asset dispatch"); } } };
  for (const pathname of ["/compras", "/comerciante", "/api/marketplace/stores", "/sw.js", "/_next/staticity/a.js", "/_next/static"]) {
    assert.equal(cloudflareStaticAssetResponse(new Request(`https://appmotoboy.unit.test${pathname}`), unexpected), null);
  }
  assert.equal(cloudflareStaticAssetResponse(new Request("https://appmotoboy.unit.test/_next/static/chunks/index.js", { method: "POST" }), unexpected), null);
  const missing = cloudflareStaticAssetResponse(new Request("https://appmotoboy.unit.test/_next/static/css/layout.css"), {});
  assert.ok(missing instanceof Response);
  assert.equal(missing.status, 503);
});
