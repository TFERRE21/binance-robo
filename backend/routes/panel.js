const express = require("express");

const db = require("../services/db");
const authMiddleware = require("../middleware/auth");
const cryptoService = require("../services/cryptoService");

const Binance = require("binance-api-node").default;

const router = express.Router();
const {spotBalances}=require("../../publico/js/robot-capital");
const {readWalletTotal}=require("../services/binanceWalletTotal");
const {pairRate}=require("../services/notificationSummary");

// Read-only public market data, independent of order and position requests.
const {parseMarketSymbols,createPositionMarketService}=require("../services/positionMarket");
const positionMarket=createPositionMarketService();
const {validateCandleQuery,createPositionCandlesService}=require("../services/positionCandles");
const positionCandles=createPositionCandlesService();
router.get("/market/candles",authMiddleware,async(req,res)=>{
  const query=validateCandleQuery(req.query.symbol,req.query.interval);
  if(!query)return res.status(400).json({success:false,message:"Par ou intervalo inválido."});
  const data=await positionCandles.get(query.symbol,query.interval);
  if(!data)return res.status(503).json({success:false,message:"Candles Binance indisponíveis."});
  res.set("Cache-Control","private, no-store");
  return res.json({success:true,...data});
});

router.get("/market/variation",authMiddleware,async(req,res)=>{
  const symbols=parseMarketSymbols(req.query.symbols);
  if(!symbols)return res.status(400).json({success:false,message:"Informe de 1 a 10 pares válidos."});
  try{
    const tickers=await positionMarket.get(symbols);
    res.set("Cache-Control","private, no-store");
    return res.json({success:true,tickers,windowHours:24,source:"Binance Spot"});
  }catch{
    return res.status(503).json({success:false,message:"Variação de mercado indisponível."});
  }
});



// =========================================================
// OBTER CONTA DO USUÁRIO
// =========================================================

async function obterContaUsuario(userId, accountId) {

  const result = await db.query(
    `
      SELECT
        id,
        user_id,
        name,
        api_key_encrypted,
        api_secret_encrypted,
        active,
        created_at,
        updated_at
      FROM binance_accounts
      WHERE id = $1
      AND user_id = $2
    `,
    [
      accountId,
      userId
    ]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return result.rows[0];
}


// =========================================================
// CRIAR CLIENT BINANCE
// =========================================================

function criarCliente(account) {

  const apiKey =
    cryptoService.decrypt(
      account.api_key_encrypted
    );

  const apiSecret =
    cryptoService.decrypt(
      account.api_secret_encrypted
    );

  return Binance({
    apiKey,
    apiSecret
  });
}


// Read-only 15-day activity for the selected account. It never places or cancels an order.
router.get("/position-history/:id",authMiddleware,require("../services/accountSecurity").limit("position-history",5,60,40),async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  try{
    const id=String(req.params.id),extra=String(req.query.symbol||"").trim().toUpperCase(),history=require("../services/positionHistory");
    if(!/^[1-9]\d{0,17}$/.test(id)||(extra&&!history.validSymbol(extra)))return res.status(400).json({success:false,message:"Conta ou par inválido."});
    const account=await obterContaUsuario(req.user.id,id);
    if(!account?.active)return res.status(404).json({success:false,message:"Conta Binance ativa não encontrada."});
    const data=await require("../services/positionHistoryReader").get(req.user.id,id,criarCliente(account),account.api_key_encrypted+":"+account.api_secret_encrypted,extra);
    return res.json({success:true,account:{id,name:account.name},...data});
  }catch(e){return res.status(e.safe?e.status||400:503).json({success:false,message:e.safe?e.message:"Histórico Binance temporariamente indisponível."});}
});

// =========================================================
// CONVERTER NÚMERO
// =========================================================

function numero(value) {

  const n = Number(value);

  return Number.isFinite(n)
    ? n
    : 0;
}


// =========================================================
// ARREDONDAR QUANTIDADE
// =========================================================

function ajustarQuantidade(
  quantidade,
  stepSize
) {

  quantidade = numero(quantidade);
  stepSize = numero(stepSize);

  if (
    quantidade <= 0 ||
    stepSize <= 0
  ) {
    return quantidade;
  }

  const casas =
    Math.max(
      0,
      (
        String(stepSize)
          .split(".")[1] || ""
      ).length
    );

  const ajustada =
    Math.floor(
      quantidade / stepSize
    ) * stepSize;

  return Number(
    ajustada.toFixed(casas)
  );
}


// =========================================================
// OBTER FILTROS DO SÍMBOLO
// =========================================================

async function obterFiltros(
  client,
  symbol
) {

  const info =
    await client.exchangeInfo();

  const mercado =
    info.symbols.find(
      (item) =>
        item.symbol === symbol
    );

  if (!mercado) {
    return null;
  }

  const lotSize =
    mercado.filters.find(
      (filter) =>
        filter.filterType === "LOT_SIZE"
    );

  const minNotionalFilter =
    mercado.filters.find(
      (filter) =>
        filter.filterType === "MIN_NOTIONAL"
    );

  const notionalFilter =
    mercado.filters.find(
      (filter) =>
        filter.filterType === "NOTIONAL"
    );

  const minNotional =
    minNotionalFilter?.minNotional ||
    notionalFilter?.minNotional ||
    0;

  return {

    symbol:
      mercado.symbol,

    status:
      mercado.status,

    baseAsset:
      mercado.baseAsset,

    quoteAsset:
      mercado.quoteAsset,

    priceTickSize:
      mercado.filters.find(filter=>filter.filterType==="PRICE_FILTER")?.tickSize || null,

    stepSize:
      numero(
        lotSize?.stepSize
      ),

    minQty:
      numero(
        lotSize?.minQty
      ),

    minNotional:
      numero(
        minNotional
      )

  };
}


