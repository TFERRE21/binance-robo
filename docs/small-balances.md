# Pequenos saldos → USDT

A seção "Pequenos saldos" usa exclusivamente a carteira Binance Spot e o limite existente de menos de 5 USDT por ativo. Não compra ativos para completar o mínimo de uma ordem nem converte em BNB.

- A consulta usa o endpoint oficial de poeira com `targetAsset=USDT` e `accountType=SPOT`. Lê as quantidades informadas pela própria Binance, estima o crédito líquido e separa a taxa. Se a consulta de poeira não retornar um ativo, consulta o Convert para saldos com valuation Spot verificável (até seis cotações por consulta).
- O usuário seleciona até dez moedas e confirma a lista e a conta. A prévia armazenada no PostgreSQL expira após três minutos. As chaves ficam no servidor; a prévia vincula usuário, conta e fingerprint das credenciais.
- Reconsulta a carteira antes de cada execução, ignora saldo alterado, ativo protegido e cotação que piorou mais de 2% ou ultrapassou o limite. Não executa com robô em funcionamento na conta. Bloqueia novas tentativas de uma conversão ainda não confirmada.
- A rota de poeira envia os ativos elegíveis selecionados em uma única chamada usando a lista separada por vírgulas no parâmetro string `asset`, para respeitar o limite de uma conversão por hora informado pela Binance. A API oficial especifica o campo string, sem exemplo multiativo no endpoint novo; o formato em lote precisa ser confirmado em produção. Nenhuma alternativa de mutação é tentada após falha.
- Requisições assinadas usam uma única query string percent-encoded, com HMAC-SHA256 calculado antes do envio sobre os bytes exatos; não repetem uma mutação automaticamente se a assinatura for recusada. A conversão em lote continua sujeita à confirmação pela Binance em produção.
- Em Binance Convert, consulta status da ordem após aceitar a cotação e registra sucesso somente após confirmação. A poeira usa a resposta de transferência por ativo. Estado incerto é preservado e requer conferência do extrato pelo usuário.
- O saldo real jamais é movimentado durante a consulta; testes usam respostas simuladas. A API pode recusar moedas, cotas e permissões. Não operar concomitantemente a mesma carteira por fora do sistema: a API de poeira recebe ativos, não quantidades individuais.

Referências:
- https://developers.binance.com/en/docs/catalog/core-trading-wallet/api/rest-api/asset#dust-convert
- https://developers.binance.com/en/docs/catalog/core-trading-convert/api/rest-api/trade
- https://www.binance.com/pt-BR/support/faq/detail/360003012371
