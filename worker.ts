import handler from "vinext/server/fetch-handler";
import { runWithWorkerOperationContext } from "@/lib/backend/worker-operation-context";
import { cloudflareRequestBlock } from "@/lib/config/worker-origin.mjs";
import { cloudflareStaticAssetResponse } from "@/lib/config/worker-assets.mjs";

interface MotoWorkerEnv {
  ASSETS: Fetcher;
  MOTO_DEPLOYMENT_TARGET: "production" | "preview" | "development";
  NEXT_PUBLIC_SITE_URL: string;
}

export default {
  fetch(request: Request, env: MotoWorkerEnv, ctx: ExecutionContext) {
    const blocked = cloudflareRequestBlock(request, env);
    if (blocked) return blocked;
    const asset = cloudflareStaticAssetResponse(request, env);
    if (asset) return asset;
    return runWithWorkerOperationContext(request, env.MOTO_DEPLOYMENT_TARGET,
      () => handler.fetch(request, env, ctx));
  },
} satisfies ExportedHandler<MotoWorkerEnv>;