// =========================================================
// CALCULAR PREÇO MÉDIO
// =========================================================

async function calcularPrecoMedio(
  client,
  symbol,
  quantidadeAtual,
  filtrosInformados = null
) {

  try {

    const filtros =
      filtrosInformados ||
      await obterFiltros(client, symbol);

    const baseAsset =
      String(filtros?.baseAsset || "").toUpperCase();

    const quoteAsset =
      String(filtros?.quoteAsset || "").toUpperCase();

    if (!baseAsset || !quoteAsset) {
      return null;
    }

    /*
     * Reconstrói o custo da posição atual.
     *
     * BUY  -> aumenta quantidade e custo.
     * SELL -> reduz a posição pelo custo médio vigente.
     * Quando a posição chega a zero, uma nova posição começa.
     *
     * Isso evita o cálculo incorreto:
     * (compras - vendas) / saldo atual
     */

    const trades =
      await client.myTrades({
        symbol,
        limit: 1000
      });

    if (
      !Array.isArray(trades) ||
      trades.length === 0
    ) {
      return null;
    }

    const ordenados =
      [...trades].sort(
        (a, b) => {

          const tempoA =
            numero(a.time);

          const tempoB =
            numero(b.time);

          if (
            tempoA !== tempoB
          ) {
            return tempoA - tempoB;
          }

          return (
            numero(a.id) -
            numero(b.id)
          );
        }
      );

    let quantidadePosicao = 0;
    let custoPosicao = 0;

    const EPSILON = 1e-12;

    for (
      const trade
      of ordenados
    ) {

      const qty =
        numero(
          trade.qty
        );

      const quoteQty =
        numero(
          trade.quoteQty
        );

      const commission =
        numero(
          trade.commission
        );

      const commissionAsset =
        String(
          trade.commissionAsset || ""
        ).toUpperCase();


      if (
        qty <= 0 ||
        quoteQty < 0
      ) {
        continue;
      }


      // ===================================================
      // COMPRA
      // ===================================================

      if (
        trade.isBuyer
      ) {

        let quantidadeRecebida =
          qty;

        let custoCompra =
          quoteQty;


        /*
         * Taxa cobrada no ativo comprado:
         * a quantidade efetivamente recebida é menor.
         */

        if (
          commission > 0 &&
          commissionAsset === baseAsset
        ) {

          quantidadeRecebida =
            Math.max(
              0,
              qty - commission
            );
        }


        /*
         * Taxa cobrada no ativo de cotação:
         * entra no custo da posição.
         */

        if (
          commission > 0 &&
          commissionAsset === quoteAsset
        ) {

          custoCompra +=
            commission;
        }


        if (
          quantidadeRecebida > 0
        ) {

          quantidadePosicao +=
            quantidadeRecebida;

          custoPosicao +=
            custoCompra;
        }


      // ===================================================
      // VENDA
      // ===================================================

      } else {

        let quantidadeVendida =
          qty;


        /*
         * Se a comissão da venda foi cobrada no
         * ativo base, ela também sai da posição.
         */

        if (
          commission > 0 &&
          commissionAsset === baseAsset
        ) {

          quantidadeVendida +=
            commission;
        }


        if (
          quantidadeVendida <= 0 ||
          quantidadePosicao <= EPSILON
        ) {
          continue;
        }


        /*
         * Na venda parcial removemos o custo médio
         * correspondente à quantidade vendida.
         *
         * NÃO subtraímos quoteQty do custo restante.
         */

        const quantidadeRemovida =
          Math.min(
            quantidadeVendida,
            quantidadePosicao
          );

        const custoMedioAtual =
          custoPosicao /
          quantidadePosicao;

        custoPosicao -=
          custoMedioAtual *
          quantidadeRemovida;

        quantidadePosicao -=
          quantidadeRemovida;


        if (
          quantidadePosicao <= EPSILON
        ) {

          quantidadePosicao = 0;
          custoPosicao = 0;
        }
      }
    }


    if (
      quantidadeAtual <= 0 ||
      quantidadePosicao <= 0 ||
      custoPosicao <= 0
    ) {

      return null;
    }


    /*
     * Se o histórico da Binance não consegue reconstruir
     * o saldo atual, não inventamos um preço médio.
     *
     * Isso pode ocorrer, por exemplo, se parte do ativo
     * veio de depósito externo ou se o histórico retornado
     * não contém trades antigos suficientes.
     */

    const tolerancia =
      Math.max(
        1e-8,
        Number(
          quantidadeAtual || 0
        ) * 0.01
      );


    if (
      Math.abs(
        quantidadePosicao -
        Number(quantidadeAtual)
      ) > tolerancia
    ) {

      console.warn(
        `PREÇO MÉDIO | ${symbol} | histórico não reconstrói exatamente o saldo atual | histórico=${quantidadePosicao} | saldo=${quantidadeAtual} | diferença=${Math.abs(quantidadePosicao - Number(quantidadeAtual))}`
      );

      return null;
    }


    return (
      custoPosicao /
      quantidadePosicao
    );


  } catch (error) {

    console.error(
      "ERRO AO CALCULAR PREÇO MÉDIO:",
      error
    );

    return null;
  }
}


// =========================================================
// CONTA — DADOS PRINCIPAIS
// =========================================================

