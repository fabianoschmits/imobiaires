# Revisão da qualidade dos anúncios — 30/11/2026

Foram acompanhados os dados desde as páginas das quatro fontes habilitadas até a normalização, RPC de gravação, catálogo, detalhe, mapa e revisão administrativa. Fontes ainda desabilitadas não foram consideradas integradas. Nenhum campo novo de imóvel foi criado nesta etapa.

## Causas e correções

- **Urbaniza / ImobiBrasil:** a galeria buscava todas as imagens da página, incluindo `outros imóveis`. Agora usa somente a galeria do anúncio. A ficha `Área Útil`/`Área Total` passou a preencher as medidas corretas. Exemplo real 3754848: área privativa 91 m²; 20 fotos próprias em vez de 26 imagens misturadas. O imóvel 4494160 possui 189 m² úteis e 665 m² de terreno, preservados separadamente.
- **Imobiliária Venâncio / Tecimob:** JSON-LD traz descrição truncada e `floorSize` genérico. A ficha lateral rotulada e a descrição completa do imóvel têm prioridade. Exemplo 393: ficha de 222 m² construídos e 484 m² de terreno, apesar de valores diferentes na narrativa. Cobertura 540: 142 m²; sala 525: 216 m² construídos e 660 m² de terreno.
- **HS:** medidas presentes apenas na narrativa não eram reconhecidas. Agora são extraídas quando há contexto explícito. HS1421: chácara de 9.000 m²; HS1643: casa de 85 m². HS1678 contém terreno de 9.000 m² e casa de 80 m²: o anúncio rural exibe o terreno, mantendo as medidas distintas nos metadados. A galeria que exige cadastro continua restrita; somente a capa pública é usada.
- **Weber / SisDuplex:** o seletor da descrição capturava apenas o título “Benefícios”. Agora lê o conteúdo correspondente do próprio imóvel. As amostras 48576, 47364 e 38545 não divulgam metragem; o sistema mantém o campo desconhecido em vez de copiar a área dos cartões relacionados.
- **Quantidades e tipo:** a ausência de dormitórios/banheiros/vagas na descrição não apaga valores estruturados. Quando necessário, são recuperados do título do próprio anúncio. Mencionar terreno na descrição de uma casa não transforma seu tipo em Terreno.

## Endereço e mapa

O endereço é extraído de campos do imóvel. Foram separados rua, número e bairro, preservando o texto original. Endereços de `RealEstateAgent`, cabeçalho e rodapé pertencem à imobiliária e não são usados para localizar seus anúncios. A maior parte das fontes publica apenas bairro/cidade; não é possível deduzir o endereço exato a partir desses dados.

O geocodificador usa rua e número, exige correspondência e confiança, escolhe o melhor resultado válido e valida os limites municipais. Centróides de rua/bairro e caches inválidos são rejeitados. Abreviações e zeros à esquerda no número são normalizados. Coordenadas já obtidas mantêm a procedência, e correções manuais permanecem protegidas. Importados são exibidos como pontos, sem polígono; contornos manuais existentes são preservados.

A chave `GEOCODING_API_KEY` não estava configurada durante a revisão; a chamada real por endereço depende dessa configuração. Não foi introduzida geocodificação pública em massa nem coordenada fictícia. A implementação segue os [componentes e níveis de confiança do Geoapify](https://apidocs.geoapify.com/docs/geocoding/forward-geocoding).

## Verificação e atualização dos dados

As 1.066 páginas das quatro fontes habilitadas foram reprocessadas sem erro de leitura ou gravação. A metragem preenchida passou de 676 para 895 anúncios; 171 continuam sem medida segura. As migrações 015 e 016 foram aplicadas após testes com rollback. Os 13 imóveis manuais foram preservados, e os 1.066 importados continuam em revisão, sem publicação automática.

Foram descartadas 19 coordenadas idênticas da Imobiliária Venâncio, repetidas em anúncios de bairros diferentes. O valor original permanece como evidência nos metadados. Nenhum importado possui atualmente uma coordenada confirmada; dependem de revisão ou geocodificação com endereço completo. Algumas descrições da HS citam Rio Pardo/Vale Verde apesar da cidade do catálogo: esses casos exigem conferência da fonte antes de publicação.

Validação: 24 testes automatizados aprovados, incluindo áreas ambíguas, dependências, fotos relacionadas, endereços numerados, geocodificação e revisão administrativa. Conferência no painel local confirmou os 91 m² do imóvel Urbaniza 3754848.

### Ativação do geocodificador

A chave foi posteriormente configurada nos ambientes locais ignorados pelo Git e no segredo do GitHub do importador. A Vercel serve apenas arquivos estáticos e não executa o worker; nenhuma chave privada foi adicionada ao frontend. Cinco anúncios possuíam endereço completo: um recebeu coordenada exata; quatro ficaram sem correspondência segura. A migração 017 permite que o worker execute o predicado de administrador chamado pelo trigger de proteção, sem conceder a condição de administrador.

Com autorização do responsável, o anúncio Urbaniza 3653524 foi publicado após validação de endereço exato, município, tipo, 107 m², descrição, nove fotos, oferta ativa de R$ 300 mil e ausência de duplicidade pendente. A operação foi testada com rollback antes da aplicação. Os demais 1.065 importados continuam em revisão; a importação agendada e a publicação geral por fonte continuam desabilitadas.

## Campos futuros

As medidas privativa/útil, construída, total e terreno, juntamente com suas evidências, já permanecem nos metadados. Também foram preservadas fichas e seções adicionais publicadas pelas fontes. Para futuros campos e filtros, avaliar:

- Dimensões por lado do terreno e topografia.
- Suítes, cômodos adicionais, número do andar e elevador.
- Condomínio, IPTU, mobília e estado de conservação.
- Financiamento, escritura, averbação e condições de permuta.
- Orientação solar, energia solar, piscina, anexos e outras características.
- Infraestrutura e serviços próximos, mantendo sua origem.

Não tratar automaticamente cada trecho livre como um campo confirmado. A próxima etapa pode definir a taxonomia e os controles de edição/exibição usando os dados preservados.
