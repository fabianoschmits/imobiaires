# ImobiAires Sync — plano de execução

Especificação: pedido IMPLEMENTAÇÃO — IMOBIAIRES SYNC V1.0 fornecido em 30/11/2026.
Arquitetura: worker Node/Crawlee independente; RPC service_role transacional; fila administrativa RLS; ofertas por modalidade; publicações importadas em staging por padrão.
Execução nesta sessão, na branch feat/imobiaires-sync. Sem merge ou produção.

- [x] Conferir schema remoto, fontes reais e normalização (smoke com preços, áreas, endereço e modalidades).
- [x] Criar crawler e adaptadores HTML/XML configuráveis com paginação, limites, robots e isolamento de falhas.
- [x] Migration 007: origem, precisão, staging, identidade, histórico, fila, cache, duplicidades e RPCs protegidas.
- [x] Geocodificação Geoapify opcional, validação municipal IBGE e cache; ausência de chave deixa pendente.
- [x] Sincronização com idempotência, ausência em três coletas completas, proteção contra quedas e cadastros manuais.
- [x] Integrar catálogo/mapa e painel existente, revisão de duplicidade/localização e solicitação em fila.
- [x] Somente testes mínimos solicitados; amostras reais, SQL transacional, sintaxe e navegador.
- [x] Carga completa em staging, commit, push e preview, conforme credenciais disponíveis.

Riscos a verificar: paginação incompleta nunca desativa; consulta não vira zero; venda/aluguel não compartilham histórico; município desconhecido vai para revisão; coordenadas corrigidas permanecem bloqueadas.

Revisão independente: montagem do painel, reconciliação com anúncios ambíguos e hash após enriquecimento corrigidos. Coleta integral em staging em execução; contagens finais no relatório de entrega. Geocodificação por endereço pendente de chave. Agendamento desabilitado e branch sem merge.
