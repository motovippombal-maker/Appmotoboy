/**
 * Vinext treats framework build paths as missing when the Worker runs before
 * static assets. Delegate only these read requests to Cloudflare's asset binding.
 * @param {Request} request
 * @param {{ASSETS?: {fetch: (request: Request) => Promise<Response>}}} env
 */
export function cloudflareStaticAssetResponse(request, env) {
  if (!["GET", "HEAD"].includes(request.method) || !new URL(request.url).pathname.startsWith("/_next/static/")) return null;
  if (!env.ASSETS) return new Response("Arquivos do aplicativo temporariamente indisponíveis.", {
    status: 503, headers: { "Cache-Control": "private, no-store" },
  });
  return env.ASSETS.fetch(request);
}