router.get(
  "/account/:id",
  authMiddleware,
  async (req, res) => {

    try {

      const account =
        await obterContaUsuario(
          req.user.id,
          req.params.id
        );

      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada para este usuário."

        });
      }

      if (!account.active) {

        return res.status(400).json({

          success: false,

          message:
            "Esta conta Binance está inativa."

        });
      }

      const client =
        criarCliente(account);

      const [info, prices, wallet] = await Promise.all([
        client.accountInfo(), client.prices(), readWalletTotal(account).catch(()=>null)
      ]);
      const usdtBrl=pairRate(prices,"USDT","BRL")||null;

      let patrimonioUSDT = 0;
      let valorAtivosLivresUSDT = 0;
      const spot=spotBalances(info.balances);
      let bloqueadoUSDT = 0;

      const ativos = [];


      for (
        const balance
        of info.balances || []
      ) {

        const free =
          numero(balance.free);

        const locked =
          numero(balance.locked);

        const total =
          free + locked;

        if (
          total <= 0
        ) {
          continue;
        }


        const asset = String(balance.asset || "").toUpperCase();
        const pricingAsset = asset.replace(/^LD/, "");


        let precoUSDT = 0;


        if (
          pricingAsset === "USDT"
        ) {

          precoUSDT = 1;

        } else {

          precoUSDT =
            numero(
              prices[
                `${pricingAsset}USDT`
              ]
            );

        }


        // =================================================
        // TENTAR VIA BTC
        // =================================================

        if (
          precoUSDT <= 0
        ) {

          const btcPrice =
            numero(
              prices[
                `${pricingAsset}BTC`
              ]
            );

          const btcUSDT =
            numero(
              prices.BTCUSDT
            );

          if (
            btcPrice > 0 &&
            btcUSDT > 0
          ) {

            precoUSDT =
              btcPrice *
              btcUSDT;

          }
        }


        // =================================================
        // SEM PREÇO
        // =================================================

        if (
          precoUSDT <= 0
        ) {

          ativos.push({

            asset,

            free,

            locked,

            total,

            precoUSDT: 0,

            valorUSDT: 0,

            priceUnavailable: true

          });

          continue;
        }


        const valorTotal =
          total *
          precoUSDT;

        const valorFree =
          free *
          precoUSDT;

        const valorLocked =
          locked *
          precoUSDT;


        patrimonioUSDT +=
          valorTotal;

        valorAtivosLivresUSDT +=
          valorFree;

        bloqueadoUSDT +=
          valorLocked;


        ativos.push({

          asset,

          free,

          locked,

          total,

          precoUSDT,

          valorUSDT:
            valorTotal,

          priceUnavailable:
            false

        });

      }


      ativos.sort(
        (a, b) =>
          b.valorUSDT -
          a.valorUSDT
      );


      return res.json({

        success: true,

        account: {

          id:
            account.id,

          name:
            account.name,

          active:
            account.active

        },

        summary: {

          patrimonioUSDT: wallet?.totalUsdt ?? patrimonioUSDT,
          patrimonioSpotUSDT: patrimonioUSDT,
          patrimonioScope: wallet ? "wallet_total" : "spot_only",
          patrimonioComplete: wallet !== null,
          walletBalances: wallet?.wallets ?? [],
          walletObservedAt: wallet?.observedAt ?? null,
          usdtBrl,

          disponivelUSDT: spot.freeUsdt,
          usdtSpotLivre: spot.freeUsdt,
          usdtSpotBloqueado: spot.lockedUsdt,
          ldUsdt: spot.ldUsdt,
          valorAtivosLivresUSDT,

          bloqueadoUSDT,

          totalAtivos:
            ativos.length

        },

        ativos

      });


    } catch (error) {

      console.error(
        "ERRO AO CARREGAR PAINEL:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Não foi possível carregar os dados do painel."

      });

    }

  }
);


// =========================================================
// OPERAÇÃO DA CONTA
// =========================================================

