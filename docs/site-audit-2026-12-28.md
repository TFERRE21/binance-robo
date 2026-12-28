# Varredura CriptoPro — 28/12/2026

## Escopo e resultados
Revisão do código das 19 páginas HTML do diretório público, scripts de navegador, destinos de navegação e fluxos principais de conta, notificações, cadastro, pagamento, suporte, gráficos, mercado e Grid Spot. Verificação automatizada de IDs estáticos únicos, destinos internos, âncoras, campos com labels e sintaxe JavaScript. Os testes existentes cobrem também partes da API, conciliação de ordens, permissões, carteira e serviços de alertas. Isso não é um teste de penetração, auditoria regulatória, validação do servidor de produção nem transação real.

## Ajustado nesta atualização
- Minha conta concentra a identificação retornada pela API autenticada, contato, preferências do robô, diagnóstico do aparelho e histórico pesquisável. O atalho superior e o badge continuam disponíveis. O antigo hash de notificações continua válido; novos alertas levam ao histórico.
- Pesquisa sem distinção de acentos, filtros por evento e não lidas; contagem integral de não lidas e indicação dos até 100 últimos registros de 30 dias. Falhas de consulta não apagam o histórico já carregado.
- Preferências e telefone permanecem bloqueados enquanto a primeira leitura não é confirmada; gravação exige ação explícita. Nenhum alerta ou preferência é ativado pela atualização. Diagnósticos pouco usados foram agrupados.
- Cadastro e página de confirmação de pagamento apontam para o painel atual, que mantém a verificação de acesso. Páginas antigas não foram removidas para preservar compatibilidade.
- Removidos depoimentos fictícios de demonstração da entrada pública. Todas as páginas HTML são explicitamente no-cache/no-store.
- Atendimento público mantém acesso antes do login, com validação de mensagem (1000 caracteres), limite local de 60 requisições por minuto e 4 simultâneas por processo, timeout de 20 segundos para o provedor e mensagens genéricas de falha. Não depende de IP informado pelo cliente. O navegador envia apenas a mensagem usada pelo endpoint, não o histórico ignorado; aviso para não compartilhar credenciais.
- Não foram alteradas estratégias, valores, ordens, posições, permissões de negociação, regras de assinatura ou ativação de canais.

## Próximas prioridades (não implementadas)
1. Segurança/infraestrutura: rate limit compartilhado na borda para login, reset, suporte e endpoints públicos, alertas de abuso e disponibilidade; revisar proxies e limites, autenticação multifator e revogação de sessões. O limite em memória não é compartilhado entre réplicas. Validar políticas e recuperação antes de mudar autenticação.
2. Operação: ambiente dedicado e autorização explícita de testes de integração somente-leitura, depois reconciliação controlada de ordens reais (parciais, concorrência, timeouts, reinícios). Não testar com capital de clientes. Monitorar atraso de cotação, da fila e de conciliação por conta. Rever a precisão líquida de custos e taxas externas na carteira e nos gráficos.
3. UX: consolidar progressivamente as rotas legadas (dashboard.html, painel.html, api.html) após verificar entradas, pagamento e APIs externas; reduzir consultas duplicadas no painel; revisar mensagens de falha e disponibilidade de FX, incluindo telas legadas; expandir acessibilidade, celular e internacionalização com cenários autenticados.
4. Atendimento/receita: painel de saúde por canal (sem expor segredos), validação de entrega real, funil de cadastro e pagamento com métricas honestas, cobrança e conciliação em modo de teste. Exchange e depósitos próprios continuam fora da navegação principal; não promover a operação de custódia até aprovação técnica, jurídica e do provedor.
