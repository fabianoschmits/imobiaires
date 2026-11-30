# Revisão administrativa de importações

Entrar com a conta administradora no painel e escolher **Revisar importações**. O link também aparece em Importações automáticas como **Revisar e publicar imóveis**. Acesso direto: `/painel-revisao`.

1. Filtrar por fonte, estado ou título/endereço e selecionar um imóvel da fila.
2. Conferir a foto, a oferta e o link do anúncio original. Corrigir os campos destacados em vermelho. Avisos sobre informações opcionais não impedem a publicação.
3. Clicar na posição correta no mapa ou arrastar o marcador. Como alternativa, preencher latitude/longitude e clicar em **Aplicar coordenadas**. Marcar a confirmação de localização quando tiver conferido a posição real.
4. Usar **Salvar correções** para continuar a revisão depois. Essa ação não publica um imóvel em staging.
5. Usar **Publicar no mapa** após a conferência e confirmar a publicação. O banco valida município, localização, campos essenciais, duplicidade e disponibilidade da oferta. Somente o imóvel selecionado é publicado na base compartilhada com o site público.

A página exige autenticação de administrador no frontend e nas RPCs do banco. Usuários comuns não conseguem listar a fila nem publicar por essas RPCs. A origem manual é rejeitada pelo fluxo; os 13 imóveis manuais existentes foram preservados.

Migrations incrementais 013 e 014 aplicadas. Testes: 12 smoke tests Node, verificações SQL de autorização, paginação, publicação individual, coordenadas inválidas, preservação manual e proteção contra sincronização. As publicações de teste ocorreram somente em transações com rollback; nenhum anúncio real foi publicado nesta entrega. Navegador conferiu o link na conta admin, fila real de 1.066 imóveis, formulário, bloqueio sem localização e aplicação do marcador sem salvar coordenadas de teste.

Falhas de coleta que ainda não geraram um imóvel estão em uma seção separada com link para a fonte e solicitação de nova coleta. Não são publicadas como anúncios incompletos. Preços permanecem vinculados à fonte e são exibidos para conferência; a revisão edita os dados cadastrais e a localização.