router.get(
  "/operation/:id",
  authMiddleware,
  async (req, res) => {

    try {

      const account =
        await obterContaUsuario(
          req.user.id,
          req.params.id
        );

      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada."

        });
      }


      const symbol =
        String(
          req.query.symbol || ""
        ).toUpperCase();


      if (!symbol) {

        return res.status(400).json({

          success: false,

          message:
            "Informe o símbolo da operação."

        });
      }


      const client =
        criarCliente(account);


      const info =
        await client.accountInfo();


      const prices =
        await client.prices();


      const ticker =
        numero(
          prices[symbol]
        );


      const filtros =
        await obterFiltros(
          client,
          symbol
        );


      if (!filtros) {

        return res.status(404).json({

          success: false,

          message:
            `Símbolo ${symbol} não encontrado na Binance.`

        });
      }


      const baseAsset =
        filtros.baseAsset;


      const balances = info.balances || [];
      const balance = balances.find(item => item.asset === baseAsset && (numero(item.free) + numero(item.locked)) > 0)
        || balances.find(item => item.asset === "LD" + baseAsset)
        || balances.find(item => item.asset === baseAsset);


      const quantidade =
        numero(
          balance?.free
        );


      const bloqueada =
        numero(
          balance?.locked
        );


      const quantidadeTotal =
        quantidade +
        bloqueada;


      /*
       * FONTE PRINCIPAL DA OPERAÇÃO DO ROBÔ:
       * quando existe uma posição OPEN registrada pelo motor,
       * usamos o preço REAL da compra e o TP REAL calculado no
       * momento da entrada. Não usamos o preço médio genérico
       * da Binance para representar a entrada do robô.
       *
       * Isso garante que:
       * COMPRA = buy_price da ordem executada pelo robô
       * VENDA/TP = tp_price calculado pela configuração do robô
       * ATUAL = ticker em tempo real da Binance
       */
      const robotOperationResult =
        await db.query(
          `
            SELECT
              id,
              robot_id,
              buy_order_id,
              tp_order_id,
              buy_price,
              quantity,
              tp_price,
              stop_price,
              opened_at
            FROM robot_operations
            WHERE user_id = $1
              AND account_id = $2
              AND symbol = $3
              AND status = 'OPEN'
            ORDER BY opened_at DESC, id DESC
            LIMIT 1
          `,
          [
            req.user.id,
            req.params.id,
            symbol
          ]
        );

      const robotOperation =
        robotOperationResult.rows[0] || null;

      const precoEntradaRobo =
        numero(robotOperation?.buy_price);

      const precoTpRobo =
        numero(robotOperation?.tp_price);

      /*
       * Horário real da ordem BUY da Binance.
       * Usado pelo gráfico para posicionar a seta no candle correto.
       */
      let robotBuyTime = null;
      if(robotOperation?.buy_order_id){
        try{
          const buyOrder = await client.getOrder({
            symbol,
            orderId: robotOperation.buy_order_id
          });
          robotBuyTime =
            Number(buyOrder?.transactTime || buyOrder?.time || 0) || null;
        }catch(_){}
      }

      // Common read-only Spot acquisition cost, shared with Mercado Spot.
      // Preserve the robot's actual recorded entry and legacy Earn view.
      let spotCost = null;
      if (precoEntradaRobo <= 0 && balance?.asset === baseAsset) {
        spotCost = await require("../services/spotMarketOrders").readBinancePositionCost(
          {id: symbol, base: baseAsset, quote: filtros.quoteAsset},
          {free: balance.free, locked: balance.locked},
          exactSymbol => client.myTrades({symbol: exactSymbol, limit: 1000})
        );
      }
      const precoMedio =
        precoEntradaRobo > 0
          ? precoEntradaRobo
          : spotCost
            ? (spotCost.averageEntry === null ? null : Number(spotCost.averageEntry))
            : await calcularPrecoMedio(client, symbol, quantidadeTotal, filtros);


      let pnlUSDT = null;
      let pnlPercentual = null;


      if (
        precoMedio &&
        quantidadeTotal > 0 &&
        ticker > 0
      ) {

        const custo =
          spotCost?.invested != null
            ? Number(spotCost.invested)
            : precoMedio * quantidadeTotal;

        const valorAtual =
          ticker *
          quantidadeTotal;


        pnlUSDT =
          valorAtual -
          custo;


        if (
          custo > 0
        ) {

          pnlPercentual =
            (
              pnlUSDT /
              custo
            ) * 100;

        }

      }


      const ordens =
        await client.openOrders({
          symbol
        });


      // Open buy limits are read from the same authenticated exchange snapshot.
      // Do not infer them from an order request or a local draft.
      const buyOrders = (ordens || [])
        .filter(order => order.side === "BUY" &&
          ["LIMIT", "LIMIT_MAKER"].includes(order.type) &&
          ["NEW", "PARTIALLY_FILLED"].includes(order.status))
        .map(order => ({
          orderId: order.orderId,
          symbol: order.symbol,
          price: numero(order.price),
          origQty: numero(order.origQty),
          executedQty: numero(order.executedQty),
          status: order.status,
          type: order.type
        }));

      const sellOrders =
        (
          ordens || []
        )
        .filter(
          (order) =>
            order.side === "SELL"
        )
        .map(
          (order) => ({

            orderId:
              order.orderId,

            symbol:
              order.symbol,

            price:
              numero(order.price),

            origQty:
              numero(order.origQty),

            executedQty:
              numero(order.executedQty),

            status:
              order.status,

            type:
              order.type,

            stopPrice: order.stopPrice,
            trailingDelta: order.trailingDelta,
            trailingTime: order.trailingTime,
            manualOrder: /^(?:cp|a|b)[a-f0-9]{32}$/.test(String(order.clientOrderId||"")),
            gridOrder: /^cpg/.test(String(order.clientOrderId||"")),
            orderListId: order.orderListId,

            time:
              order.time

          })
        );


      /*
       * Se o TP do robô existe no banco mas a ordem SELL ainda
       * não apareceu/foi recriada na Binance, mantém o alvo no
       * gráfico para não perder a referência da operação.
       */
      if (
        sellOrders.length === 0 &&
        precoTpRobo > 0 &&
        quantidadeTotal > 0
      ) {
        sellOrders.push({
          orderId:
            robotOperation?.tp_order_id
              ? String(robotOperation.tp_order_id)
              : "ROBO-TP",

          symbol,

          price:
            precoTpRobo,

          origQty:
            numero(robotOperation?.quantity) || quantidadeTotal,

          executedQty: 0,

          status:
            "ALVO DO ROBÔ",

          type:
            "LIMIT",

          time:
            robotOperation?.opened_at || null,

          robotTarget: true,
          positionId: robotOperation?.id
        });
      }


      const currentValue =
        ticker *
        quantidadeTotal;


      return res.json({

        success: true,

        operation: {

          symbol,

          baseAsset,

          quoteAsset:
            filtros.quoteAsset,

          currentPrice:
            ticker,

          quantity:
            quantidade,

          lockedQuantity:
            bloqueada,

          totalQuantity:
            quantidadeTotal,

          averageEntry:
            precoMedio,
          spotCostStatus: spotCost?.costStatus || null,
          spotCostMethod: spotCost?.costMethod || null,
          spotCostDifferencePct: spotCost?.differencePct || null,
          spotCostInvested: spotCost?.invested || null,
          spotExecutionAverage: spotCost?.executionAverage || null,
          spotLastPurchase: spotCost?.lastPurchase || null,

          /*
           * Dados exatos da posição registrada pelo robô.
           * O frontend usa estes campos para desenhar os pontos
           * COMPRA e VENDA/TP no gráfico.
           */
          robotOperationId:
            robotOperation?.id || null,

          robotId:
            robotOperation?.robot_id || null,

          robotEntryPrice:
            precoEntradaRobo || null,

          robotTpPrice:
            precoTpRobo || null,

          robotStopPrice:
            numero(robotOperation?.stop_price) || null,

          robotBuyOrderId:
            robotOperation?.buy_order_id || null,

          robotBuyTime:
            robotBuyTime,

          robotTpOrderId:
            robotOperation?.tp_order_id || null,

          robotOpenedAt:
            robotOperation?.opened_at || null,

          currentValue,

          pnlUSDT,

          pnlPercentual,

          priceTickSize:
            filtros.priceTickSize,

          minQty:
            filtros.minQty,

          stepSize:
            filtros.stepSize,

          minNotional:
            filtros.minNotional,

          sellOrders,
          buyOrders

        }

      });


    } catch (error) {

      console.error(
        "ERRO AO CARREGAR OPERAÇÃO:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Não foi possível carregar a operação."

      });

    }

  }
);


