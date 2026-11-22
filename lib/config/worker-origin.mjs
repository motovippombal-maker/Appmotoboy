import { parsePublicSiteUrl } from "./public-site-url.mjs";

const unavailable = () => new Response("Serviço temporariamente indisponível.", {
  status: 503, headers: { "Cache-Control": "private, no-store" },
});

/** Runs before Vinext, including before any API can open a Supabase client. */
export function cloudflareRequestBlock(request, env) {
  const target = env.MOTO_DEPLOYMENT_TARGET;
  if (!["production", "preview", "development"].includes(target)) return unavailable();
  if (target !== "production") return null;
  let canonical;
  try { canonical = parsePublicSiteUrl(env.NEXT_PUBLIC_SITE_URL, { required: true }); }
  catch { return unavailable(); }
  if (new URL(request.url).origin !== canonical) {
    return new Response("Esta origem não está habilitada.", {
      status: 403, headers: { "Cache-Control": "private, no-store" },
    });
  }
  return null;
}
