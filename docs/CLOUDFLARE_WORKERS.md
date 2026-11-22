# MotoPombal no Cloudflare Workers

O Worker `appmotoboy` serve o frontend, os assets e as rotas de API. O app continua usando o projeto Supabase existente para autenticação, banco, Storage e Realtime. A troca da hospedagem não exige migração SQL.

## Conectar a produção

No painel **Workers & Pages → Create application → Connect GitHub**, autorize **Cloudflare Workers and Pages** para o repositório **motovippombal-maker/Appmotoboy**. Configure um Worker com os seguintes valores. Se ele já existir, abra **Settings → Builds → Connect** no Worker correspondente.

| Campo | Valor |
| --- | --- |
| Nome do Worker | `appmotoboy` |
| Branch de produção | `main` |
| Diretório raiz | Raiz do repositório |
| Build command | `npm run build:cloudflare` |
| Deploy command | `npm run deploy:cloudflare -- --skip-build && node scripts/smoke-cloudflare.mjs` |
| Builds de branches que não são de produção | Desativados para este Worker |

O Git nativo da Cloudflare publica os próximos commits da `main`. O arquivo de configuração no repositório é `wrangler.cloudflare.jsonc`. O comando de deploy usa a configuração que o plugin Vite gera junto do bundle.

## Configuração do ambiente

Em **Settings → Builds**, configure as variáveis públicas abaixo para produção. O empacotamento disponibiliza esses valores ao cliente e ao Worker.

| Variável de build | Valor |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Origem HTTPS exata do Worker. Para o nome e subdomínio desta conta, `https://appmotoboy.motovippombal.workers.dev`. Ao usar domínio próprio, configure o domínio no Worker, atualize a variável e recompile. |
| `NEXT_PUBLIC_SUPABASE_URL` | URL do projeto Supabase que atende o app na Vercel. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Chave publicável desse mesmo projeto. |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Chave pública já usada pelo app, caso o Push esteja habilitado. |

Em **Settings → Variables and Secrets**, adicione **`SUPABASE_SECRET_KEY`** como **Secret** de runtime. Se Push e distribuição automática já estiverem em uso, transfira também os segredos correspondentes `VAPID_PRIVATE_KEY`, `PUSH_DISPATCH_SECRET` e `MARKETPLACE_DISPATCH_SECRET`. Mantenha os valores de `VAPID_SUBJECT`, `ROUTING_BASE_URL` e outras opções habilitadas no ambiente atual. Se o painel só liberar as configurações após criar o projeto, salve os valores e repita o build da `main`. Nunca coloque chaves de servidor em variáveis `NEXT_PUBLIC_*`.

Para Compras, replique o modo existente e a configuração de produção de `MARKETPLACE_OPERATION_MODE`, `MARKETPLACE_PRODUCTION_SUPABASE_URL` e `MARKETPLACE_PRODUCTION_ENVIRONMENT_ID`. O Worker verifica a origem canônica e a confirmação do ambiente no próprio Supabase. A configuração de produção usa `MOTO_DEPLOYMENT_TARGET=production`, fornecida pelo pacote. O Worker de prévia tem nome e ambiente separados e exige Supabase de teste para operações de escrita.

## Validar e concluir a troca

1. Confira o primeiro deploy da `main` e o resultado do smoke test. Ele verifica a revisão de `sw.js`, a página de Compras, o link **Vender no MotoPombal**, o catálogo e a exigência de sessão na API do comerciante.
2. No novo domínio, entre com uma conta existente e abra **Compras → Vender no MotoPombal → Painel da loja**. A sessão do navegador é vinculada à origem. Se usar redirecionamentos de autenticação, revise a URL do site e a lista de redirecionamentos no Supabase. Se houver agendadores externos para distribuição e Push, atualize o host dos endpoints e preserve os respectivos segredos.
3. Após a validação do login, do painel e do catálogo no novo domínio, os deploys Git automáticos da Vercel foram desativados em `vercel.json` com `git.deploymentEnabled: false`. O endereço de produção agora é [appmotoboy.motovippombal.workers.dev](https://appmotoboy.motovippombal.workers.dev/). O antigo endereço `appmotoboy.vercel.app` pertence à Vercel.

Referências oficiais: [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [segredos de runtime](https://developers.cloudflare.com/workers/configuration/secrets/), [configuração Git da Vercel](https://vercel.com/docs/project-configuration/git-configuration).