// =========================================================
// PRÉVIA DE VENDA
// =========================================================

router.get(
  "/manual/preview",
  authMiddleware,
  async (req, res) => {

    try {

      const account =
        await obterContaUsuario(
          req.user.id,
          req.query.account
        );


      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada."

        });
      }


      const symbol =
        String(
          req.query.symbol || ""
        ).toUpperCase();


      if (!symbol) {

        return res.status(400).json({

          success: false,

          message:
            "Informe o símbolo."

        });
      }


      const client =
        criarCliente(account);


      const info =
        await client.accountInfo();


      const prices =
        await client.prices();


      const filtros =
        await obterFiltros(
          client,
          symbol
        );


      if (!filtros) {

        return res.status(404).json({

          success: false,

          message:
            "Símbolo não encontrado."

        });
      }


      const balance =
        (
          info.balances || []
        ).find(
          (item) =>
            String(
              item.asset
            ).replace(
              /^LD/,
              ""
            ) === filtros.baseAsset
        );


      const quantidade =
        ajustarQuantidade(
          balance?.free,
          filtros.stepSize
        );


      const precoAtual =
        numero(
          prices[symbol]
        );


      const valorEstimado =
        quantidade *
        precoAtual;


      return res.json({

        success: true,

        preview: {

          symbol,

          asset:
            filtros.baseAsset,

          quantity:
            quantidade,

          price:
            precoAtual,

          estimatedValue:
            valorEstimado,

          minQty:
            filtros.minQty,

          minNotional:
            filtros.minNotional,

          stepSize:
            filtros.stepSize,

          valid:
            quantidade >= filtros.minQty &&
            valorEstimado >= filtros.minNotional

        }

      });


    } catch (error) {

      console.error(
        "ERRO NA PRÉVIA DE VENDA:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Não foi possível preparar a prévia da venda."

      });

    }

  }
);


// =========================================================
// CANCELAR VENDA ATIVA
// =========================================================

router.post(
  "/manual/cancel-sell",
  authMiddleware,
  async (req, res) => {

    try {

      const {
        accountId,
        symbol
      } = req.body;


      const account =
        await obterContaUsuario(
          req.user.id,
          accountId
        );


      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada."

        });
      }


      if(await require("../services/gridSpotReal").hasActive(req.user.id,accountId)){
        return res.status(409).json({success:false,message:"Encerre o Grid Spot real desta API antes de negociar manualmente."});
      }

      const symbolUpper =
        String(
          symbol || ""
        ).toUpperCase();


      if (!symbolUpper) {

        return res.status(400).json({

          success: false,

          message:
            "Informe o símbolo."

        });
      }


      const client =
        criarCliente(account);


      const abertas =
        await client.openOrders({
          symbol:
            symbolUpper
        });


      const sells =
        (
          abertas || []
        ).filter(
          (order) =>
            order.side === "SELL"
        );


      if (
        sells.length === 0
      ) {

        return res.json({

          success: true,

          cancelled: 0,

          message:
            "Não existem ordens SELL abertas."

        });
      }


      const resultados = [];


      for (
        const order
        of sells
      ) {

        const resultado =
          await client.cancelOrder({

            symbol:
              order.symbol,

            orderId:
              order.orderId

          });


        resultados.push(
          resultado
        );

      }


      return res.json({

        success: true,

        cancelled:
          resultados.length,

        orders:
          resultados,

        message:
          `${resultados.length} ordem(ns) SELL cancelada(s).`

      });


    } catch (error) {

      console.error(
        "ERRO AO CANCELAR VENDA:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Não foi possível cancelar as ordens SELL."

      });

    }

  }
);


// =========================================================
// VENDA MANUAL REAL
// =========================================================

