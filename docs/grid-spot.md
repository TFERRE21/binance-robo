# CriptoPro · Grid Spot (BTC/USDT)
 
Acesse **Grid Spot** no painel ou em **Mercado Spot**. O módulo está separado dos robôs existentes.

- Somente paper trading: não usa conta Binance, credenciais, saldo real ou endpoint de ordens.
- Configure capital virtual, faixa percentual (referente ao primeiro preço observado) ou preços fixos, de 2 a 100 grids e taxa estimada por operação. O capital por grid deve cobrir o mínimo de ordem atual retornado pelo catálogo Spot da Binance.
- A estratégia aritmética reserva capital USDT por intervalo. A compra virtual inicial de BTC suporta os níveis acima do preço inicial; cada venda libera o próximo ciclo, sem alavancagem ou reinvestimento automático.
- A proteção de stop loss, take profit (percentual ou preço) e recuo do patrimônio após lucro configurado encerra e liquida virtualmente a posição na cotação observada. 0 desativa o respectivo parâmetro. Encerrar manualmente congela o relatório sem inventar uma execução.
- O painel distingue patrimônio líquido marcado a mercado, resultado total, realizado, taxas e lucro dos ciclos completos (exclui venda de estoque inicial).
- A cada 15 s o servidor consulta uma amostra pública do BTC/USDT e reavalia as sessões. Reinícios não apagam as sessões; uma por usuário pode estar ativa. PostgreSQL cria a tabela automaticamente. Um compare-and-swap protege contra aplicação concorrente ou após encerramento. A tela não precisa permanecer aberta.
- O backtest usa até 180 candles fechados de 15m/1h/4h/1d; a faixa percentual é calculada a partir do primeiro fechamento, sem usar o preço futuro. Não presume a sequência intrabar, nem executa ordens reais.
- A coluna BRL usa a cotação atual USDT/BRL e não representa conversão histórica. Sem dados FX mostra indisponível.
- A simulação pressupõe execução nos níveis atravessados entre amostras, não modela livro de ofertas, latência, slippage, preenchimento parcial ou todos os filtros de quantidade. Pode divergir de uma execução real. Trailing up/recentralização automática não está implementado: a faixa é fixa; proteção de recuo se refere ao patrimônio.
- A interface exige a autenticação e a política comercial do painel. Nenhum usuário é inscrito automaticamente; clicar em Iniciar simulação inicia somente a sessão virtual.

Teste automatizado: `node --test test/gridSpot.test.js` (motor e integrações estáticas).
