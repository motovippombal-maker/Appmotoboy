import { readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { parsePublicSiteUrl } from "../lib/config/public-site-url.mjs";

const origin = parsePublicSiteUrl(process.env.NEXT_PUBLIC_SITE_URL, { required: true });
const stamp = readFileSync(new URL("../dist/client/sw.js", import.meta.url), "utf8")
  .match(/^const SW_BUILD_ID = "[a-f0-9]{12}";$/m)?.[0];
if (!stamp) throw new Error("O pacote local precisa conter o service worker desta publicação.");

async function get(path, expected = 200) {
  const url = new URL(path, origin);
  url.searchParams.set("_release", Date.now().toString());
  const response = await fetch(url, {
    redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { "Cache-Control": "no-cache", "User-Agent": "MotoPombal-Release-Check/1.0" },
  });
  if (response.status !== expected) throw new Error(`${path} retornou HTTP ${response.status}; esperado ${expected}.`);
  return response;
}

async function verify() {
  if (!(await (await get("/sw.js")).text()).includes(stamp)) {
    throw new Error("A origem ainda não está servindo o pacote recém-publicado.");
  }
  const [home, shops, merchant, catalog] = await Promise.all([
    get("/?open=comerciante"), get("/compras"), get("/comerciante"), get("/api/marketplace/stores"),
  ]);
  if (!(await home.text()).includes("MotoPombal")) throw new Error("Entrada do aplicativo ausente.");
  if (!(await shops.text()).includes("Vender no MotoPombal")) throw new Error("Link de cadastro ausente em Compras.");
  if (!(await merchant.text()).includes("Painel da loja")) throw new Error("Painel do comerciante ausente.");
  if (!Array.isArray((await catalog.json()).stores)) throw new Error("Resposta inesperada do catálogo.");
  await get("/api/marketplace/merchant", 401);
}

for (let attempt = 1; ; attempt++) {
  try {
    await verify();
    console.log(`Versão conferida em ${origin}: entrada, Compras, catálogo e proteção do painel.`);
    break;
  } catch (error) {
    if (attempt >= 5) throw error;
    console.warn(error.message);
    await wait(10_000);
  }
}