router.post(
  "/manual/sell",
  authMiddleware,
  async (req, res) => {

    try {

      const {
        accountId,
        symbol,
        quantity,
        confirmation
      } = req.body;


      // ===================================================
      // CONFIRMAÇÃO
      // ===================================================

      if (
        confirmation !==
        "CONFIRMAR VENDA"
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Confirmação de venda inválida."

        });
      }


      const account =
        await obterContaUsuario(
          req.user.id,
          accountId
        );


      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada."

        });
      }


      if(await require("../services/gridSpotReal").hasActive(req.user.id,accountId)){
        return res.status(409).json({success:false,message:"Encerre o Grid Spot real desta API antes de negociar manualmente."});
      }

      const symbolUpper =
        String(
          symbol || ""
        ).toUpperCase();


      if (!symbolUpper) {

        return res.status(400).json({

          success: false,

          message:
            "Informe o símbolo."

        });
      }


      const client =
        criarCliente(account);


      const filtros =
        await obterFiltros(
          client,
          symbolUpper
        );


      if (!filtros) {

        return res.status(404).json({

          success: false,

          message:
            "Símbolo não encontrado."

        });
      }


      const info =
        await client.accountInfo();


      const balance =
        (
          info.balances || []
        ).find(
          (item) =>
            String(
              item.asset
            ).replace(
              /^LD/,
              ""
            ) === filtros.baseAsset
        );


      const saldoDisponivel =
        numero(
          balance?.free
        );


      const requestedQuantity =
        numero(
          quantity
        );


      const quantidade =
        ajustarQuantidade(
          Math.min(
            requestedQuantity,
            saldoDisponivel
          ),
          filtros.stepSize
        );


      if (
        quantidade <= 0
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Quantidade disponível insuficiente."

        });
      }


      if (
        quantidade <
        filtros.minQty
      ) {

        return res.status(400).json({

          success: false,

          message:
            `Quantidade abaixo do mínimo permitido: ${filtros.minQty}.`

        });
      }


      const prices =
        await client.prices();


      const preco =
        numero(
          prices[symbolUpper]
        );


      if (
        preco <= 0
      ) {

        return res.status(400).json({

          success: false,

          message:
            "Não foi possível obter o preço atual."

        });
      }


      const valor =
        quantidade *
        preco;


      if (
        valor <
        filtros.minNotional
      ) {

        return res.status(400).json({

          success: false,

          message:
            `Valor da ordem abaixo do mínimo permitido: ${filtros.minNotional}.`

        });
      }


      // ===================================================
      // VENDA REAL
      // ===================================================

      const order =
        await client.order({

          symbol:
            symbolUpper,

          side:
            "SELL",

          type:
            "MARKET",

          quantity:
            quantidade

        });


      return res.json({

        success: true,

        message:
          "Venda enviada para a Binance.",

        order

      });


    } catch (error) {

      console.error(
        "ERRO NA VENDA MANUAL:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          error?.message ||
          "Não foi possível executar a venda."

      });

    }

  }
);


// =========================================================
// GRÁFICO
// =========================================================

router.get(
  "/chart",
  authMiddleware,
  async (req, res) => {

    try {

      const accountId =
        String(
          req.query.account || ""
        );


      const symbol =
        String(
          req.query.symbol ||
          "BTCUSDT"
        ).toUpperCase();


      const interval =
        String(
          req.query.interval ||
          "15m"
        );


      const account =
        await obterContaUsuario(
          req.user.id,
          accountId
        );


      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada."

        });
      }


      const client =
        criarCliente(account);


      const candles =
        await client.candles({

          symbol,

          interval,

          limit: 300

        });


      return res.json({

        success: true,

        symbol,

        interval,

        candles:
          candles.map(
            (candle) => ({

              time:
                Math.floor(
                  Number(
                    candle.openTime
                  ) / 1000
                ),

              open:
                numero(
                  candle.open
                ),

              high:
                numero(
                  candle.high
                ),

              low:
                numero(
                  candle.low
                ),

              close:
                numero(
                  candle.close
                )

            })
          )

      });


    } catch (error) {

      console.error(
        "ERRO AO CARREGAR GRÁFICO:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Não foi possível carregar o gráfico."

      });

    }

  }
);


// =========================================================
// STATUS
// =========================================================

router.get(
  "/status/:id",
  authMiddleware,
  async (req, res) => {

    try {

      const account =
        await obterContaUsuario(
          req.user.id,
          req.params.id
        );


      if (!account) {

        return res.status(404).json({

          success: false,

          message:
            "Conta Binance não encontrada."

        });
      }


      return res.json({

        success: true,

        connected:
          account.active === true,

        account: {

          id:
            account.id,

          name:
            account.name,

          active:
            account.active

        }

      });


    } catch (error) {

      console.error(
        "ERRO AO CONSULTAR STATUS:",
        error
      );

      return res.status(500).json({

        success: false,

        message:
          "Erro ao consultar status."

      });

    }

  }
);


// =========================================================
// EXPORTAR
// =========================================================

