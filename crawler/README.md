# ImobiAires Sync

Worker Node.js 22 separado do frontend estático. As quatro fontes habilitadas são coletadas com Crawlee/Cheerio; HTML/JSON-LD e sitemap têm prioridade. Não usa IA, browser ou scraping pago.

## Configurar

```powershell
cd crawler
npm ci
Copy-Item .env.example .env
# Preencher URL e service role somente neste arquivo ignorado/backend.
node --env-file=.env index.mjs --seed-sources
npm test
npm run sync -- --dry-run --limit 3
```

Aplicar migrations 007 a 012 em ordem. Elas preservam `create_property_with_offer`, RLS e registros manuais, acrescentam staging e permitem coordenadas/área/preço desconhecidos. O frontend novo usa uma RPC própria para ofertas manuais. Uma constraint temporária preserva o frontend da master. Após aprovação e deploy do frontend, executar `supabase/release/enable_multi_deal_after_frontend_approval.sql` para liberar duas modalidades na mesma combinação imóvel/imobiliária. Esse script NÃO foi executado; até lá, anúncios com ambas as modalidades são rejeitados atomicamente e ficam registrados como falha, sem sobrescrever dados.

`--seed-sources` cria somente registros comerciais, sem usuários; reaproveita slugs e preserva configurações existentes. Fontes em `config/sources.json` são apenas a configuração inicial. Após cadastradas, o banco é a autoridade para habilitação, frequência e adaptador.

Para gravar, definir `IMPORT_ENABLED=true`. Manter `IMPORT_PUBLISH=false`. Dados ficam em `import_staged`, acessíveis apenas ao administrador. O administrador revisa a carga e usa **Publicar carga revisada** por fonte; nenhum cadastro manual é removido. Novos anúncios continuam em revisão se o executor mantiver `IMPORT_PUBLISH=false`.

```powershell
npm run sync
npm run sync -- --source urbaniza
npm run sync -- --dry-run
npm run sync -- --limit 10
npm run sync -- --resume --source urbaniza
npm run geocode
npm run discover
```

Limites configuráveis: páginas, anúncios, tempo por fonte, concorrência (máximo 2), 2 retries com backoff, geocodificação e fotos. Coleta limitada, retomada, erros de extração ou anúncios ambíguos não desativam ofertas. Retomada utiliza checkpoints locais por fonte e é sempre parcial para reconciliação; em GitHub Actions prefira uma execução completa, pois checkpoints não são restaurados entre jobs.

Após três coletas completas consecutivas sem um anúncio, somente suas ofertas importadas são desativadas. Zero anúncios ou queda superior a 50% bloqueia reconciliação. Um site com erro não interrompe as demais fontes. Histórico de preços é separado por oferta e modalidade, inclusive alterações para/de consulta.

## Geocodificação

Geoapify opcional: configurar `GEOCODING_PROVIDER=geoapify`, `GEOCODING_API_KEY` e a franquia `GEOCODING_MAX_REQUESTS_PER_RUN` (50 por padrão). Sem chave, endereços continuam pendentes e o imóvel segue na listagem sem marcador. Não usa Nominatim público em massa nem Google. A chave nunca vai ao frontend.

O resultado exige município/UF compatíveis, rua e número comparados, confiança mínima 0,95 e point-in-polygon municipal. A geocodificação automática requer **rua e número do imóvel**: aceita somente prédio exato ou interpolado identificado como tal. Não usa o centro da rua/bairro para representar o imóvel; ausência de endereço completo mantém o marcador pendente. `exact`, `interpolated`, `unknown` e `manual` permanecem distintos; caches antigos `street`/`district` são descartados. Correção manual fica bloqueada contra importações. Cache positivo/negativo por endereço completo, provedor e complemento; validade inicial 30 dias. Falhas são reagendadas; a fila roda independentemente de nova coleta. A comparação normaliza abreviações e zeros à esquerda no número, e coordenadas reaproveitadas mantêm seu provedor original.

