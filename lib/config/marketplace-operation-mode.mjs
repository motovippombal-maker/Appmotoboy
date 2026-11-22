import { parsePublicSiteUrl, parseSupabaseUrl } from "./public-site-url.mjs";

/**
 * Workers have no VERCEL_ENV equivalent that authenticates a request's origin.
 * Require the explicit binding plus context established at the fetch entry.
 * @param {Record<string,string|undefined>} env
 * @param {import('./worker-operation-context.mjs').WorkerOperationContext|null|undefined} context
 * @param {boolean} production
 */
function validWorkerDeployment(env, context, production) {
  if (!context || context.platform !== "cloudflare" || !context.deploymentTarget ||
    context.deploymentTarget !== env.MOTO_DEPLOYMENT_TARGET) return false;
  if (production ? context.deploymentTarget !== "production" : !["preview", "development"].includes(context.deploymentTarget)) return false;
  try {
    const canonicalOrigin = parsePublicSiteUrl(env.NEXT_PUBLIC_SITE_URL, { required: true });
    return Boolean(canonicalOrigin && context.requestOrigin === canonicalOrigin);
  } catch { return false; }
}

/**
 * Validate the deployment-side opt-in. The database must also authorize it.
 * @param {Record<string,string|undefined>} [env]
 * @param {import('./worker-operation-context.mjs').WorkerOperationContext|null} [workerContext]
 */
export function marketplaceOperationEnvironment(env = process.env, workerContext = null) {
  const operationMode = env.MARKETPLACE_OPERATION_MODE;
  if (operationMode !== "isolated_test" && operationMode !== "production") return null;
  const production = operationMode === "production";
  if (workerContext || env.MOTO_DEPLOYMENT_TARGET !== undefined) {
    // A missing Worker context never falls back to legacy Vercel metadata.
    if (!validWorkerDeployment(env, workerContext, production)) return null;
  } else if (production) {
    if (env.VERCEL !== "1" || env.VERCEL_ENV !== "production" || env.VERCEL_TARGET_ENV !== "production") return null;
  } else if ((env.VERCEL_ENV && !["preview", "development"].includes(env.VERCEL_ENV)) ||
    env.VERCEL_TARGET_ENV === "production") return null;

  const environmentId = (production ? env.MARKETPLACE_PRODUCTION_ENVIRONMENT_ID : env.MARKETPLACE_TEST_ENVIRONMENT_ID)?.trim().toLowerCase();
  if (!environmentId || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(environmentId)) return null;
  try {
    const target = parseSupabaseUrl(env.NEXT_PUBLIC_SUPABASE_URL);
    const expected = parseSupabaseUrl(production ? env.MARKETPLACE_PRODUCTION_SUPABASE_URL : env.MARKETPLACE_TEST_SUPABASE_URL);
    if (target !== expected) return null;
    const otherUrl = production ? env.MARKETPLACE_TEST_SUPABASE_URL : env.MARKETPLACE_PRODUCTION_SUPABASE_URL;
    const otherId = production ? env.MARKETPLACE_TEST_ENVIRONMENT_ID : env.MARKETPLACE_PRODUCTION_ENVIRONMENT_ID;
    if (otherId?.trim().toLowerCase() === environmentId || (otherUrl?.trim() && parseSupabaseUrl(otherUrl) === target)) return null;
    return { environmentId, operationMode };
  } catch { return null; }
}