// Manual Spot orders: all order values are revalidated server-side. Preview is
// single-use and scoped to the authenticated user and the selected account.
const spotOrders = require("../services/manualSpotOrders");
const orderCrypto = require("crypto");
const manualPreviews = new Map();
const previewTTL = 120000;
function pruneManualPreviews(){
  const now=Date.now();
  for(const [key,value] of manualPreviews) if(value.expires<=now)manualPreviews.delete(key);
}
async function manualSpotContext(req,input){
  const userId=req.user.id||req.user.userId;
  const accountId=String(input.accountId||"");
  const symbol=String(input.symbol||"").toUpperCase();
  if(!/^\d{1,10}$/.test(accountId)||!/^[A-Z0-9]{4,30}$/.test(symbol)||symbol==="CVPUSDT")
    throw spotOrders.invalid("Informe uma conta e um par válidos.");
  const account=await obterContaUsuario(userId,accountId);
  if(!account||!account.active)throw spotOrders.invalid("Conta Binance ativa não encontrada.",404);
  const client=criarCliente(account);
  const [info,marketInfo,prices,robot]=await Promise.all([
    client.accountInfo(),client.exchangeInfo(),client.prices({symbol}),
    db.query(`SELECT 1 FROM robot_operations o JOIN robot_configs c
       ON c.user_id=o.user_id AND c.account_id=o.account_id AND c.robot_id=o.robot_id
       WHERE o.user_id=$1 AND o.account_id=$2 AND o.symbol=$3 AND o.status='OPEN' AND c.running=true LIMIT 1`,
       [userId,accountId,symbol])
  ]);
  if(await require("../services/gridSpotReal").hasActive(userId,accountId))throw spotOrders.invalid("Encerre o Grid Spot real desta API antes de negociar manualmente.",409);
  if(info.canTrade===false)throw spotOrders.invalid("A API não tem autorização para negociar Spot.");
  const market=marketInfo.symbols.find(m=>m.symbol===symbol);
  if(!market||market.status!=="TRADING"||market.isSpotTradingAllowed===false)
    throw spotOrders.invalid("Par Spot indisponível.",404);
  // Only the exact Spot asset; LD tokens and locked balances are not spendable.
  const balance=info.balances.find(b=>b.asset===market.baseAsset)||{free:"0",locked:"0"};
  const ticker=prices[symbol];
  if(!ticker||!(Number(ticker)>0))throw spotOrders.invalid("Cotação atual indisponível.");
  return {userId,accountId,symbol,account,client,market,balance,ticker,commissionRates:info.commissionRates,robotRunning:robot.rows.length>0};
}
function sendManualSpotError(res,error){
  if(error.safe)return res.status(error.status||400).json({success:false,message:error.message});
  // Don't log exchange request data, signatures or credentials.
  console.error("[MANUAL SPOT] Falha na consulta ou execução.");
  return res.status(502).json({success:false,message:"Não foi possível consultar a Binance. Atualize o painel e tente novamente."});
}
router.get("/manual/order-options",authMiddleware,async(req,res)=>{
  try{
    const c=await manualSpotContext(req,req.query);
    res.json({success:true,options:{...spotOrders.marketDetails(c.market,c.balance,c.ticker),accountName:c.account.name,robotRunning:c.robotRunning}});
  }catch(e){sendManualSpotError(res,e);}
});
router.post("/manual/order-preview",authMiddleware,async(req,res)=>{
  try{
    const c=await manualSpotContext(req,req.body);
    if(c.robotRunning)throw spotOrders.invalid("Esta posição é gerenciada por um robô ativo. Pare o robô antes de criar uma ordem manual.",409);
    let profit=null;
    const input={type:req.body.type,quantity:req.body.quantity,price:req.body.price,stopPrice:req.body.stopPrice,takeProfit:req.body.takeProfit,trailingPercent:req.body.trailingPercent};
    if(input.type==="TRAILING_PROFIT"){
      if(c.market.quoteAsset!=="USDT"&&req.body.targetMode==="BRL")throw spotOrders.invalid("Meta em reais disponível somente para pares USDT.");
      const total=Number(c.balance.free||0)+Number(c.balance.locked||0);
      const entry=await calcularPrecoMedio(c.client,c.symbol,total,c.market);
      if(!Number.isFinite(entry)||entry<=0)throw spotOrders.invalid("Não há um preço médio confiável no histórico. Use uma ordem com preço definido.");
      const entryText=entry.toFixed(18);
      let fx=null;
      if(c.market.quoteAsset==="USDT"){
        // BRL is required for a BRL target and optional for percentage targets.
        try{
          const rate=(await c.client.prices({symbol:"USDTBRL"})).USDTBRL;
          if(Number.isFinite(Number(rate))&&Number(rate)>0)fx=rate;
        }catch(e){if(req.body.targetMode==="BRL")throw e;}
      }
      input.activationPrice=spotOrders.profitActivation(c.market,{...input,target:req.body.target,targetMode:req.body.targetMode},entryText,fx);
      profit={entry:entryText,fx,mode:req.body.targetMode,target:String(req.body.target),activationPrice:input.activationPrice};
    }
    const validated=spotOrders.validate(c.market,c.balance,c.ticker,input);
    if(profit){
      // Only read commission data; preview still never places or changes orders.
      let rates=null;
      try{
        rates=await spotOrders.readSymbolCommission(cryptoService.decrypt(c.account.api_key_encrypted),cryptoService.decrypt(c.account.api_secret_encrypted),c.symbol);
      }catch(_){}
      const fee=spotOrders.saleFeeEstimate(rates,c,process.env.MANUAL_SELL_FEE_RATE);
      profit.projection=spotOrders.profitProjection({
        quantity:validated.params.quantity,entry:profit.entry,
        activationPrice:validated.params.stopPrice,trailingDelta:validated.params.trailingDelta,fee,fx:profit.fx
      });
    }
    pruneManualPreviews();
    if(manualPreviews.size>=1000)throw spotOrders.invalid("Muitas prévias pendentes. Aguarde dois minutos.",429);
    const id=orderCrypto.randomBytes(16).toString("hex");
    manualPreviews.set(id,{userId:String(c.userId),accountId:c.accountId,symbol:c.symbol,input,params:validated.params,expires:Date.now()+previewTTL});
    res.json({success:true,preview:{...validated,profit,accountName:c.account.name,id,expiresIn:120}});
  }catch(e){sendManualSpotError(res,e);}
});
router.post("/manual/order-submit",authMiddleware,async(req,res)=>{
  let sending=false;
  try{
    pruneManualPreviews();
    const id=String(req.body.previewId||"");
    const p=manualPreviews.get(id);
    if(req.body.confirmation!=="CONFIRMAR ORDEM REAL"||!p||p.userId!==String(req.user.id||req.user.userId)||
      p.accountId!==String(req.body.accountId)||p.symbol!==String(req.body.symbol))
      throw spotOrders.invalid("Prévia inválida ou expirada. Revise a ordem novamente.",409);
    // Consume synchronously before any await, preventing double submission.
    manualPreviews.delete(id);
    const c=await manualSpotContext(req,{accountId:p.accountId,symbol:p.symbol});
    if(c.robotRunning)throw spotOrders.invalid("O robô foi ativado. Ordem não enviada.",409);
    const v=spotOrders.validate(c.market,c.balance,c.ticker,p.input);
    if(JSON.stringify(v.params)!==JSON.stringify(p.params))throw spotOrders.invalid("A ordem mudou. Confira a nova prévia.",409);
    if(v.type==="OCO")Object.assign(v.params,{listClientOrderId:"cp"+id,aboveClientOrderId:"a"+id,belowClientOrderId:"b"+id});
    else v.params.newClientOrderId="cp"+id;
    sending=true;
    const result=await spotOrders.signedOrder(cryptoService.decrypt(c.account.api_key_encrypted),cryptoService.decrypt(c.account.api_secret_encrypted),v.path,v.params);
    res.json({success:true,orderId:result.orderId??null,orderListId:result.orderListId??null,status:result.status||result.listOrderStatus||"ACEITA",clientOrderId:"cp"+id});
  }catch(e){
    if(sending&&!e.safe)return res.status(502).json({success:false,code:"ORDER_UNKNOWN",message:"Envio sem confirmação. Confira as ordens e o histórico na Binance antes de tentar novamente. Não houve reenvio automático."});
    sendManualSpotError(res,e);
  }
});

