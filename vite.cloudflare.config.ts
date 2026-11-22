import vinext from "vinext";
import { defineConfig } from "vite";
import { cloudflareBuildEnvironment } from "./scripts/cloudflare-config.mjs";

// The production Worker does not include the Sites development plugin or D1/R2.
export default defineConfig(async () => {
  const { vars } = cloudflareBuildEnvironment();
  const { cloudflare } = await import("@cloudflare/vite-plugin");
  return {
    plugins: [
      vinext(),
      cloudflare({
        configPath: "./wrangler.cloudflare.jsonc",
        config: { vars },
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        remoteBindings: false,
        persistState: false,
      }),
    ],
  };
});