Malha municipal: [IBGE, código 4322608](https://servicodados.ibge.gov.br/api/v3/malhas/municipios/4322608?formato=application/vnd.geo+json&qualidade=minima), qualidade mínima, consultada em 30/11/2026. A simplificação pode rejeitar imóveis perto da divisa; eles ficam para revisão, sem coordenadas inventadas. [Geoapify permite armazenar resultados](https://www.geoapify.com/geocoding-api/); manter atribuição das fontes ao exibir dados.

## Fotografias e segurança

Na extração V2, fotos vêm exclusivamente da galeria/capa do imóvel ou do seu JSON-LD. Imagens de “outros imóveis”, rodapé e agência não entram no álbum. A ficha rotulada do imóvel tem prioridade para áreas; descrição completa e título servem de fallback apenas com contexto explícito. Metragem de sala, piscina, garagem ou quiosque não é usada como área do imóvel. A coluna existente `area` prioriza terreno/total para Terreno e Rural; nos demais tipos, área privativa/útil, construída, total e terreno, nessa ordem (migration 015). Medidas separadas, evidências, campos rotulados e seções adicionais ficam em `metadata`, sem criar colunas novas. Dados ausentes continuam desconhecidos. Anúncios importados usam marcador pontual; desenhos manuais existentes são preservados.

`PHOTO_MODE=remote` é o padrão. `disabled` não importa fotos. `storage` usa o bucket existente `property-photos`, hash de URL, até 30 downloads/execução, limite de 8 MiB, timeout de 30 s e MIME JPEG/PNG/WebP. O modo dry-run usa URLs remotas, sem escrita no banco ou fotos permanentes. `.local/` contém somente checkpoints, amostras reais e relatórios locais ignorados pelo Git.

URLs e redirects são restritos aos domínios explícitos da fonte/CDNs; DNS e IPs privados são bloqueados no transporte. robots.txt é respeitado; CAPTCHA, autenticação e galerias protegidas não são contornados. Chaves do Supabase são exclusivamente backend. RPCs privilegiadas não concedem EXECUTE a anon/authenticated. Tabelas internas usam RLS de administrador.

## Painel e agendamento

**Painel → Importações automáticas**: métricas, configuração das fontes, associação comercial, execuções, erros, fila, duplicidades lado a lado e correção/arraste de localização. **Sincronizar agora** enfileira; o resultado aparece somente após o worker executar. A agenda de 4 execuções/dia não equivale a execução imediata.

**Painel → Revisar importações** (`/painel-revisao`): página exclusiva do administrador, com busca, filtros por fonte/estado e paginação de 30 imóveis. Pendências obrigatórias ficam em vermelho. O administrador pode corrigir título, tipo, endereço, bairro, área, quartos, descrição e a posição clicando/arrastando no mapa ou aplicando coordenadas. **Salvar correções** mantém o estado atual; **Publicar no mapa** publica somente o imóvel escolhido e suas ofertas importadas ativas. A publicação exige localização exata ou confirmada manualmente dentro do município, dados essenciais e duplicidade resolvida. Preço sob consulta e metragem desconhecida são avisos. As informações validadas ficam protegidas contra sobrescrita pelo worker; disponibilidade continua seguindo a fonte. As duas telas de localização compartilham essa proteção. Migrations 013 e 014 habilitam este fluxo. Falhas de coleta sem imóvel criado aparecem separadas, com link original e solicitação de nova coleta; essa solicitação aguarda o worker.

Workflow `imobiaires-sync.yml`: 00h/06h/12h/18h de São Paulo = 03h/09h/15h/21h UTC, sujeito a atrasos do GitHub e futuras mudanças de fuso. Concorrência global única. `IMPORT_ENABLED=false` mantém o agendamento sem gravação; habilitar somente após validar staging. O arquivo precisa estar na branch padrão para execuções agendadas/dispatch na interface do GitHub. Esta branch não é mesclada automaticamente.

Secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, opcional `GEOCODING_API_KEY`. Variables: `IMPORT_ENABLED`, `PHOTO_MODE`, `CRAWLER_CONCURRENCY`, `CRAWLER_MAX_PAGES`, `CRAWLER_MAX_SECONDS`, `SYNC_TIMEOUT_MINUTES`, `GEOCODING_PROVIDER`, `GEOCODING_MAX_REQUESTS_PER_RUN`.

## Limitações da V1

Kenlo/Imobzi têm suporte a JSON-LD, mas nenhuma fonte dessas plataformas foi validada. XML suporta VRSync básico e deve ser validado com o feed autorizado antes de habilitar. Playwright não foi instalado porque as fontes funcionais disponibilizam HTML, sitemap ou API pública. Duplicidades são conservadoras: união automática somente entre importados com rua/número, área e características iguais, ao menos duas URLs de fotos idênticas e unidade confirmada nos apartamentos. Os demais candidatos passam por revisão; unidades de apartamentos e terrenos vizinhos não são unidos por pontuação isolada. Comparação visual avançada fica para outra versão.

Não foram reutilizados códigos dos repositórios imobiliários de referência. Dependências e versões exatas estão no lockfile. Crawlee/Cheerio/XML/Supabase utilizam suas licenças publicadas nos próprios pacotes.