// Cancel a specific real SELL order or disable a recorded (non-exchange) robot target.
// Never place a sell, cancel unrelated orders, or silently restart a robot.
router.post("/manual/order-cancel",authMiddleware,async(req,res)=>{
  let lock,acquired=false,key;
  try{
    const userId=req.user.id||req.user.userId,accountId=String(req.body.accountId||""),symbol=String(req.body.symbol||""),orderId=String(req.body.orderId||""),positionId=String(req.body.positionId||"");
    const target=req.body.confirmation==="DESATIVAR ALVO DO ROBO";
    if(!/^\d{1,10}$/.test(accountId)||!/^[A-Z0-9]{2,26}USDT$/.test(symbol)||
       (target?!/^\d{1,20}$/.test(positionId):req.body.confirmation!=="CANCELAR ORDEM REAL"||!/^\d{1,20}$/.test(orderId)))
      throw spotOrders.invalid("Confirmação de cancelamento inválida.");
    const account=await obterContaUsuario(userId,accountId);
    if(!account||!account.active)throw spotOrders.invalid("Conta Binance ativa não encontrada.",404);
    lock=await db.connect();key="robot-start:"+userId;
    acquired=(await lock.query("SELECT pg_try_advisory_lock(hashtext($1)) AS yes",[key])).rows[0].yes;
    if(!acquired)throw spotOrders.invalid("Conta ocupada. Tente após a operação atual.",409);
    const {rows}=await lock.query("SELECT 1 FROM robot_configs WHERE user_id=$1 AND account_id=$2 AND running=true LIMIT 1",[userId,accountId]);
    if(rows.length||require("../services/robotEngine").hasRunningAccount(userId,accountId))
      throw spotOrders.invalid("Pare os robôs desta API e aguarde o motor encerrar antes de cancelar a proteção.",409);
    if(await require("../services/gridSpotReal").hasActive(userId,accountId,lock))throw spotOrders.invalid("Encerre o Grid Spot real no painel Grid Spot.",409);
    const client=criarCliente(account),orders=await client.openOrders({symbol});
    if(target){
      const r=await lock.query("SELECT id,tp_order_id FROM robot_operations WHERE id=$1 AND user_id=$2 AND account_id=$3 AND symbol=$4 AND status='OPEN' AND tp_price>0",[positionId,userId,accountId,symbol]);
      if(!r.rowCount||orders.some(o=>o.side==="SELL"))throw spotOrders.invalid("O alvo mudou ou existe uma ordem SELL aberta. Atualize a posição.",409);
      if(r.rows[0].tp_order_id){
        let actual;try{actual=await client.getOrder({symbol,orderId:r.rows[0].tp_order_id});}catch(_){throw spotOrders.invalid("Não foi possível verificar a ordem anterior. Consulte a Binance.",409);}
        if(!actual||!["CANCELED","EXPIRED","EXPIRED_IN_MATCH","REJECTED"].includes(actual.status))throw spotOrders.invalid("A ordem anterior pode estar ativa ou executada. Atualize a posição.",409);
      }
      await lock.query("UPDATE robot_operations SET tp_price=0,updated_at=NOW() WHERE id=$1 AND user_id=$2 AND account_id=$3 AND status='OPEN'",[positionId,userId,accountId]);
      return res.json({success:true,message:"Alvo do robô desativado. Nenhuma venda foi enviada; stop loss não foi alterado."});
    }
    const order=orders.find(o=>String(o.orderId)===orderId&&o.symbol===symbol&&o.side==="SELL");
    if(!order)throw spotOrders.invalid("Ordem de venda não encontrada entre as ordens abertas. Atualize a posição.",404);
    if(/^cpg/.test(String(order.clientOrderId||"")))throw spotOrders.invalid("Ordem do Grid Spot. Encerre a estratégia pelo painel Grid Spot.",409);
    let result;
    try{result=await client.cancelOrder({symbol,orderId});}
    catch(_){throw spotOrders.invalid("Cancelamento não confirmado. Consulte as ordens abertas na Binance antes de repetir.",502);}
    const confirmed=[result,...(Array.isArray(result?.orderReports)?result.orderReports:[])].some(o=>o?.symbol===symbol&&String(o.orderId)===orderId&&o.status==="CANCELED");
    if(!confirmed)throw spotOrders.invalid("A Binance não confirmou o cancelamento específico. Atualize as ordens.",502);
    // Disable automatic re-creation of the matching robot TP; retain order ID for audit/reconciliation.
    const canceledIds=[orderId,...(Array.isArray(result?.orderReports)?result.orderReports.filter(o=>o.symbol===symbol&&o.status==="CANCELED").map(o=>String(o.orderId)):[])];
    await lock.query("UPDATE robot_operations SET tp_price=0,updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND symbol=$3 AND status='OPEN' AND tp_order_id=ANY($4::varchar[])",[userId,accountId,symbol,canceledIds]);
    res.json({success:true,message:"Cancelamento confirmado pela Binance. Nenhuma venda a mercado foi enviada."});
  }catch(e){sendManualSpotError(res,e);}
  finally{if(lock){if(acquired)await lock.query("SELECT pg_advisory_unlock(hashtext($1))",[key]).catch(()=>{});lock.release();}}
});

module.exports = router;
