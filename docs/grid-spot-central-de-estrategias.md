# Grid Spot na Central de Estratégias

Em `/index.html?pagina=testes`, Grid Spot abre diretamente o formulário de backtest, sem abrir a página de operações reais. Os modelos EMA e os seus perfis continuam disponíveis nos respectivos cards.

## Uso
- Informe capital virtual em BRL ou USDT e digite/selecione um par Spot USDT ativo da Binance.
- Escolha 24h (5m, 289 fechamentos), 7d (15m, 673), 30d (1h, 721) ou 90d (4h, 541). Há um fechamento inicial e um final, de modo que a duração entre eles é exatamente o período selecionado. O último fechamento é o mais recente finalizado.
- Por padrão são usadas faixas simétricas de 5%, taxa ilustrativa de 0,10% por lado e até 8 grids, reduzidos automaticamente conforme capital mínimo e espaçamento das taxas. O usuário pode editar faixa percentual ou absoluta, quantidade de grades (desmarcar automático), taxa, stop e meta globais. Esses valores são parâmetros de simulação, não recomendações.
- Resultado: valor inicialmente simulado, patrimônio final líquido estimado, P/L e ROI, resultado realizado virtual, lucro dos ciclos completos, taxas incluindo estimativa de liquidação, USDT virtual restante, queda máxima, compras/vendas, comparação com comprar e manter até o mesmo encerramento. Gráfico de preço/candles com grades e marcadores, alternância P/L; até 500 últimas ordens virtuais paginadas.
- A conversão BRL utiliza a cotação pública atual USDTBRL aplicada tanto ao capital quanto ao resultado, não o câmbio histórico. Se faltar cotação, simulações em USDT continuam sem conversão em reais.
- Histórico descontínuo/curto é rejeitado. A rota aplica mínimo/máximo de ordem atualmente reportado no catálogo, mas não reproduz precisão de lote, latência, deslizamento ou liquidez históricos. O motor usa fechamentos e cruzamentos observados, não supõe ordem de movimentos intravela. Quando stop/meta virtual encerra cedo, o gráfico de mercado mantém o período completo e a curva P/L encerra na data virtual. Lucro dos ciclos não é lucro total. Não há previsão de rentabilidade.

## Segurança
GET /api/panel/controls/grid-pairs e POST /api/panel/controls/grid-backtest são autenticadas, com limites de consultas. O serviço utiliza exclusivamente catálogo, ticker e candles públicos, modo paper. Não consulta chaves privadas, saldo ou sessões de Grid, não persiste configurações reais, não cria ordens. Nenhum depósito ou compra real é necessário.
Nenhum novo segredo ou migração de banco é necessário.

## Validação
`node --test`: inclui períodos, candles fechados, conversão, ausência de dados, limites, contagem, P/L, taxas e execução dos manipuladores da interface com dados fictícios. Validação visual de navegador não foi possível no executor (binário Chromium ausente); validar em produção/staging, desktop e celular, além da consulta real à Binance.
