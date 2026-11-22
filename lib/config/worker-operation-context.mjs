import { AsyncLocalStorage } from "node:async_hooks";

/** @typedef {'production'|'preview'|'development'} WorkerDeploymentTarget */
/** @typedef {{platform:'cloudflare',deploymentTarget:WorkerDeploymentTarget|null,requestOrigin:string|null}} WorkerOperationContext */
// Vinext can load a module in more than one server environment. Share only
// the ALS container; each request's snapshot still lives in its async scope.
const contextKey = Symbol.for("motopombal.worker-operation-context.v1");
const workerContext = /** @type {AsyncLocalStorage<Readonly<WorkerOperationContext>>} */ (
  globalThis[contextKey] ??= new AsyncLocalStorage()
);

/**
 * Called only by the Worker fetch entry. No request headers or global mutable
 * environment are used to decide the deployment target or current origin.
 * @template T
 * @param {Request} request
 * @param {unknown} deploymentTarget
 * @param {()=>T} run
 * @returns {T}
 */
export function runWithWorkerOperationContext(request, deploymentTarget, run) {
  /** @type {WorkerDeploymentTarget|null} */
  const target = deploymentTarget === "production" || deploymentTarget === "preview" || deploymentTarget === "development"
    ? deploymentTarget : null;
  let requestOrigin = null;
  try {
    const url = new URL(request.url);
    if (url.protocol === "https:" && !url.username && !url.password) requestOrigin = url.origin;
  } catch { /* Missing or invalid context must disable commercial writes. */ }
  return workerContext.run(Object.freeze({ platform: "cloudflare", deploymentTarget: target, requestOrigin }), run);
}

export function getWorkerOperationContext() {
  return workerContext.getStore() ?? null;
}
