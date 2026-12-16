const Binance = require('binance-api-node').default;
const db = require('../services/db');
const { getUserAccess, canOperate, validSubscriptionSql, paidSubscriptionSql } = require('./accessPolicy');
const cryptoService = require('../services/cryptoService');
const notificationService = require('./notificationService');
const { getMarketIntelligence } = require('./marketIntelligence');
const marketAlertState = new Map();

const runners = new Map();
let schemaReady = false;

const STABLECOINS = new Set(['USDT','USDC','FDUSD','TUSD','DAI','BUSD','USD','USD1','RLUSD','EUR','TRY','BRL','GBP','AUD']);
const QUICK_MIN_USDT = 6; // OperaÃ§Ãµes RÃ¡pidas: saldo/orçamento mínimo operacional de US$ 6
const BLOCKED = new Set(['TRX','CVP']);
const LEVERAGED_SUFFIXES = ['UP','DOWN','BULL','BEAR'];
const STRATEGIES = {
  rapido: {
    name:'OperaÃ§Ãµes RÃ¡pidas',
    description:'Alta eficiÃªncia: prioriza moedas por market cap, entra apenas em setups confirmados e define o alvo de lucro dinamicamente entre 1% e 5%.',
    mode:'marketcap',
    scoreMin:6,
    rsiMin:44,
    rsiMax:64,
    volumeMin:0.95,
    maxDist:0.025,
    breakoutVolume:1.50,
    requirePullback:false,
    preferPullback:true,
    marketMinScore:1,
    blockHotBreakout:true
  },
  basico: {
    name:'BÃ¡sico',
    description:'TendÃªncia + pullback leve + confirmaÃ§Ã£o de candle e volume. Prioriza entradas prÃ³ximas das mÃ©dias, evitando comprar preÃ§o esticado.',
    mode:'volume',
    scoreMin:5,
    rsiMin:45,
    rsiMax:65,
    volumeMin:0.85,
    maxDist:0.030,
    breakoutVolume:1.50,
    requirePullback:false,
    preferPullback:true,
    marketMinScore:0,
    blockHotBreakout:true
  },
  medio: {
    name:'MÃ©dio',
    description:'Pullback confirmado na EMA21/EMA9, candle comprador e volume acima da mÃ©dia. Menos sinais, porÃ©m mais qualificados.',
    mode:'volume',
    scoreMin:6,
    rsiMin:45,
    rsiMax:63,
    volumeMin:1.00,
    maxDist:0.025,
    breakoutVolume:1.60,
    requirePullback:true,
    preferPullback:true,
    marketMinScore:0,
    blockHotBreakout:true
  },
  premium: {
    name:'Premium',
    description:'Reteste mais profundo + retomada da EMA9, RSI controlado e confirmaÃ§Ã£o do mercado. Busca a ponta da retomada.',
    mode:'marketcap',
    scoreMin:7,
    rsiMin:47,
    rsiMax:61,
    volumeMin:1.15,
    maxDist:0.022,
    breakoutVolume:1.70,
    requirePullback:true,
    preferPullback:true,
    marketMinScore:1,
    blockHotBreakout:true
  },
  avancado: {
    name:'AvanÃ§ado',
    description:'Pullback de alta qualidade ou rompimento seguido de reteste, com mercado favorÃ¡vel e volume forte.',
    mode:'marketcap',
    scoreMin:8,
    rsiMin:48,
    rsiMax:60,
    volumeMin:1.25,
    maxDist:0.020,
    breakoutVolume:1.80,
    requirePullback:false,
    preferPullback:true,
    marketMinScore:2,
    blockHotBreakout:true
  },
  elite: {
    name:'Elite',
    description:'MÃ¡xima seletividade: tendÃªncia forte, pullback/reteste limpo, candle de retomada, volume elevado e mercado BTC favorÃ¡vel.',
    mode:'marketcap',
    scoreMin:9,
    rsiMin:50,
    rsiMax:59,
    volumeMin:1.40,
    maxDist:0.018,
    breakoutVolume:2.00,
    requirePullback:true,
    preferPullback:true,
    marketMinScore:3,
    blockHotBreakout:true
  }
};

const ROBOT_STRATEGY_BY_ID = {
  1:'basico',
  2:'medio',
  3:'premium',
  4:'avancado',
  5:'elite'
};

function strategyForRobot(robotId){
  return ROBOT_STRATEGY_BY_ID[Number(robotId)||1] || 'basico';
}

const PLAN_ROBOT_RULES={
  basico:{name:'BÃ¡sico',maxRobots:1,maxOperations:1,strategyLevel:1,maxCoins:20,stopLoss:false},
  profissional:{name:'Profissional',maxRobots:2,maxOperations:2,strategyLevel:3,maxCoins:40,stopLoss:true},
  premium:{name:'Premium',maxRobots:5,maxOperations:3,strategyLevel:5,maxCoins:100,stopLoss:true}
};

function strategyLevel(version){
  const levels={basico:1,medio:2,premium:3,avancado:4,elite:5,rapido:2};
  return levels[String(version||'premium').toLowerCase()]||1;
}

async function getUserPlanRules(userId){
  const r=await db.query(
    `SELECT s.plan FROM subscriptions s JOIN users u ON u.id=s.user_id
     WHERE s.user_id=$1 AND u.active=true AND ${validSubscriptionSql()}
     ORDER BY CASE WHEN ${paidSubscriptionSql()} THEN 0 ELSE 1 END, s.created_at DESC LIMIT 1`,
    [userId]
  );
  const plan=String(r.rows[0]?.plan||'').toLowerCase();
  return PLAN_ROBOT_RULES[plan]||null;
}

async function getRunningRobotCount(userId){
  const r=await db.query(
    `SELECT COUNT(DISTINCT robot_id)::int AS total
     FROM robot_configs
     WHERE user_id=$1 AND running=true`,
    [userId]
  );
  return Number(r.rows[0]?.total||0);
}

function robotLabel(robotId){ return `RobÃ´ ${Number(robotId)||1}`; }
function strategyInfo(version){
  return STRATEGIES[String(version||'premium')] || STRATEGIES.premium;
}


function num(v){ const n=Number(v); return Number.isFinite(n)?n:0; }
function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }
function normalizedAsset(asset){ return String(asset||'').toUpperCase().replace(/^LD/,''); }
function freeBalance(ac,asset){
  /*
   * SALDO NEGOCIÃVEL NA SPOT:
   * NÃ£o normalizamos LDUSDT -> USDT aqui.
   *
   * LDUSDT Ã© um ativo diferente, usado pela Binance como ativo de
   * margem/recompensa para Futures. O fato de o painel mostrar o valor
   * patrimonial equivalente nÃ£o significa que exista USDT livre na
   * carteira Spot para uma ordem AVAXUSDT.
   */
  const target=String(asset||'').toUpperCase();
  const row=(ac?.balances||[]).find(b=>
    String(b?.asset||'').toUpperCase()===target
  );
  return num(row?.free);
}
function isStable(a){ return STABLECOINS.has(String(a||'').toUpperCase()); }
function isLeveraged(a){ const s=String(a||'').toUpperCase(); return LEVERAGED_SUFFIXES.some(x=>s.endsWith(x)); }
function roundDown(v, step){ if(!(v>0)||!(step>0)) return 0; const p=Math.max(0,(String(step).split('.')[1]||'').length); return Number((Math.floor(v/step)*step).toFixed(p)); }
function roundPrice(v,tick){ return roundDown(v,tick); }
function ema(values,period){ if(values.length<period)return null; let x=values.slice(0,period).reduce((a,b)=>a+num(b),0)/period; const k=2/(period+1); for(let i=period;i<values.length;i++) x=(num(values[i])-x)*k+x; return x; }
function rsi(values,period=14){ if(values.length<period+1)return null; let g=0,l=0; for(let i=values.length-period;i<values.length;i++){const d=num(values[i])-num(values[i-1]); if(d>0)g+=d; else l-=d;} if(l===0)return 100; return 100-100/(1+g/l); }
function errText(e){ return e?.body ? (typeof e.body==='string'?e.body:JSON.stringify(e.body)) : (e?.message||String(e)); }
function robotLog(userId,accountId,robotId,message,level='INFO'){
  const line=`[ROBO] usuÃ¡rio=${userId} | conta=${accountId} | robÃ´=${robotId} | ${message}`;
  if(level==='ERROR')console.error(line);else console.log(line);
  db.query(`INSERT INTO robot_logs(user_id,account_id,robot_id,level,message) VALUES($1,$2,$3,$4,$5)`,
    [userId,accountId,robotId,level,String(message)]
  ).catch(e=>console.error('[ROBO LOG DB]:',errText(e)));
}
function fmtNum(v){
  const n=Number(v);
  return Number.isFinite(n)?n.toFixed(4):String(v??'-');
}


async function ensureSchema(){
  if(schemaReady)return;

  // IMPORTANTE:
  // Estas tabelas podem ter sido criadas por versÃµes anteriores do robÃ´.
  // CREATE TABLE IF NOT EXISTS NÃO atualiza tabelas existentes.
  // Por isso fazemos uma migraÃ§Ã£o compatÃ­vel, adicionando somente as colunas
  // que estiverem faltando.

  await db.query(`
    CREATE TABLE IF NOT EXISTS robot_configs (
      user_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      robot_id INTEGER NOT NULL DEFAULT 1,
      strategy_version VARCHAR(40) NOT NULL DEFAULT 'v7.1',
      entry_percent NUMERIC(8,3) NOT NULL DEFAULT 98,
      take_profit NUMERIC(8,3) NOT NULL DEFAULT 5,
      stop_loss NUMERIC(8,3) NOT NULL DEFAULT 2.5,
      stop_loss_active BOOLEAN NOT NULL DEFAULT true,
      max_operations INTEGER NOT NULL DEFAULT 3,
      interval VARCHAR(8) NOT NULL DEFAULT '1h',
      max_coins INTEGER NOT NULL DEFAULT 20,
      quick_reserved_brl NUMERIC(14,2) NOT NULL DEFAULT 0,
      risk_accepted_at TIMESTAMPTZ,
      running BOOLEAN NOT NULL DEFAULT false,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY(user_id,account_id,robot_id)
    );

    CREATE TABLE IF NOT EXISTS robot_operations (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      robot_id INTEGER NOT NULL DEFAULT 1,
      symbol VARCHAR(30) NOT NULL,
      buy_order_id VARCHAR(80),
      tp_order_id VARCHAR(80),
      buy_price NUMERIC(30,12),
      quantity NUMERIC(30,12),
      tp_price NUMERIC(30,12),
      stop_price NUMERIC(30,12),
      status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_at TIMESTAMPTZ,
      close_reason VARCHAR(30),
      close_price NUMERIC(30,12),
      result_percent NUMERIC(12,6),
      result_usdt NUMERIC(30,12),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS robot_logs (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      account_id INTEGER NOT NULL,
      robot_id INTEGER NOT NULL DEFAULT 1,
      level VARCHAR(12) NOT NULL DEFAULT 'INFO',
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- MigraÃ§Ã£o de robot_configs de versÃµes antigas.
    ALTER TABLE robot_configs
      ADD COLUMN IF NOT EXISTS id BIGINT GENERATED BY DEFAULT AS IDENTITY,
       ADD COLUMN IF NOT EXISTS robot_id INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS strategy_version VARCHAR(40) NOT NULL DEFAULT 'v7.1',
      ADD COLUMN IF NOT EXISTS entry_percent NUMERIC(8,3) NOT NULL DEFAULT 98,
      ADD COLUMN IF NOT EXISTS take_profit NUMERIC(8,3) NOT NULL DEFAULT 5,
      ADD COLUMN IF NOT EXISTS stop_loss NUMERIC(8,3) NOT NULL DEFAULT 2.5,
      ADD COLUMN IF NOT EXISTS stop_loss_active BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS max_operations INTEGER NOT NULL DEFAULT 3,
      ADD COLUMN IF NOT EXISTS interval VARCHAR(8) NOT NULL DEFAULT '1h',
      ADD COLUMN IF NOT EXISTS max_coins INTEGER NOT NULL DEFAULT 20,
      ADD COLUMN IF NOT EXISTS quick_reserved_brl NUMERIC(14,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS risk_accepted_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS running BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

    -- MigraÃ§Ã£o de robot_logs/robot_operations.
    ALTER TABLE robot_logs ADD COLUMN IF NOT EXISTS robot_id INTEGER NOT NULL DEFAULT 1;

    -- MigraÃ§Ã£o de robot_operations de versÃµes antigas.
    ALTER TABLE robot_operations
      ADD COLUMN IF NOT EXISTS robot_id INTEGER NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS buy_order_id VARCHAR(80),
      ADD COLUMN IF NOT EXISTS tp_order_id VARCHAR(80),
      ADD COLUMN IF NOT EXISTS buy_price NUMERIC(30,12),
      ADD COLUMN IF NOT EXISTS quantity NUMERIC(30,12),
      ADD COLUMN IF NOT EXISTS tp_price NUMERIC(30,12),
      ADD COLUMN IF NOT EXISTS stop_price NUMERIC(30,12),
      ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'OPEN',
      ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS close_reason VARCHAR(30),
      ADD COLUMN IF NOT EXISTS close_price NUMERIC(30,12),
      ADD COLUMN IF NOT EXISTS result_percent NUMERIC(12,6),
      ADD COLUMN IF NOT EXISTS result_usdt NUMERIC(30,12),
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

    CREATE INDEX IF NOT EXISTS idx_robot_ops_user_account_status
      ON robot_operations(user_id,account_id,status);

    CREATE INDEX IF NOT EXISTS idx_robot_logs_user_account_created
      ON robot_logs(user_id,account_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_robot_configs_user_account
      ON robot_configs(user_id,account_id);
    -- MigraÃ§Ã£o da versÃ£o antiga (1 robÃ´) para 5 robÃ´s independentes.
    -- A versÃ£o antiga possuÃ­a uma UNIQUE(user_id,account_id), que impede
    -- cadastrar o RobÃ´ 2, RobÃ´ 3, etc. Essa restriÃ§Ã£o precisa ser removida.
    UPDATE robot_configs
      SET robot_id=COALESCE(robot_id,1)
      WHERE robot_id IS NULL;

    ALTER TABLE robot_configs
      DROP CONSTRAINT IF EXISTS robot_configs_user_id_account_id_key;

    ALTER TABLE robot_configs DROP CONSTRAINT IF EXISTS robot_configs_pkey;
    ALTER TABLE robot_configs ADD CONSTRAINT robot_configs_pkey PRIMARY KEY(user_id,account_id,robot_id);

    CREATE INDEX IF NOT EXISTS idx_robot_configs_user_account_robot
      ON robot_configs(user_id,account_id,robot_id);
    CREATE INDEX IF NOT EXISTS idx_robot_ops_user_account_robot_status
      ON robot_operations(user_id,account_id,robot_id,status);
    CREATE INDEX IF NOT EXISTS idx_robot_logs_user_account_robot_created
      ON robot_logs(user_id,account_id,robot_id,created_at DESC);
  `);

  // Garante que registros antigos tambÃ©m pertenÃ§am ao RobÃ´ 1.
  await db.query(`
    UPDATE robot_operations SET robot_id=COALESCE(robot_id,1) WHERE robot_id IS NULL;
    UPDATE robot_logs SET robot_id=COALESCE(robot_id,1) WHERE robot_id IS NULL;
  `);

  // Garante valores padrÃ£o em registros antigos que eventualmente tenham
  // ficado NULL durante migraÃ§Ãµes anteriores.
  await db.query(`
    UPDATE robot_configs
    SET
      strategy_version=COALESCE(strategy_version,'v7.1'),
      entry_percent=COALESCE(entry_percent,98),
      take_profit=COALESCE(take_profit,5),
      stop_loss=COALESCE(stop_loss,2.5),
      stop_loss_active=COALESCE(stop_loss_active,true),
      max_operations=COALESCE(max_operations,3),
      interval=COALESCE(interval,'1h'),
      max_coins=COALESCE(max_coins,20),
      quick_reserved_brl=COALESCE(quick_reserved_brl,0),
      running=COALESCE(running,false),
      updated_at=COALESCE(updated_at,NOW())
  `);

  console.log('[ROBO] SCHEMA OK | 5 robÃ´s independentes habilitados | UNIQUE antiga user_id+account_id removida');
  schemaReady=true;
}
async function getAccount(userId,accountId){
  const r=await db.query(`SELECT id,user_id,name,api_key_encrypted,api_secret_encrypted,active FROM binance_accounts WHERE id=$1 AND user_id=$2`,[accountId,userId]);
  return r.rows[0]||null;
}
function clientFor(account){ return Binance({apiKey:cryptoService.decrypt(account.api_key_encrypted),apiSecret:cryptoService.decrypt(account.api_secret_encrypted),recvWindow:60000}); }

async function cancelOpenSellOrders(client,symbol){
  const orders=await client.openOrders({symbol});
  const sells=(orders||[]).filter(o=>String(o.side).toUpperCase()==='SELL');

  for(const order of sells){
    try{
      await client.cancelOrder({symbol:order.symbol,orderId:order.orderId});
    }catch(e){
      console.error(`[ROBO] FALHA AO CANCELAR SELL ${symbol} ${order.orderId}:`,errText(e));
    }
  }

  return sells.length;
}

async function marketSellRemaining(client,symbol){
  const info=await client.exchangeInfo();
  const si=info.symbols.find(s=>s.symbol===symbol);
  if(!si) throw new Error(`Par nÃ£o encontrado: ${symbol}`);

  const lot=si.filters?.find(f=>f.filterType==='LOT_SIZE');
  const nf=si.filters?.find(f=>f.filterType==='NOTIONAL'||f.filterType==='MIN_NOTIONAL');

  const step=num(lot?.stepSize);
  const minQty=num(lot?.minQty);
  const minNot=num(nf?.minNotional);
  const base=String(si.baseAsset||'').toUpperCase();

  const accountInfo=await client.accountInfo();
  const free=num(accountInfo.balances?.find(
    b=>String(b.asset||'').toUpperCase()===base
  )?.free);

  const qty=roundDown(free,step);

  if(qty<=0) return null;
  if(minQty>0 && qty<minQty) return null;

  const price=num((await client.prices({symbol}))[symbol]);
  if(price<=0) throw new Error(`PreÃ§o invÃ¡lido para ${symbol}`);
  if(minNot>0 && qty*price<minNot) return null;

  return client.order({
    symbol,
    side:'SELL',
    type:'MARKET',
    quantity:qty
  });
}

async function getConfig(userId,accountId,robotId=1){
  await ensureSchema();
  const r=await db.query(`SELECT * FROM robot_configs WHERE user_id=$1 AND account_id=$2 AND robot_id=$3`,[userId,accountId,robotId]);
  const row=r.rows[0]||null;
  if(!row) return null;

  // RobÃ´s 1..5 mantÃªm suas estratÃ©gias fixas, mas o modo
  // OperaÃ§Ã£o RÃ¡pida pode ser explicitamente selecionado pela interface.
  // Isso permite que o botÃ£o de OperaÃ§Ã£o RÃ¡pida use a mesma infraestrutura
  // sem transformar o modo rÃ¡pido em uma estratÃ©gia fixa do robÃ´.
  const currentStrategy=String(row.strategy_version||'').toLowerCase();
  const fixedStrategy=currentStrategy==='rapido'
    ? 'rapido'
    : strategyForRobot(robotId);
  if(ROBOT_STRATEGY_BY_ID[Number(robotId)] && currentStrategy!==fixedStrategy){
    await db.query(
      `UPDATE robot_configs SET strategy_version=$1,updated_at=NOW()
       WHERE user_id=$2 AND account_id=$3 AND robot_id=$4`,
      [fixedStrategy,userId,accountId,robotId]
    );
    row.strategy_version=fixedStrategy;
  }
  return row;
}
async function usdtBrlRate(client){
  try{
    const p=await client.prices({symbol:'USDTBRL'});
    const direct=num(p?.USDTBRL);
    if(direct>0)return direct;
  }catch(_){}
  try{
    const p=await client.prices({symbol:'USDTUSDC'});
    const u=num(p?.USDTUSDC);
    if(u>0){
      const b=await client.prices({symbol:'USDCBRL'});
      const br=num(b?.USDCBRL);
      if(br>0)return u*br;
    }
  }catch(_){}
  throw new Error('NÃ£o foi possÃ­vel obter a cotaÃ§Ã£o USDT/BRL para reservar o valor.');
}

async function saveConfig(userId,accountId,c,robotId=1){
  await ensureSchema();

  // Cada robÃ´ numerado possui uma estratÃ©gia prÃ³pria.
  // ExceÃ§Ã£o intencional: o comando OperaÃ§Ã£o RÃ¡pida pode solicitar
  // explicitamente "rapido", mantendo a mesma infraestrutura de execuÃ§Ã£o.
  const requestedStrategy=String(c.strategyVersion||'').toLowerCase();
  const fixedStrategy = requestedStrategy==='rapido'
    ? 'rapido'
    : strategyForRobot(robotId);
  c.strategyVersion = fixedStrategy;

  const planRules=await getUserPlanRules(userId);
  if(!planRules) throw new Error('Assinatura ativa nÃ£o encontrada.');

  if(strategyLevel(c.strategyVersion)>planRules.strategyLevel){
    throw new Error(`A estratÃ©gia ${strategyInfo(c.strategyVersion).name} nÃ£o estÃ¡ liberada no plano ${planRules.name}.`);
  }

  if(Number(c.maxOperations)>planRules.maxOperations){
    throw new Error(`Seu plano ${planRules.name} permite no mÃ¡ximo ${planRules.maxOperations} operaÃ§Ã£o(Ãµes) simultÃ¢nea(s).`);
  }

  if(Number(c.maxCoins)>planRules.maxCoins){
    throw new Error(`Seu plano ${planRules.name} permite analisar no mÃ¡ximo ${planRules.maxCoins} moedas.`);
  }

  const reservedBrl=Number(c.quickReservedBrl||0);
  if(!Number.isFinite(reservedBrl)||reservedBrl<0) throw new Error('Valor reservado para OperaÃ§Ãµes RÃ¡pidas invÃ¡lido.');

  const entryPercent=Number(c.entryPercent);
  if(!Number.isFinite(entryPercent)||entryPercent<=0||entryPercent>100){
    throw new Error('Percentual de entrada deve estar entre 0,01% e 100%.');
  }

  if(String(c.strategyVersion).toLowerCase()==='rapido' && reservedBrl<=0){
    throw new Error('Informe quanto deseja separar para OperaÃ§Ãµes RÃ¡pidas.');
  }

  const allowedIntervals=new Set(['5m','15m','30m','1h','1h30','2h','2h30']);
  if(!allowedIntervals.has(String(c.interval||'1h'))){
    throw new Error('Intervalo de busca invÃ¡lido. Use 5m, 15m, 30m, 1h, 1h30, 2h ou 2h30.');
  }

  // Stop Loss em 0% significa explicitamente "sem Stop Loss".
  if(Number(c.stopLoss)<0 || !Number.isFinite(Number(c.stopLoss))){
    throw new Error('Stop Loss deve ser 0 ou maior.');
  }
  if(Number(c.stopLoss)===0){
    c.stopLossActive=false;
  }
  if(Boolean(c.stopLossActive) && !planRules.stopLoss){
    throw new Error(`Stop Loss estÃ¡ disponÃ­vel a partir do plano Profissional.`);
  }
  const r=await db.query(`INSERT INTO robot_configs(user_id,account_id,robot_id,strategy_version,entry_percent,take_profit,stop_loss,stop_loss_active,max_operations,interval,max_coins,quick_reserved_brl,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW()) ON CONFLICT(user_id,account_id,robot_id) DO UPDATE SET strategy_version=EXCLUDED.strategy_version,entry_percent=EXCLUDED.entry_percent,take_profit=EXCLUDED.take_profit,stop_loss=EXCLUDED.stop_loss,stop_loss_active=EXCLUDED.stop_loss_active,max_operations=EXCLUDED.max_operations,interval=EXCLUDED.interval,max_coins=EXCLUDED.max_coins,quick_reserved_brl=EXCLUDED.quick_reserved_brl,updated_at=NOW() RETURNING *`,[userId,accountId,robotId,c.strategyVersion,c.entryPercent,c.takeProfit,c.stopLoss,c.stopLossActive,c.maxOperations,c.interval,c.maxCoins,reservedBrl]);
  return r.rows[0];
}

async function top20(client,exchangeInfo,maxCoins){
  // Universo de busca:
  // somente moedas listadas na Binance hÃ¡ pelo menos 3 meses.
  // Moedas novas ficam fora de TODOS os robÃ´s atÃ© completar essa idade.
  const response=await fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false',{headers:{'User-Agent':'CriptoPro/1.0'}});
  if(!response.ok) throw new Error(`CoinGecko HTTP ${response.status}`);

  const coins=await response.json();
  const out=[];
  const cutoff=new Date();
  cutoff.setMonth(cutoff.getMonth()-3);
  const cutoffMs=cutoff.getTime();

  console.log(`[ROBO] SCANNER V7.2 | CoinGecko retornou ${Array.isArray(coins)?coins.length:0} moedas | idade mÃ­nima Binance=3 meses | mÃ¡ximo solicitado=${maxCoins}.`);

  for(const coin of coins){
    if(out.length>=maxCoins)break;

    const base=String(coin.symbol||'').toUpperCase();
    if(!base||isStable(base)||isLeveraged(base)||BLOCKED.has(base))continue;

    const pair=exchangeInfo.symbols.find(
      s =>
        s.status==='TRADING' &&
        s.quoteAsset==='USDT' &&
        String(s.baseAsset).toUpperCase()===base
    );

    if(!pair)continue;

    /*
     * Regra de idade mÃ­nima: 3 meses na Binance.
     *
     * Normalmente o exchangeInfo traz onboardDate. Em algumas respostas/
     * versÃµes do endpoint esse campo pode vir ausente ou zerado. Nesse
     * caso NÃO descartamos silenciosamente a moeda: confirmamos a idade
     * pelo candle diÃ¡rio mais antigo retornado pela Binance.
     *
     * Isso evita o problema de o robÃ´ ligar e terminar com TOP 0
     * simplesmente porque onboardDate nÃ£o veio preenchido.
     */
    let onboardMs=Number(pair.onboardDate||0);

    if(!Number.isFinite(onboardMs)||onboardMs<=0){
      try{
        const daily=await client.candles({
          symbol:pair.symbol,
          interval:'1d',
          limit:120
        });

        const firstOpenTime=Number(daily?.[0]?.openTime||daily?.[0]?.[0]||0);
        if(firstOpenTime>0)onboardMs=firstOpenTime;
      }catch(_){
        onboardMs=0;
      }
    }

    // Sem confirmaÃ§Ã£o da idade, continua fora para preservar a regra
    // de nÃ£o comprar moedas com menos de 3 meses.
    if(!(onboardMs>0))continue;

    // Somente ativos que jÃ¡ estÃ£o na Binance hÃ¡ mais de 3 meses.
    if(onboardMs>=cutoffMs)continue;

    out.push({
      symbol:pair.symbol,
      baseAsset:base,
      rank:num(coin.market_cap_rank),
      name:coin.name,
      onboardDate:onboardMs
    });
  }

  console.log(`[ROBO] SCANNER V7.2 | ${out.length} moedas elegÃ­veis apÃ³s filtro de idade.`);

  if(out.length===0){
    console.log(
      '[ROBO] SCANNER V7.2 | NENHUMA MOEDA ELEGÃVEL | verifique resposta do Binance/CoinGecko e confirmaÃ§Ã£o da idade mÃ­nima de 3 meses.'
    );
  }

  return out;
}

async function marketFilter(client){
  try{
    const d=await client.candles({symbol:'BTCUSDT',interval:'1d',limit:250}); const c1=d.slice(0,-1).map(x=>num(x.close));
    if(c1.length<200)return {favoravel:false,quente:false,score:0};
    const e50=ema(c1,50),e200=ema(c1,200),p=c1.at(-1); let score=0;
    if(p>e50)score++; if(e50>e200)score++;
    const d4=await client.candles({symbol:'BTCUSDT',interval:'4h',limit:150}); const c4=d4.slice(0,-1).map(x=>num(x.close));
    const e21=ema(c4,21),e50_4=ema(c4,50),r=rsi(c4,14),p4=c4.at(-1); if(p4>e50_4)score++; if(e21>e50_4)score++;
    const hot=((p4-e21)/e21)>0.04 || r>70;
    return {favoravel:score>=2,quente:hot,score};
  }catch(e){ return {favoravel:false,quente:false,score:0,error:errText(e)}; }
}

function analysisCandleInterval(interval){
  const v=String(interval||'1h');
  if(v==='1h30'||v==='2h'||v==='2h30')return '1h';
  return v;
}

function atr(values,period=14){
  if(values.length<period+1)return null;
  let sum=0;
  for(let i=values.length-period;i<values.length;i++){
    const cur=values[i];
    const prev=values[i-1];
    const tr=Math.max(
      num(cur.high)-num(cur.low),
      Math.abs(num(cur.high)-num(prev.close)),
      Math.abs(num(cur.low)-num(prev.close))
    );
    sum+=tr;
  }
  return sum/period;
}

async function analyze(client,symbol,market,interval,version='premium'){
  const strategy=strategyInfo(version);
  const intel=market?.intelligence || null;
  const candleInterval=analysisCandleInterval(interval);
  const rows=await client.candles({symbol,interval:candleInterval,limit:180});
  const closed=rows.slice(0,-1);
  if(closed.length<70)return {valid:false,reason:'Poucos candles'};

  const closes=closed.map(x=>num(x.close));
  const opens=closed.map(x=>num(x.open));
  const highs=closed.map(x=>num(x.high));
  const lows=closed.map(x=>num(x.low));
  const volumes=closed.map(x=>num(x.volume));

  const last=closes.length-1;
  const prev=last-1;
  const p=closes[last], o=opens[last], h=highs[last], l=lows[last];
  const prevClose=closes[prev], prevOpen=opens[prev];

  const e9=ema(closes,9);
  const e21=ema(closes,21);
  const r=rsi(closes,14);
  const rPrev=rsi(closes.slice(0,-1),14);
  const a=atr(closed,14);

  if(!(e9>e21))
    return {valid:false,reason:'TendÃªncia de alta nÃ£o confirmada (EMA9 <= EMA21)'};

  /*
   * A entrada agora Ã© tratada como uma sequÃªncia:
   * tendÃªncia -> recuo -> reaÃ§Ã£o -> confirmaÃ§Ã£o.
   * O robÃ´ nÃ£o compra simplesmente porque EMA/RSI ficaram positivos.
   */
  let score=2;

  // 0) InteligÃªncia de mercado: notÃ­cias + derivativos + regime.
  // A notÃ­cia nunca abre uma operaÃ§Ã£o sozinha; ela altera o risco somente quando confirmada por preÃ§o/volume/derivativos.
  if(intel){
    if(intel.regime==='CRASH') return {valid:false,reason:'CRASH GUARD: choque de mercado detectado'};
    if(intel.news?.score>=1) score++;
    if(intel.news?.score<=-1) score--;
    if(intel.regime==='RECOVERY') score++;
    if(intel.regime==='STRESS') score--;
    if(Number(intel.market?.takerRatio)>1.15) score++;
    if(Number(intel.market?.takerRatio)>0 && Number(intel.market?.takerRatio)<0.75) score--;
    if(Number(intel.market?.oiChange)>1 && Number(intel.market?.ret15m)<0) score--;
  }

  // 1) PreÃ§o perto da estrutura, sem comprar muito esticado.
  const dist=(p-e21)/e21;
  if(dist>strategy.maxDist)
    return {valid:false,reason:`PreÃ§o esticado ${(dist*100).toFixed(2)}% acima da EMA21`};
  if(dist<=strategy.maxDist)score++;

  // 2) RSI dentro de uma zona saudÃ¡vel e, de preferÃªncia, retomando.
  if(r>=strategy.rsiMin&&r<=strategy.rsiMax)score++;
  else if(r>strategy.rsiMax+5)
    return {valid:false,reason:`RSI muito alto: ${r.toFixed(2)}`};

  if(Number.isFinite(rPrev)&&r>rPrev)score++;

  // 3) Volume acima da mÃ©dia, sem exigir explosÃ£o para entradas de pullback.
  const avgVol=volumes.slice(-21,-1).reduce((a,b)=>a+b,0)/
    Math.max(1,volumes.slice(-21,-1).length);
  const vr=avgVol?volumes[last]/avgVol:0;
  if(vr>=strategy.volumeMin)score++;
  if(vr>=strategy.volumeMin*1.35)score++;

  // 4) Qualidade da vela atual.
  const bullish=p>o;
  const body=Math.abs(p-o);
  const range=Math.max(0.0000000001,h-l);
  const bullishBodyRatio=body/range;
  const upperWick=h-Math.max(o,p);
  const lowerWick=Math.min(o,p)-l;

  if(bullish)score++;
  if(bullish&&bullishBodyRatio>=0.35)score++;

  // Evita comprar uma vela anormalmente grande no prÃ³prio topo.
  const candleAtrRatio=a>0?range/a:0;
  const explosiveCandle=candleAtrRatio>=2.20;
  if(explosiveCandle && bullishBodyRatio<0.55)
    return {valid:false,reason:`Vela muito esticada: ${candleAtrRatio.toFixed(2)} ATR`};

  // 5) Pullback de verdade:
  // procuramos um recuo recente atÃ© EMA9/EMA21 e exigimos retomada.
  const pullStart=Math.max(0,last-6);
  const pullLows=lows.slice(pullStart,last);
  const pullCloses=closes.slice(pullStart,last);
  const minRecentLow=Math.min(...pullLows);
  const recentLowIndex=pullStart+pullLows.indexOf(minRecentLow);

  const touchedE21=minRecentLow<=e21*1.015;
  const touchedE9=minRecentLow<=e9*1.018;
  const pullbackZone=touchedE21||touchedE9;

  const priorNearEma=
    pullCloses.length>0 &&
    pullCloses.some(v=>v<=e9*1.015 || v<=e21*1.012);

  const reclaimedE9=p>=e9*0.998;
  const reclaimedE21=p>=e21;
  const pullbackConfirmed=
    pullbackZone &&
    priorNearEma &&
    reclaimedE9 &&
    reclaimedE21 &&
    bullish &&
    bullishBodyRatio>=0.30;

  if(pullbackConfirmed)score+=2;

  // O melhor pullback Ã© aquele em que a vela atual recupera o nÃ­vel
  // depois de uma mÃ­nima recente, sem exigir que a moeda toque exatamente a EMA.
  const pullbackDepth=e21>0?(e21-minRecentLow)/e21:0;
  const cleanPullback=
    pullbackConfirmed &&
    pullbackDepth>=-0.005 &&
    pullbackDepth<=0.045;

  if(cleanPullback)score++;

  // 6) RecuperaÃ§Ã£o curta da EMA9: mantÃ©m o RobÃ´ 1 ativo sem liberar
  // qualquer breakout aleatÃ³rio.
  const previousBelowOrNearE9=prevClose<=e9*1.008;
  const recovery=
    previousBelowOrNearE9 &&
    p>e9 &&
    bullish &&
    bullishBodyRatio>=0.28 &&
    !explosiveCandle;

  if(recovery)score++;

  // 7) Breakout atual: permitido apenas com volume e sem vela explosiva.
  const breakoutHigh=Math.max(...highs.slice(-9,-1));
  const breakout=
    p>breakoutHigh &&
    vr>=strategy.breakoutVolume &&
    bullish &&
    bullishBodyRatio>=0.40 &&
    !explosiveCandle;

  if(breakout)score+=2;

  /*
   * 8) RETESTE VERDADEIRO:
   * primeiro precisamos encontrar um rompimento em uma vela anterior;
   * sÃ³ depois aceitamos a vela atual testando o nÃ­vel e fechando acima dele.
   */
  let retest=false;
  let retestLevel=0;
  let breakoutAge=0;

  const searchFrom=Math.max(10,last-6);
  for(let i=last-2;i>=searchFrom;i--){
    const priorHigh=Math.max(...highs.slice(Math.max(0,i-8),i));
    const breakVolumeAvg=volumes.slice(Math.max(0,i-21),i)
      .reduce((sum,v)=>sum+v,0)/
      Math.max(1,volumes.slice(Math.max(0,i-21),i).length);
    const breakVr=breakVolumeAvg?volumes[i]/breakVolumeAvg:0;

    if(
      priorHigh>0 &&
      closes[i]>priorHigh &&
      breakVr>=Math.max(1.15,strategy.breakoutVolume*0.80) &&
      closes[i]>opens[i]
    ){
      const level=priorHigh;
      const currentRetest=l<=level*1.015;
      const heldLevel=p>level*0.998;
      const confirmed=bullish&&bullishBodyRatio>=0.28&&!explosiveCandle;

      if(currentRetest&&heldLevel&&confirmed){
        retest=true;
        retestLevel=level;
        breakoutAge=last-i;
        break;
      }
    }
  }

  if(retest)score+=3;

  // 9) Estrutura local: queremos fechamento atual acima do fechamento anterior
  // sem exigir uma alta exagerada.
  const recoveryFromPrev=previousBelowOrNearE9 && p>prevClose;
  if(recoveryFromPrev)score++;

  /*
   * Hierarquia de entradas:
   * R1 = pullback/recuperaÃ§Ã£o, mais ativo.
   * R2 = pullback ou recuperaÃ§Ã£o forte.
   * R3 = pullback ou reteste.
   * R4 = pullback/reteste.
   * R5 = somente pullback limpo/reteste.
   */
  let entry=null;
  const id=Number(
    Object.entries(ROBOT_STRATEGY_BY_ID)
      .find(([,name])=>name===String(version||'').toLowerCase())?.[0] || 1
  );

  if(pullbackConfirmed)entry='PULLBACK_RETOMADA';
  else if(retest)entry='ROMPIMENTO_RETESTE';
  else if(id<=2 && recovery)entry='RECUPERACAO_EMA';
  else if(id<=2 && breakout && !market.quente)entry='BREAKOUT_CONFIRMADO';

  // Filtros de seguranÃ§a sem matar frequÃªncia:
  // - R1/R2 aceitam recuperaÃ§Ã£o, mas precisam de score;
  // - R3+ exigem pullback/reteste;
  // - breakout isolado sÃ³ entra nos dois primeiros robÃ´s.
  if(id>=3 && strategy.requirePullback && !pullbackConfirmed && !retest)
    return {valid:false,reason:'EstratÃ©gia exige pullback ou reteste confirmado'};

  if(strategy.preferPullback && entry==='BREAKOUT_CONFIRMADO' && !retest)
    return {valid:false,reason:'Breakout isolado rejeitado; aguardando pullback/reteste'};

  if(strategy.blockHotBreakout && market.quente && entry!=='PULLBACK_RETOMADA' && entry!=='RECUPERACAO_EMA')
    return {valid:false,reason:'Mercado aquecido para comprar rompimento'};

  if(intel){
    const newsScore=Number(intel.news?.score||0);
    const severe=Number(intel.news?.severe||0);
    if(intel.regime==='STRESS' && id>=3 && !pullbackConfirmed && !retest)
      return {valid:false,reason:'STRESS: RobÃ´s 3-5 aguardam pullback/reteste'};
    if(intel.regime==='STRESS' && id<=2 && !pullbackConfirmed && !retest && entry!=='RECUPERACAO_EMA')
      return {valid:false,reason:'STRESS: aguardando recuperaÃ§Ã£o do BTC'};
    if(intel.regime==='RECOVERY' && id>=3 && !pullbackConfirmed && !retest)
      return {valid:false,reason:'RECOVERY: entrada exige confirmaÃ§Ã£o de retomada'};
    if(newsScore<=-2 && severe>=2 && intel.regime!=='RECOVERY' && !pullbackConfirmed && !retest)
      return {valid:false,reason:'NotÃ­cias fortemente negativas sem confirmaÃ§Ã£o tÃ©cnica'};
  }

  if(market.score < strategy.marketMinScore)
    return {valid:false,reason:`Mercado BTC abaixo do filtro da estratÃ©gia (score ${market.score})`};

  // R1 Ã© deliberadamente mais ativo; os demais ficam progressivamente seletivos.
  const adaptiveMin=
    id===1 ? Math.max(5,strategy.scoreMin) :
    id===2 ? Math.max(6,strategy.scoreMin) :
    id===3 ? Math.max(7,strategy.scoreMin) :
    id===4 ? Math.max(8,strategy.scoreMin) :
    Math.max(9,strategy.scoreMin);

  if(score<adaptiveMin || !entry){
    return {
      valid:false,
      reason:`Score ${score} abaixo de ${adaptiveMin}; entrada=${entry||'nenhuma'}`
    };
  }

  const price=num((await client.prices({symbol}))[symbol]);
  return {
    valid:price>0,
    price,
    score,
    rsi:r,
    rsiPrevious:rPrev,
    e9,
    e21,
    atr:a,
    entry,
    strategy:version,
    volumeRatio:vr,
    pullback:pullbackConfirmed,
    cleanPullback,
    breakout,
    retest,
    retestLevel,
    breakoutAge,
    recovery,
    bullishBodyRatio,
    candleAtrRatio,
    lowerWickRatio:range>0?lowerWick/range:0,
    upperWickRatio:range>0?upperWick/range:0,
    distanceFromEma21:dist,
    marketRegime:intel?.regime || 'UNKNOWN',
    marketRiskScore:Number(intel?.riskScore||0),
    newsScore:Number(intel?.news?.score||0),
    newsSevere:Number(intel?.news?.severe||0),
    oiChange:Number(intel?.market?.oiChange||0),
    longShort:Number(intel?.market?.longShort||0),
    takerRatio:Number(intel?.market?.takerRatio||0),
    marketRet15m:Number(intel?.market?.ret15m||0),
    marketRet1h:Number(intel?.market?.ret1h||0),
    atrPercent:a>0&&p>0?(a/p)*100:0,
    reason:price>0?'':'PreÃ§o invÃ¡lido'
  };
}
async function openCount(userId,accountId,robotId=1){ await ensureSchema(); const r=await db.query(`SELECT COUNT(*)::int AS count FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND robot_id=$3 AND status='OPEN'`,[userId,accountId,robotId]); return num(r.rows[0]?.count); }
async function existingSymbol(userId,accountId,symbol,robotId=1){ await ensureSchema(); const r=await db.query(`SELECT id FROM robot_operations WHERE user_id=$1 AND account_id=$2 AND robot_id=$3 AND symbol=$4 AND status='OPEN' LIMIT 1`,[userId,accountId,robotId,symbol]); return !!r.rows.length; }

async function logOpenOrderState(userId,account,robotId,runner){
  try{
    const rows=await db.query(
      `SELECT symbol,buy_order_id,tp_order_id,buy_price,tp_price
       FROM robot_operations
       WHERE user_id=$1 AND account_id=$2 AND robot_id=$3 AND status='OPEN'
       ORDER BY id`,
      [userId,account.id,robotId]
    );

    if(!rows.rows.length){
      runner.lastOpenOrderState='';
      return;
    }

    const client=clientFor(account);
    const states=[];

    for(const op of rows.rows){
      let orders=[];
      try{ orders=await client.openOrders({symbol:op.symbol}); }catch(e){
        states.push(`${op.symbol}|ERRO_CONSULTA|${errText(e)}`);
        continue;
      }

      const relevant=(orders||[]).filter(o=>
        String(o.side||'').toUpperCase()==='SELL' ||
        String(o.orderId||'')===String(op.buy_order_id||'')
      );

      if(relevant.length){
        for(const order of relevant){
          states.push(`${op.symbol}|${String(order.side||'').toUpperCase()}|${order.orderId}|${String(order.status||'').toUpperCase()}`);
        }
      }else{
        states.push(`${op.symbol}|POSICAO_SEM_ORDEM_PROTECAO|-|OPEN`);
      }
    }

    const signature=states.join('||');
    if(signature===runner.lastOpenOrderState)return;
    runner.lastOpenOrderState=signature;

    for(const state of states){
      const [symbol,side,orderId,status]=state.split('|');
      if(side==='ERRO_CONSULTA'){
        robotLog(userId,account.id,robotId,
          `ORDEM EM ABERTO | ${symbol} | não foi possível consultar ordens Binance | ${orderId}`,
          'ERROR'
        );
      }else if(side==='POSICAO_SEM_ORDEM_PROTECAO'){
        robotLog(userId,account.id,robotId,
          `ENTRADA BLOQUEADA | ${symbol} | POSIÇÃO/ORDEM EM ABERTO no robô | sem SELL/TAKE PROFIT aberta no momento.`,
          'ERROR'
        );
      }else{
        robotLog(userId,account.id,robotId,
          `ENTRADA BLOQUEADA | ${symbol} | ORDEM EM ABERTO | lado=${side} | ordem=${orderId} | status=${status} | posição já protegida/aberta.`
        );
      }
    }
  }catch(e){
    robotLog(userId,account.id,robotId,`VERIFICAÇÃO DE ORDEM EM ABERTO | erro=${errText(e)}`,'ERROR');
  }
}

function quickTakeProfit(setup){
  /*
   * TP 100% adaptativo por operaÃ§Ã£o.
   * O robÃ´ nÃ£o recebe 1%, 1,5%, 2%, 2,5%... como regra fixa.
   * Ele estima o potencial atual usando qualidade do setup, volume,
   * volatilidade (ATR), regime, risco, notÃ­cias e impulso do mercado.
   * Faixa permitida: +1% a +5%, em degraus de 0,5%.
   */
  const score=num(setup?.score);
  const volume=num(setup?.volumeRatio);
  const rsiValue=num(setup?.rsi);
  const atrPct=num(setup?.atrPercent);
  const risk=num(setup?.marketRiskScore);
  const news=num(setup?.newsScore);
  const regime=String(setup?.marketRegime||'UNKNOWN').toUpperCase();
  const ret15=num(setup?.marketRet15m);
  const ret1=num(setup?.marketRet1h);
  const taker=num(setup?.takerRatio);

  let tp=1.0;

  // Qualidade técnica: setups melhores suportam alvos maiores.
  if(score>=9) tp+=2.0;
  else if(score>=8) tp+=1.5;
  else if(score>=7) tp+=1.0;
  else if(score>=6) tp+=0.5;

  // Liquidez/forÃ§a de fluxo.
  if(volume>=2.0) tp+=1.0;
  else if(volume>=1.50) tp+=0.5;

  if(taker>1.15) tp+=0.5;
  else if(taker>0 && taker<0.85) tp-=0.5;

  // Volatilidade suficiente aumenta o espaÃ§o do alvo.
  if(atrPct>=2.5) tp+=1.0;
  else if(atrPct>=1.5) tp+=0.5;
  else if(atrPct<0.6) tp-=0.5;

  // Momentum do mercado atual.
  if(ret15>0.50 && ret1>0.80) tp+=0.5;
  else if(ret15< -0.50 || ret1< -1.00) tp-=0.5;

  // Contexto macro/derivativos/notÃ­cias.
  if(news>=2) tp+=0.5;
  else if(news<=-2) tp-=1.0;

  if(regime==='RECOVERY') tp+=0.5;
  if(regime==='ATTENTION') tp-=0.5;
  if(regime==='STRESS') tp-=1.0;
  if(risk>=70) tp-=1.0;
  else if(risk>=50) tp-=0.5;

  // RSI alto reduz a expectativa de continuaÃ§Ã£o.
  if(rsiValue>=66) tp-=1.0;
  else if(rsiValue>=62) tp-=0.5;
  else if(rsiValue>=50 && rsiValue<=58) tp+=0.25;

  // Arredonda para 0,5% e limita a faixa pedida.
  tp=Math.round(tp*2)/2;
  return Math.max(1,Math.min(5,tp));
}

function quickOperationLimit(setups,planMax,reservedUsdt){
  /*
   * Capital decide quantas posiÃ§Ãµes PODEM ser abertas.
   * US$ 6 = 1 operaÃ§Ã£o; US$ 12 = 2; US$ 18+ = atÃ© o limite do plano.
   * A qualidade das oportunidades ainda pode reduzir esse nÃºmero.
   */
  const max=Math.max(1,Number(planMax)||1);
  const capital=num(reservedUsdt);
  const byCapital=Math.floor(capital/QUICK_MIN_USDT);
  const maxByCapital=Math.min(max,byCapital);

  if(!setups.length || maxByCapital<=0) return 0;

  const strong=setups.filter(s=>num(s.score)>=6);
  if(maxByCapital>=3 && strong.length>=3 && num(setups[0].score)>=8) return 3;
  if(maxByCapital>=2 && strong.length>=2 && num(setups[0].score)>=7) return 2;
  return 1;
}

async function quickReservedUsdt(client,userId,accountId,excludeRobotId=null){
  const r=await db.query(
    `SELECT quick_reserved_brl FROM robot_configs
     WHERE user_id=$1 AND account_id=$2 AND LOWER(strategy_version)='rapido'
       AND quick_reserved_brl>0
       AND ($3::int IS NULL OR robot_id<>$3)`,
    [userId,accountId,excludeRobotId]
  );
  if(!r.rows.length)return 0;
  const totalBrl=r.rows.reduce((sum,row)=>sum+num(row.quick_reserved_brl),0);
  if(totalBrl<=0)return 0;
  const rate=await usdtBrlRate(client);
  return rate>0?totalBrl/rate:0;
}

async function hasOperationalAccess(userId){
  return canOperate(await getUserAccess(userId));
}
async function buy(userId,account,config,symbol,robotId=1){
  if(!await hasOperationalAccess(userId))throw new Error('Teste encerrado ou plano vencido: novas compras bloqueadas.');
  const client=clientFor(account);
  const info=await client.exchangeInfo();
  const si=info.symbols.find(s=>s.symbol===symbol);
  if(!si)throw new Error('Par nÃ£o encontrado');

  const lot=si.filters.find(f=>f.filterType==='LOT_SIZE');
  const pf=si.filters.find(f=>f.filterType==='PRICE_FILTER');
  const nf=si.filters.find(f=>f.filterType==='NOTIONAL'||f.filterType==='MIN_NOTIONAL');
  const step=num(lot?.stepSize),tick=num(pf?.tickSize),minNot=num(nf?.minNotional);

  const ac=await client.accountInfo();
  // Binance pode retornar ativos com prefixo LD (ex.: LDUSDT).
  // O painel jÃ¡ normaliza esses ativos; o motor tambÃ©m precisa fazer isso
  // para nÃ£o enxergar saldo disponÃ­vel como zero.
  const usdt=freeBalance(ac,'USDT');
  const reservedOtherRobots=await quickReservedUsdt(client,userId,account.id,robotId);
  const operationalUsdt=Math.max(0,usdt-reservedOtherRobots);
  const usdtRaw=(ac.balances||[])
    .filter(b=>String(b?.asset||'').toUpperCase()==='USDT')
    .map(b=>({asset:b.asset,free:num(b.free),locked:num(b.locked)}));

  const ldUsdt=(ac.balances||[])
    .filter(b=>String(b?.asset||'').toUpperCase()==='LDUSDT')
    .map(b=>({asset:b.asset,free:num(b.free),locked:num(b.locked)}));
  const price=num((await client.prices({symbol}))[symbol]);

  robotLog(userId,account.id,robotId,
    `SALDO PARA ENTRADA | USDT disponÃ­vel=${usdt.toFixed(8)} | detalhes=${JSON.stringify(usdtRaw)}`
  );

  if(!(usdt>0)){
    const ld=num(ldUsdt.reduce((sum,b)=>sum+num(b.free),0));
    if(ld>0){
      throw new Error(
        `USDT Spot disponÃ­vel Ã© zero | encontrado LDUSDT=${ld.toFixed(8)} | LDUSDT nÃ£o Ã© USDT Spot negociÃ¡vel neste endpoint. Transfira/resgate o saldo para USDT Spot antes da entrada.`
      );
    }
    throw new Error(`Saldo USDT Spot disponÃ­vel Ã© zero | saldos encontrados=${JSON.stringify(usdtRaw)}`);
  }
  if(!(price>0))throw new Error('PreÃ§o atual invÃ¡lido');

  /*
   * COMPRA MARKET COM quoteOrderQty:
   *
   * Antes enviÃ¡vamos quantity = valor/preÃ§o. Entre a leitura do preÃ§o
   * e a execuÃ§Ã£o, o preÃ§o podia subir e a Binance rejeitava a ordem com
   * "insufficient balance", mesmo havendo USDT disponÃ­vel.
   *
   * quoteOrderQty limita diretamente quanto USDT serÃ¡ gasto na compra.
   * Assim a variaÃ§Ã£o do preÃ§o nÃ£o faz o custo ultrapassar o saldo.
   */
  let value;
  if(String(config.strategy_version||'').toLowerCase()==='rapido'){
    const openNow=await openCount(userId,account.id,robotId);
    const rate=await usdtBrlRate(client);
    const reservedBrl=num(config.quick_reserved_brl);
    const configuredUsdt=rate>0?reservedBrl/rate:0;
    const quickOps=Math.max(1,Number(config._quickOperationCount)||1);
    const availableUsdt=Math.max(0,Math.min(configuredUsdt,operationalUsdt));
    const budgetUsdt=Number(config._quickBudgetUsdt)>0
      ? Math.min(availableUsdt,Number(config._quickBudgetUsdt))
      : availableUsdt;
    const entryPercent=Math.min(100,Math.max(0.01,num(config.entry_percent)||99));

    // O nÃºmero de operaÃ§Ãµes jÃ¡ foi decidido pelo capital e pela qualidade.
    // Agora distribuÃ­mos o valor realmente disponÃ­vel entre as operaÃ§Ãµes escolhidas.
    const perOperationUsdt=budgetUsdt/quickOps;
    value=Number((perOperationUsdt*(entryPercent/100)).toFixed(8));

    robotLog(userId,account.id,robotId,
      `ORÃAMENTO RÃPIDO | configuradoâUS$ ${configuredUsdt.toFixed(8)} | disponÃ­velâUS$ ${availableUsdt.toFixed(8)} | orÃ§amento usadoâUS$ ${budgetUsdt.toFixed(8)} | divisÃ£o=${quickOps} operaÃ§Ã£o(Ãµes) | parcelaâUS$ ${perOperationUsdt.toFixed(8)} | entrada=${entryPercent.toFixed(2)}% | compraâUS$ ${value.toFixed(8)} | abertas=${openNow}/${quickOps} | mÃ­nimo por operaÃ§Ã£o=US$ ${QUICK_MIN_USDT.toFixed(2)} | saldo livre nÃ£o reservado nÃ£o serÃ¡ usado`
    );
  }else{
    value=Number((operationalUsdt*(num(config.entry_percent)/100)).toFixed(8));
  }

  const estimatedQty=roundDown(value/price,step);

  if(!(value>0))throw new Error(`Valor calculado invÃ¡lido | saldo operacional USDT=${operationalUsdt.toFixed(4)} | saldo total=${usdt.toFixed(4)} | entrada=${num(config.entry_percent)}%`);
  // US$ 6 Ã© o piso de capital da estratÃ©gia, nÃ£o um valor fixo
  // obrigatÃ³rio de cada ordem. O filtro real da ordem continua sendo o
  // minNotional/LOT_SIZE da Binance.
  if(estimatedQty<=0)throw new Error(`Quantidade calculada invÃ¡lida | saldo operacional USDT=${operationalUsdt.toFixed(4)} | entrada=${num(config.entry_percent)}%`);
  if(estimatedQty*price<minNot)throw new Error(`Valor da ordem abaixo do mÃ­nimo Binance | valorâ${(estimatedQty*price).toFixed(4)} USDT | mÃ­nimo=${minNot}`);

  robotLog(userId,account.id,robotId,
    `ORDEM DE COMPRA | ${symbol} | estratÃ©gia=${strategyInfo(config.strategy_version).name} | entrada=${num(config.entry_percent)}% | quoteOrderQty=${value.toFixed(8)} USDT | saldo=${usdt.toFixed(8)} USDT`
  );

  if(!await hasOperationalAccess(userId))throw new Error('Teste encerrado ou plano vencido: novas compras bloqueadas.');
  const order=await client.order({
    symbol,
    side:'BUY',
    type:'MARKET',
    quoteOrderQty:value
  });
  await sleep(1200);

  let executedQty=num(order.executedQty)||qty;
  let buyValue=num(order.cummulativeQuoteQty)||0;
  let buyPrice=buyValue>0?buyValue/executedQty:price;

  if(Array.isArray(order.fills)&&order.fills.length){
    let q=0,v=0;
    for(const f of order.fills){q+=num(f.qty);v+=num(f.qty)*num(f.price);}
    if(q>0){executedQty=q;buyPrice=v/q;}
  }

  const ac2=await client.accountInfo();
  const asset=symbol.replace(/USDT$/,'');
  const free=freeBalance(ac2,asset);
  qty=roundDown(Math.min(executedQty,free||executedQty),step);
  if(qty<=0)throw new Error('Saldo do ativo nÃ£o encontrado apÃ³s compra');

  const takeProfit = num(config._quickTakeProfit) > 0 ? num(config._quickTakeProfit) : num(config.take_profit);
  const tp = roundPrice(buyPrice * (1 + takeProfit / 100), tick);
  const stop=roundPrice(buyPrice*(1-num(config.stop_loss)/100),tick);

  let tpOrder=null;
  try{
    tpOrder=await client.order({symbol,side:'SELL',type:'LIMIT',quantity:qty,price:tp,timeInForce:'GTC'});
    robotLog(userId,account.id,
      `ORDEM DE VENDA CRIADA | ${symbol} | tipo=TAKE PROFIT | ordem=${tpOrder.orderId} | quantidade=${qty} | preÃ§o=${tp} | alvo=+${takeProfit}%`
    );
  }catch(e){
    // A COMPRA jÃ¡ foi executada. Falha ao criar o TP nÃ£o pode apagar a operaÃ§Ã£o
    // nem fazer o painel informar falsamente que a entrada nÃ£o aconteceu.
    // O monitorOpenOps() detectarÃ¡ tp_order_id nulo e tentarÃ¡ recriar a proteÃ§Ã£o.
    robotLog(
      userId,account.id,robotId,
      `COMPRA EXECUTADA | ${symbol} | TAKE PROFIT pendente para recriaÃ§Ã£o | erro=${errText(e)}`,
      'INFO'
    );
  }

  await db.query(
    `INSERT INTO robot_operations(user_id,account_id,robot_id,symbol,buy_order_id,tp_order_id,buy_price,quantity,tp_price,stop_price,status,opened_at,updated_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'OPEN',NOW(),NOW())`,
    [userId,account.id,robotId,symbol,String(order.orderId),tpOrder?String(tpOrder.orderId):null,buyPrice,qty,tp,stop]
  );

  robotLog(userId,account.id,
    `COMPRA REALIZADA | ${symbol} | ordem=${order.orderId} | preÃ§o=${buyPrice} | quantidade=${qty} | valorâ${(buyPrice*qty).toFixed(4)} USDT`
  );
  robotLog(userId,account.id,
    `PROTEÃÃO DA POSIÃÃO | ${symbol} | TAKE PROFIT=${tp} (+${num(config.take_profit)}%) | ordem SELL=${tpOrder?tpOrder.orderId:'PENDENTE'} | STOP LOSS=${config.stop_loss_active?'ATIVO '+stop:'DESATIVADO'}`
  );

  notificationService.notifyUser(userId,'buy','ð¢ COMPRA EXECUTADA',`${symbol} comprado a ${buyPrice} | quantidade=${qty} | valorâ${(buyPrice*qty).toFixed(4)} USDT | alvo=+${takeProfit}%`,{url:'/dashboard.html',tag:'trade-buy-'+symbol}).catch(e=>console.error('[NOTIFICATION BUY]:',e.message||e));

  return {symbol,buyOrderId:order.orderId,tpOrderId:tpOrder?tpOrder.orderId:null,buyPrice,quantity:qty,tpPrice:tp,stopPrice:stop};
}

async function executeApprovedSetups(userId,account,config,setups,robotId=1){
  const planLimit=Math.max(1,Number(config.max_operations)||1);
  const isQuick=String(config.strategy_version||'').toLowerCase()==='rapido';
  let quickBudgetUsdt=0;
  let decidedLimit=planLimit;

  if(isQuick){
    const client=clientFor(account);
    const rate=await usdtBrlRate(client);
    const configuredUsdt=rate>0?num(config.quick_reserved_brl)/rate:0;
    const accountInfo=await client.accountInfo();
    const freeUsdt=freeBalance(accountInfo,'USDT');
    quickBudgetUsdt=Math.min(configuredUsdt,freeUsdt);
    decidedLimit=Math.min(planLimit,quickOperationLimit(setups,planLimit,quickBudgetUsdt));
  }

  let open=await openCount(userId,account.id,robotId);

  const resultSummary={
    executed:0,
    failed:0,
    retryableBalance:false,
    decidedOperations:decidedLimit,
    quickBudgetUsdt
  };

  if(decidedLimit<=0){
    robotLog(userId,account.id,robotId,
      isQuick
        ? `OPERAÃÃO RÃPIDA BLOQUEADA | saldo/orÃ§amento disponÃ­vel=${quickBudgetUsdt.toFixed(4)} USDT | mÃ­nimo=US$ ${QUICK_MIN_USDT.toFixed(2)}.`
        : 'NENHUMA OPERAÃÃO DECIDIDA.'
    );
    return resultSummary;
  }

  if(open>=decidedLimit){
    robotLog(userId,account.id,robotId,
      `ENTRADAS BLOQUEADAS | ${open}/${decidedLimit} posiÃ§Ãµes decididas pelo robÃ´ jÃ¡ estÃ£o abertas.`
    );
    return resultSummary;
  }

  robotLog(userId,account.id,robotId,
    isQuick
      ? `DECISÃO DO ROBÃ RÃPIDO | oportunidades=${setups.length} | capital elegÃ­velâUS$ ${quickBudgetUsdt.toFixed(2)} | operaÃ§Ãµes escolhidas=${decidedLimit} | limite do plano=${planLimit}`
      : `EXECUÃÃO | oportunidades aprovadas=${setups.length} | limite do plano=${planLimit}`
  );

  for(const setup of setups){
    if(open>=decidedLimit)break;

    if(await existingSymbol(userId,account.id,setup.symbol,robotId)){
      robotLog(userId,account.id,robotId,`${setup.symbol} | NÃO COMPRAR | jÃ¡ existe operaÃ§Ã£o aberta nesse ativo.`);
      continue;
    }

    const takeProfit=isQuick?quickTakeProfit(setup):num(config.take_profit);
    const configForTrade=isQuick
      ? {...config,_quickTakeProfit:takeProfit,_quickOperationCount:decidedLimit,_quickBudgetUsdt:quickBudgetUsdt}
      : config;

    try{
      robotLog(userId,account.id,robotId,
        isQuick
          ? `${setup.symbol} | ENTRADA APROVADA | score=${num(setup.score)} | volume=${num(setup.volumeRatio).toFixed(2)}x | ATR=${num(setup.atrPercent).toFixed(2)}% | regime=${setup.marketRegime} | TP DECIDIDO=${takeProfit}%`
          : `${setup.symbol} | ENTRADA APROVADA | score=${num(setup.score)}`
      );

      const result=await buy(userId,account,configForTrade,setup.symbol,robotId);
      open++;
      resultSummary.executed++;

      robotLog(userId,account.id,robotId,
        `${setup.symbol} | POSIÃÃO ABERTA | ordem BUY=${result.buyOrderId} | ordem SELL/TP=${result.tpOrderId||'PENDENTE'} | alvo=+${takeProfit}% | saÃ­da automÃ¡tica ativa.`
      );
    }catch(e){
      resultSummary.failed++;
      const erro=errText(e);
      if(/saldo usdt disponÃ­vel Ã© zero|insufficient balance|account has insufficient balance|saldo.*zero/i.test(erro)){
        resultSummary.retryableBalance=true;
      }
      robotLog(userId,account.id,robotId,`${setup.symbol} | COMPRA NÃO EXECUTADA | motivo=${erro}`,'ERROR');
    }
  }

  return resultSummary;
}
async function closeOperationResult(op,exitPrice,reason){
  const buy=num(op.buy_price);
  const qty=num(op.quantity);
  const exit=num(exitPrice);
  const pct=buy>0&&exit>0 ? ((exit/buy)-1)*100 : null;
  const usdt=buy>0&&exit>0&&qty>0 ? (exit-buy)*qty : null;

  await db.query(
    `UPDATE robot_operations
     SET status='CLOSED',
         closed_at=NOW(),
         close_reason=$1,
         close_price=$2,
         result_percent=$3,
         result_usdt=$4,
         updated_at=NOW()
     WHERE id=$5`,
    [reason,exit||null,pct,usdt,op.id]
  );

  notificationService.notifyUser(op.user_id,'sell',reason === 'STOP' ? 'ð´ VENDA / STOP LOSS' : 'ð¢ VENDA / TAKE PROFIT',`${op.symbol} vendido a ${exit} | resultado=${pct===null?'â':pct.toFixed(2)+'%'} | ${usdt===null?'':(usdt>=0?'+':'')+usdt.toFixed(4)+' USDT'}`,{url:'/dashboard.html',tag:'trade-sell-'+op.symbol}).catch(e=>console.error('[NOTIFICATION SELL]:',e.message||e));

  return {exitPrice:exit,pct,usdt};
}

async function monitorOpenOps(userId,account,config,robotId=1){
  const client=clientFor(account);
  await ensureSchema();

  const r=await db.query(
    `SELECT * FROM robot_operations
     WHERE user_id=$1 AND account_id=$2 AND robot_id=$3 AND status='OPEN'
     ORDER BY id`,
    [userId,account.id,robotId]
  );

  for(const op of r.rows){
    try{
      const price=num((await client.prices({symbol:op.symbol}))[op.symbol]);
      if(!(price>0)) continue;

      const tpPrice=num(op.tp_price);
      const stopPrice=num(op.stop_price) ||
        (num(op.buy_price)>0 ? num(op.buy_price)*(1-num(config.stop_loss)/100) : 0);

      // STOP LOSS: cancela SELL pendente e vende o saldo restante a mercado.
      if(config.stop_loss_active && stopPrice>0 && price<=stopPrice){
        const cancelled=await cancelOpenSellOrders(client,op.symbol);
        await sleep(300);
        const market=await marketSellRemaining(client,op.symbol);

        if(market){
          robotLog(
            userId,account.id,robotId,
            `SAÃDA AUTOMÃTICA | ${op.symbol} | STOP LOSS | SELL MARKET | preÃ§oâ${price} | executado=${num(market.executedQty)} | SELL canceladas=${cancelled}`
          );
          const stopExit=num(market?.cummulativeQuoteQty)>0 && num(market?.executedQty)>0
            ? num(market.cummulativeQuoteQty)/num(market.executedQty)
            : price;
          const stopResult=await closeOperationResult(op,stopExit,'STOP');
        }else{
          robotLog(
            userId,account.id,robotId,
            `STOP LOSS ACIONADO | ${op.symbol} | nÃ£o foi possÃ­vel vender o saldo restante. Verifique saldo, quantidade mÃ­nima e filtros da Binance.`,
            'ERROR'
          );
        }
        continue;
      }

      // Consulta o estado da ordem TP.
      let ord=null;
      try{
        if(op.tp_order_id){
          ord=await client.getOrder({
            symbol:op.symbol,
            orderId:op.tp_order_id
          });
        }
      }catch(_){}

      // TP jÃ¡ preenchido pela Binance.
      if(ord && String(ord.status).toUpperCase()==='FILLED'){
        const filledPrice=num(ord?.cummulativeQuoteQty)>0 && num(ord?.executedQty)>0
          ? num(ord.cummulativeQuoteQty)/num(ord.executedQty)
          : (num(ord?.price)>0 ? num(ord.price) : price);
        const tpResult=await closeOperationResult(op,filledPrice,'TAKE_PROFIT');
        robotLog(
          userId,account.id,robotId,
          `SAÃDA AUTOMÃTICA | ${op.symbol} | TAKE PROFIT preenchido | preÃ§oâ${filledPrice} | alvo=${tpPrice} | resultado=${tpResult.pct===null?'-':tpResult.pct.toFixed(2)+'%'}`
        );
        continue;
      }

      // TP atingido, mas LIMIT nÃ£o fechou: cancela e vende MARKET.
      if(tpPrice>0 && price>=tpPrice){
        const cancelled=await cancelOpenSellOrders(client,op.symbol);
        await sleep(300);
        const market=await marketSellRemaining(client,op.symbol);

        if(market){
          robotLog(
            userId,account.id,robotId,
            `SAÃDA AUTOMÃTICA | ${op.symbol} | TAKE PROFIT A MERCADO | preÃ§oâ${price} | alvo=${tpPrice} | executado=${num(market.executedQty)} | SELL canceladas=${cancelled}`
          );
          const marketExit=num(market?.cummulativeQuoteQty)>0 && num(market?.executedQty)>0
            ? num(market.cummulativeQuoteQty)/num(market.executedQty)
            : price;
          const marketResult=await closeOperationResult(op,marketExit,'TAKE_PROFIT');
        }else{
          robotLog(
            userId,account.id,robotId,
            `TAKE PROFIT ATINGIDO | ${op.symbol} | nÃ£o foi possÃ­vel vender o saldo restante. Verifique saldo, quantidade mÃ­nima e filtros da Binance.`,
            'ERROR'
          );
        }
        continue;
      }

      // Se a SELL sumiu/cancelou e a posiÃ§Ã£o continua aberta, recria a proteÃ§Ã£o.
      const orderStatus=String(ord?.status||'').toUpperCase();

      if(tpPrice>0 && (!ord || !['NEW','PARTIALLY_FILLED'].includes(orderStatus))){
        try{
          const info=await client.exchangeInfo();
          const si=info.symbols.find(s=>s.symbol===op.symbol);
          const lot=si?.filters?.find(f=>f.filterType==='LOT_SIZE');
          const pf=si?.filters?.find(f=>f.filterType==='PRICE_FILTER');

          // CORREÃÃO SOMENTE DA PROTEÃÃO:
          // usa o saldo real disponÃ­vel na Binance para recriar o TP.
          // NÃ£o altera estratÃ©gia, intervalo, criptografia ou demais regras.
          const accountInfo=await client.accountInfo();
          const base=String(si?.baseAsset||'').toUpperCase();
          const balance=accountInfo.balances?.find(
            b=>String(b.asset||'').toUpperCase()===base
          );

          const free=num(balance?.free);
          const locked=num(balance?.locked);
          const configuredQty=num(op.quantity);
          const stepSize=num(lot?.stepSize);
          const minQty=num(lot?.minQty);

          const nf=si?.filters?.find(
            f=>f.filterType==='NOTIONAL'||f.filterType==='MIN_NOTIONAL'
          );
          const minNot=num(nf?.minNotional);
          const currentPrice=num((await client.prices({symbol:op.symbol}))[op.symbol]);

          // Protege somente o que realmente existe na Binance.
          const qty=roundDown(Math.min(configuredQty,free),stepSize);
          const tp=roundPrice(tpPrice,num(pf?.tickSize));

          // NÃ£o existe mais saldo do ativo: encerra somente a operaÃ§Ã£o Ã³rfÃ£.
          if(free<=0 || qty<=0){
            await db.query(
              `UPDATE robot_operations
               SET status='CLOSED',
                   closed_at=NOW(),
                   close_reason='NO_BALANCE',
                   updated_at=NOW()
               WHERE id=$1 AND status='OPEN'`,
              [op.id]
            );

            robotLog(
              userId,account.id,robotId,
              `OPERAÃÃO ENCERRADA | ${op.symbol} | proteÃ§Ã£o perdida e saldo Binance zerado | registrado=${configuredQty} | livre=${free} | bloqueado=${locked} | motivo=NO_BALANCE`
            );
            continue;
          }

          // Se existe saldo parcial, recria o TP somente para o saldo disponÃ­vel.
          const validMinQty=!minQty || qty>=minQty;
          const validMinNot=!minNot || (currentPrice>0 && qty*currentPrice>=minNot);

          if(!validMinQty || !validMinNot || !(tp>0)){
            robotLog(
              userId,account.id,robotId,
              `PROTEÃÃO PENDENTE | ${op.symbol} | saldo disponÃ­vel nÃ£o atende aos filtros Binance | registrado=${configuredQty} | livre=${free} | quantidade=${qty} | mÃ­nimoQty=${minQty} | mÃ­nimoNotional=${minNot}`,
              'ERROR'
            );
            continue;
          }

          const recreated=await client.order({
            symbol:op.symbol,
            side:'SELL',
            type:'LIMIT',
            quantity:qty,
            price:tp,
            timeInForce:'GTC'
          });

          await db.query(
            `UPDATE robot_operations
             SET tp_order_id=$1,quantity=$2,updated_at=NOW()
             WHERE id=$3`,
            [String(recreated.orderId),qty,op.id]
          );

          robotLog(
            userId,account.id,robotId,
            `PROTEÃÃO RECRIADA | ${op.symbol} | SELL/TP=${recreated.orderId} | quantidade=${qty} | preÃ§o=${tp} | saldo livre=${free}`
          );
        }catch(e){
          robotLog(
            userId,account.id,robotId,
            `PROTEÃÃO PERDIDA | ${op.symbol} | nÃ£o foi possÃ­vel recriar TP | ${errText(e)}`,
            'ERROR'
          );
        }
      }
    }catch(e){
      console.error(`ROBOT OP ${op.symbol}:`,errText(e));
      robotLog(
        userId,account.id,robotId,
        `ERRO AO MONITORAR ${op.symbol} | ${errText(e)}`,
        'ERROR'
      );
    }
  }
}

async function topVolumePairs(client,maxCoins){
  const tickers=await client.dailyStats();
  console.log(`[ROBO] SCANNER V6 | Binance retornou ${Array.isArray(tickers)?tickers.length:0} pares.`);
  return tickers
    .filter(t=>{
      const symbol=String(t.symbol||'').toUpperCase();
      const base=symbol.endsWith('USDT')?symbol.slice(0,-4):'';
      return symbol.endsWith('USDT') && base && !isStable(base) && !isLeveraged(base) && !BLOCKED.has(base);
    })
    .sort((a,b)=>num(b.quoteVolume)-num(a.quoteVolume))
    .slice(0,num(maxCoins));
}

async function scanByProfile(userId,account,config,robotId=1){
  const client=clientFor(account);
  const info=await client.exchangeInfo();
  const version=String(config.strategy_version||'premium').toLowerCase();
  const strategy=strategyInfo(version);

  robotLog(userId,account.id,robotId,`ANÃLISE INICIADA | estratÃ©gia=${strategy.name} | versÃ£o=${version} | intervalo=${config.interval} | mÃ¡ximo moedas=${config.max_coins}`);
  robotLog(userId,account.id,robotId,'INDICADORES V8 | EMA9 + EMA21 + RSI14 + ATR + volume + PULLBACK/RETOMADA + BREAKOUT/RETESTE + NOTÃCIAS + OI + LONG/SHORT + TAKER + FUNDING + CRASH GUARD');

  let pairs=[];
  let market={favoravel:true,quente:false,score:0};

  // A mesma inteligÃªncia Ã© usada por TODOS os cinco robÃ´s.
  let intelligence;
  try{
    intelligence=await getMarketIntelligence();
    market.intelligence=intelligence;
    robotLog(userId,account.id,robotId,'INTELIGÃNCIA | regime='+intelligence.regime+' | risco='+fmtNum(intelligence.riskScore)+' | notÃ­cias='+fmtNum(intelligence.news?.score)+' | OI='+fmtNum(intelligence.market?.oiChange)+'% | L/S='+fmtNum(intelligence.market?.longShort)+' | taker='+fmtNum(intelligence.market?.takerRatio)+' | liquidaÃ§Ã£o='+intelligence.market?.liquidationRisk);
  }catch(e){
    intelligence={regime:'ATTENTION',riskScore:0,allowNewEntries:true,market:{},news:{score:0,severe:0}};
    market.intelligence=intelligence;
    robotLog(userId,account.id,robotId,'INTELIGÃNCIA INDISPONÃVEL | anÃ¡lise tÃ©cnica mantida | '+errText(e),'ERROR');
  }

  if(intelligence.regime==='CRASH'){
    robotLog(userId,account.id,robotId,'CRASH GUARD | novas compras BLOQUEADAS para esta estratÃ©gia.');
    return [];
  }

  if(strategy.mode==='volume'){
    const raw=await topVolumePairs(client,Number(config.max_coins));
    pairs=raw.map(x=>({symbol:x.symbol,baseAsset:String(x.symbol).replace(/USDT$/,'')}));
    robotLog(userId,account.id,robotId,`${strategy.name} | TOP ${pairs.length} por volume USDT selecionadas.`);
  }else{
    pairs=await top20(client,info,Number(config.max_coins));
    robotLog(userId,account.id,robotId,`${strategy.name} | TOP ${pairs.length} por market cap selecionadas.`);
    market=await marketFilter(client);
    market.intelligence=intelligence;
    robotLog(userId,account.id,robotId,`FILTRO BTC | score=${fmtNum(market.score)} | mÃ­nimo=${strategy.marketMinScore} | favorÃ¡vel=${market.favoravel?'SIM':'NÃO'} | aquecido=${market.quente?'SIM':'NÃO'}`);
  }

  // Reanexa a inteligÃªncia porque marketFilter cria seu prÃ³prio objeto tÃ©cnico.
  market.intelligence=intelligence;

  // Alertas de mercado funcionam em todas as estratÃ©gias, inclusive OperaÃ§Ãµes RÃ¡pidas.
  try {
    const ticker = await client.dailyStats({symbol:'BTCUSDT'});
    const change = Number(ticker?.priceChangePercent || 0);
    const stateKey = userId + ':' + account.id + ':' + robotId;
    const previous = marketAlertState.get(stateKey);
    const direction = change >= 2 ? 'up' : change <= -2 ? 'down' : 'neutral';
    const now = Date.now();
    const shouldNotify = !previous ||
      (direction !== previous.direction && direction !== 'neutral') ||
      Math.abs(Number(market.score) - Number(previous.score || 0)) >= 2;
    const cooldownOk = !previous || now - previous.at > 30 * 60 * 1000;
    if (shouldNotify && cooldownOk && direction !== 'neutral') {
      const title = direction === 'up' ? 'ð BTC em alta' : 'ð BTC em queda';
      const body = `BTC 24h: ${change >= 0 ? '+' : ''}${change.toFixed(2)}% | filtro de mercado: score ${market.score} | favorÃ¡vel: ${market.favoravel ? 'SIM' : 'NÃO'}`;
      notificationService.notifyUser(userId,'market',title,body,{url:'/dashboard.html',tag:'market-btc'}).catch(e=>console.error('[NOTIFICATION MARKET]:',e.message||e));
      marketAlertState.set(stateKey,{direction,score:market.score,at:now});
    } else if (!previous) {
      marketAlertState.set(stateKey,{direction,score:market.score,at:now});
    }
  } catch (e) {
    console.error('[MARKET NOTIFICATION]:',e.message||e);
  }

  if(!market.favoravel || market.score<strategy.marketMinScore){
    robotLog(userId,account.id,robotId,`SEM COMPRA | mercado nÃ£o passou no filtro da estratÃ©gia ${strategy.name}.`);
    return [];
  }

  const setups=[];
  for(const p of pairs){
    try{
      const setup=await analyze(client,p.symbol,market,config.interval,version);
      if(setup.valid){
        robotLog(userId,account.id,robotId,`${p.symbol} | APROVADA | score=${fmtNum(setup.score)} | RSI14=${fmtNum(setup.rsi)} | EMA9=${fmtNum(setup.e9)} | EMA21=${fmtNum(setup.e21)} | volume=${fmtNum(setup.volumeRatio)}x | sinal=${setup.entry}`);
        setups.push({...p,...setup});
      }else{
        robotLog(userId,account.id,robotId,`${p.symbol} | REJEITADA | motivo=${setup.reason||'filtros nÃ£o atendidos'} | score=${fmtNum(setup.score)} | RSI14=${fmtNum(setup.rsi)} | EMA9=${fmtNum(setup.e9)} | EMA21=${fmtNum(setup.e21)} | volume=${fmtNum(setup.volumeRatio)}x | sinal=${setup.entry||'-'}`);
      }
    }catch(e){
      robotLog(userId,account.id,robotId,`${p.symbol} | ERRO NA ANÃLISE | ${errText(e)}`,'ERROR');
    }
  }
  setups.sort((a,b)=>Number(b.score||0)-Number(a.score||0));
  robotLog(userId,account.id,robotId,`RESULTADO DA BUSCA | estratÃ©gia=${strategy.name} | analisadas=${pairs.length} | aprovadas=${setups.length} | rejeitadas=${pairs.length-setups.length}`);
  return setups;
}
async function scanV6(userId,account,config,robotId=1){
  return scanByProfile(userId,account,{...config,strategy_version:'medio'},robotId);
}
async function scan(userId,account,config,robotId=1){
  const version=String(config.strategy_version||'premium').toLowerCase();
  if(version==='v7.1')return scanByProfile(userId,account,{...config,strategy_version:'premium'},robotId);
  if(version==='v6')return scanByProfile(userId,account,{...config,strategy_version:'medio'},robotId);
  return scanByProfile(userId,account,STRATEGIES[version]?config:{...config,strategy_version:'premium'},robotId);
}

function intervalToMs(interval){
  const map={
    '1m':60*1000,
    '5m':5*60*1000,
    '15m':15*60*1000,
    '30m':30*60*1000,
    '1h':60*60*1000,
    '1h30':90*60*1000,
    '2h':120*60*1000,
    '2h30':150*60*1000
  };
  return map[String(interval||'1h')] || 60*60*1000;
}

async function loop(userId,accountId,robotId=1){
  const key=`${userId}:${accountId}:${robotId}`;

  if(runners.has(key))return;

  const runner={
    stop:false,
    blockedByOpenLimit:false,
    lastOpenOrderState:''
  };

  runners.set(key,runner);

  /*
   * CONTROLE DE TEMPO DAS PESQUISAS
   *
   * A pesquisa de novas moedas respeita o intervalo configurado:
   * 5m   = 5 minutos
   * 15m  = 15 minutos
   * 30m  = 30 minutos
   * 1h   = 1 hora
   * 1h30 = 1 hora e 30 minutos
   * 2h   = 2 horas
   * 2h30 = 2 horas e 30 minutos
   *
   * O monitoramento das operaÃ§Ãµes continua a cada 15 segundos.
   */
  let nextScanAt=0;

  try{
    while(!runner.stop){

      const account=await getAccount(userId,accountId);
      const config=await getConfig(userId,accountId,robotId);

      if(!account||!config||!config.running)break;

      try{

        /*
         * 1. MONITORAMENTO DAS OPERAÃÃES
         *
         * TP, SL e proteÃ§Ã£o continuam sendo monitorados
         * independentemente do intervalo de pesquisa.
         */
        await monitorOpenOps(
          userId,
          account,
          config,
          robotId
        );

        /*
         * 2. VERIFICA QUANTAS OPERAÃÃES ESTÃO ABERTAS
         */
        if(!await hasOperationalAccess(userId)){await sleep(15000);continue;}
        const limit=Math.max(
          1,
          Number(config.max_operations)||1
        );

        const open=await openCount(
          userId,
          account.id,
          robotId
        );

        /*
         * 3. LIMITE DE OPERAÃÃES ATINGIDO
         *
         * Exemplo: max_operations=3 e open=3.
         *
         * NÃ£o pesquisa novas moedas.
         * Continua monitorando as operaÃ§Ãµes a cada 15 segundos.
         *
         * IMPORTANTE:
         * NÃ£o zeramos nextScanAt aqui. O intervalo continua
         * sendo respeitado.
         */
        if(open>0){
          await logOpenOrderState(userId,account,robotId,runner);
        }

        if(open>=limit){

          if(!runner.blockedByOpenLimit){

            robotLog(
              userId,
              account.id,
              robotId,
              `ENTRADAS BLOQUEADAS | ${open}/${limit} operaÃ§Ãµes simultÃ¢neas abertas | existe ordem/posiÃ§Ã£o em aberto | aguardando encerramento para liberar nova entrada.`
            );

            runner.blockedByOpenLimit=true;
          }

          await sleep(15000);

          continue;
        }

        /*
         * 4. EXISTE ESPAÃO PARA NOVA OPERAÃÃO
         *
         * Se anteriormente estava no limite e uma operaÃ§Ã£o fechou,
         * nÃ£o fazemos uma pesquisa imediatamente.
         *
         * A prÃ³xima pesquisa continua obedecendo nextScanAt.
         */
        if(runner.blockedByOpenLimit){

          // Uma operaÃ§Ã£o foi encerrada enquanto o limite estava cheio.
          // A prÃ³xima busca deve acontecer imediatamente, sem esperar
          // novamente o intervalo completo configurado.
          nextScanAt=0;

          robotLog(
            userId,
            account.id,
            robotId,
            `OPERAÃÃO ENCERRADA | ${open}/${limit} operaÃ§Ãµes abertas | nova oportunidade liberada | iniciando nova busca agora.`
          );

          runner.blockedByOpenLimit=false;
        }

        /*
         * 5. HORA DA NOVA PESQUISA?
         */
        if(Date.now()>=nextScanAt){

          const strategy=strategyInfo(
            String(config.strategy_version||'premium')
          );

          const interval=config.interval||'1h';
          const intervalMs=intervalToMs(interval);

          robotLog(
            userId,
            account.id,
            robotId,
            `CICLO DE BUSCA | estratÃ©gia=${strategy.name} | entrada=${config.entry_percent}% | TP=${String(config.strategy_version).toLowerCase()==='rapido'?'DINÃMICO 1%â5%':config.take_profit+'%'} | SL=${config.stop_loss_active && num(config.stop_loss)>0?'ATIVO '+config.stop_loss+'%':'DESATIVADO'} | intervalo=${interval} | moedas=${config.max_coins} | operaÃ§Ãµes abertas=${open}/${limit}`
          );

          /*
           * PESQUISA DAS MOEDAS
           */
          const setups=await scan(
            userId,
            account,
            config,
            robotId
          );

          /*
           * EXECUÃÃO DAS ENTRADAS APROVADAS
           */
          let executionSummary={
            executed:0,
            failed:0,
            retryableBalance:false
          };

          if(setups.length){

            executionSummary=await executeApprovedSetups(
              userId,
              account,
              config,
              setups,
              robotId
            );

          }else{

            robotLog(
              userId,
              account.id,
              robotId,
              `NENHUMA ENTRADA | nenhuma moeda passou por todos os filtros da estratÃ©gia ${strategy.name}.`
            );
          }

          /*
           * Se uma oportunidade foi aprovada mas a compra falhou por
           * saldo indisponÃ­vel, nÃ£o esperamos o intervalo completo.
           * Isso permite que uma API recÃ©m-carregada/atualizada seja
           * testada novamente rapidamente.
           */
          const retryInMs=
            executionSummary.retryableBalance
              ? 60*1000
              : intervalMs;

          nextScanAt=Date.now()+retryInMs;

          robotLog(
            userId,
            account.id,
            robotId,
            executionSummary.retryableBalance
              ? `RETESTE DE COMPRA AGENDADO | saldo/API indisponÃ­vel na tentativa anterior | nova pesquisa em aproximadamente 1 minuto.`
              : `PRÃXIMA PESQUISA AGENDADA | intervalo=${interval} | aproximadamente em ${Math.round(intervalMs/60000)} minuto(s).`
          );
        }

      }catch(e){

        robotLog(
          userId,
          account.id,
          robotId,
          `ERRO NO CICLO | ${errText(e)}`,
          'ERROR'
        );

        /*
         * Mesmo em caso de erro, nÃ£o tenta pesquisar novamente
         * a cada 15 segundos.
         */
        if(Date.now()>=nextScanAt){

          nextScanAt=
            Date.now()+
            intervalToMs(config.interval);
        }
      }

      /*
       * 15 segundos = frequÃªncia de supervisÃ£o.
       * NÃ£o Ã© a frequÃªncia de pesquisa das moedas.
       */
      await sleep(15000);
    }

  }finally{

    runners.delete(key);
  }
}

async function start(userId,accountId,robotId=1){
  await ensureSchema();

  const account=await getAccount(userId,accountId);
  if(!account)throw new Error('Conta Binance nÃ£o encontrada');
  if(!account.active)throw new Error('Conta Binance inativa');

  const c=await getConfig(userId,accountId,robotId);
  if(!c)throw new Error('Configure o robÃ´ antes de iniciar');

  const planRules=await getUserPlanRules(userId);
  if(!planRules)throw new Error('Assinatura ativa nÃ£o encontrada.');

  if(strategyLevel(c.strategy_version)>planRules.strategyLevel){
    throw new Error(`A estratÃ©gia ${strategyInfo(c.strategy_version).name} nÃ£o estÃ¡ liberada no plano ${planRules.name}.`);
  }

  if(Number(c.max_operations)>planRules.maxOperations){
    throw new Error(`Seu plano ${planRules.name} permite no mÃ¡ximo ${planRules.maxOperations} operaÃ§Ã£o(Ãµes) simultÃ¢nea(s).`);
  }

  // OperaÃ§Ãµes RÃ¡pidas: US$ 6 Ã© o mÃ­nimo TOTAL para habilitar
  // a estratÃ©gia. O robÃ´ calcula sozinho quantas operaÃ§Ãµes cabem no capital.
  if(String(c.strategy_version||'').toLowerCase()==='rapido'){
    const client=clientFor(account);
    const rate=await usdtBrlRate(client);
    const reservedUsdt=num(c.quick_reserved_brl)/rate;
    const info=await client.accountInfo();
    const freeUsdt=freeBalance(info,'USDT');

    if(reservedUsdt < QUICK_MIN_USDT){
      throw new Error(
        `Reserva insuficiente para OperaÃ§Ãµes RÃ¡pidas | reservadoâUS$ ${reservedUsdt.toFixed(2)} | mÃ­nimo total=US$ ${QUICK_MIN_USDT.toFixed(2)}`
      );
    }

    // O robô pode permanecer LIGADO mesmo sem saldo Spot disponível.
    // A falta de saldo bloqueia somente a ENTRADA, não o motor.
    if(freeUsdt < QUICK_MIN_USDT){
      robotLog(
        userId,account.id,robotId,
        `ROBÔ RÁPIDO LIGADO | saldo Spot disponível=US$ ${freeUsdt.toFixed(2)} | ENTRADAS BLOQUEADAS até existir saldo mínimo de US$ ${QUICK_MIN_USDT.toFixed(2)}.`
      );
    }
  }

  // Compatibilidade: configuraÃ§Ãµes antigas com Stop Loss 0 ficam sem SL.
  if(Number(c.stop_loss)<=0){
    await db.query(
      `UPDATE robot_configs SET stop_loss=0,stop_loss_active=false,updated_at=NOW()
       WHERE user_id=$1 AND account_id=$2 AND robot_id=$3`,
      [userId,accountId,robotId]
    );
    c.stop_loss=0;
    c.stop_loss_active=false;
  }

  if(Boolean(c.stop_loss_active) && !planRules.stopLoss){
    throw new Error('Stop Loss estÃ¡ disponÃ­vel a partir do plano Profissional.');
  }

  const key=`${userId}:${accountId}:${robotId}`;
  const oldRunner=runners.get(key);

  if(oldRunner){
    oldRunner.stop=true;
    const deadline=Date.now()+20000;
    while(runners.has(key)&&Date.now()<deadline)await sleep(250);
    if(runners.has(key))
      throw new Error('O robÃ´ anterior ainda estÃ¡ encerrando. Aguarde alguns segundos e tente novamente.');
  }

  const runningRobots=await getRunningRobotCount(userId);
  if(!oldRunner && runningRobots>=planRules.maxRobots){
    throw new Error(`Limite de robÃ´s atingido: seu plano ${planRules.name} permite atÃ© ${planRules.maxRobots} robÃ´(s) ativo(s).`);
  }

  await db.query(
    `UPDATE robot_configs SET running=true,updated_at=NOW()
     WHERE user_id=$1 AND account_id=$2 AND robot_id=$3`,
    [userId,accountId,robotId]
  );

  await db.query(
    `INSERT INTO robot_logs(user_id,account_id,robot_id,level,message) VALUES($1,$2,$3,'INFO',$4)`,
    [userId,accountId,robotId,`ROBO VERSÃO ${String(c.strategy_version).toUpperCase()} LIGADO | configuraÃ§Ã£o ativa | entrada=${num(c.entry_percent)}% | TP=${String(c.strategy_version).toLowerCase()==='rapido'?'AUTOMÃTICO 1%â2,5%':num(c.take_profit)+'%'} | SL=${c.stop_loss_active?'ATIVO':'DESATIVADO'} | intervalo=${c.interval}`]
  );
  console.log(`[ROBO] VERSÃO ${String(c.strategy_version).toUpperCase()} LIGADO | usuÃ¡rio=${userId} | conta=${accountId}`);

  loop(userId,String(accountId),robotId);
  await sleep(150);

  const status=await getStatus(userId,accountId,robotId);
  if(!status.engineRunning){
    await db.query(`UPDATE robot_configs SET running=false,updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND robot_id=$3`,[userId,accountId,robotId]);
    throw new Error('A configuraÃ§Ã£o foi ativada, mas o motor do robÃ´ nÃ£o iniciou.');
  }

  return status;
}
async function stop(userId,accountId,robotId=1){
  await ensureSchema();

  const key=`${userId}:${accountId}:${robotId}`;
  const runner=runners.get(key);
  if(runner)runner.stop=true;

  await db.query(
    `UPDATE robot_configs SET running=false,updated_at=NOW()
     WHERE user_id=$1 AND account_id=$2 AND robot_id=$3`,
    [userId,accountId,robotId]
  );

  const deadline=Date.now()+20000;
  while(runners.has(key)&&Date.now()<deadline)await sleep(250);

  const cfg=await getConfig(userId,accountId,robotId);
  await db.query(
    `INSERT INTO robot_logs(user_id,account_id,robot_id,level,message) VALUES($1,$2,$3,'INFO',$4)`,
    [userId,accountId,robotId,`ROBO DESLIGADO | estratÃ©gia=${strategyInfo(String(cfg?.strategy_version||'premium')).name} | comando PARAR ROBÃ confirmado`]
  );
  console.log(`[ROBO] ROBÃ ${robotId} DESLIGADO | usuÃ¡rio=${userId} | conta=${accountId} | estratÃ©gia=${strategyInfo(String(cfg?.strategy_version||'premium')).name}`);

  return getStatus(userId,accountId,robotId);
}
async function getNotificationSummary(userId){
  await ensureSchema();

  const [userResult, planResult, robotResult, accountsResult] = await Promise.all([
    db.query(`SELECT name FROM users WHERE id=$1 LIMIT 1`,[userId]),
    db.query(`SELECT plan FROM subscriptions WHERE user_id=$1 AND status='ACTIVE' ORDER BY created_at DESC LIMIT 1`,[userId]),
    db.query(`SELECT robot_id,account_id,strategy_version,interval,max_operations,take_profit,stop_loss,stop_loss_active,running
              FROM robot_configs WHERE user_id=$1 ORDER BY account_id,robot_id`,[userId]),
    db.query(`SELECT id,name,active FROM binance_accounts WHERE user_id=$1 AND active=true ORDER BY id`,[userId])
  ]);

  const userName=String(userResult.rows[0]?.name||"Cliente").trim();
  const plan=String(planResult.rows[0]?.plan||"Sem plano").trim();

  const robots=robotResult.rows.map(r=>({
    robotId:Number(r.robot_id||1),
    accountId:Number(r.account_id),
    strategy:strategyInfo(r.strategy_version).name,
    interval:String(r.interval||"1h"),
    maxOperations:Number(r.max_operations||0),
    takeProfit:num(r.take_profit),
    stopLoss:num(r.stop_loss),
    stopLossActive:Boolean(r.stop_loss_active),
    running:Boolean(r.running)
  }));

  const accounts=[];
  const allOpen=[];
  let totalUsdt=0;
  let totalFreeUsdt=0;
  let totalRealized24h=0;
  let totalRealized7d=0;
  let totalUnrealized=0;
  let closed24h=0;
  let wins24h=0;
  let losses24h=0;
  let winSum24h=0;
  let lossSum24h=0;
  let buys24h=0;
  let sells24h=0;
  let bestTrade=null;
  let worstTrade=null;
  let market={btc24h:null,eth24h:null};

  for(const account of accountsResult.rows){
    try{
      const dbAccount=await getAccount(userId,account.id);
      if(!dbAccount) continue;

      const client=clientFor(dbAccount);
      const [info,prices,usdtBrl]=await Promise.all([
        client.accountInfo(),
        client.prices(),
        usdtBrlRate(client)
      ]);

      const assets=[];
      let accountUsdt=0;
      let accountFreeUsdt=0;
      let accountUnrealized=0;
      let accountInvested=0;

      for(const b of (info.balances||[])){
        const free=num(b.free);
        const locked=num(b.locked);
        const total=free+locked;
        if(total<=0) continue;

        const asset=String(b.asset||"").toUpperCase();
        if(asset==="USDT") accountFreeUsdt+=free;

        let valueUsdt=0;
        if(asset==="USDT") valueUsdt=total;
        else if(asset==="USDC") valueUsdt=total*num(prices.USDCUSDT||1);
        else {
          const direct=num(prices[asset+"USDT"]);
          if(direct>0) valueUsdt=total*direct;
        }

        if(valueUsdt>=0.01){
          accountUsdt+=valueUsdt;
          assets.push({asset,total,valueUsdt,free,locked});
        }
      }

      assets.sort((a,b)=>b.valueUsdt-a.valueUsdt);

      const ops=await db.query(
        `SELECT symbol,buy_price,quantity,tp_price,stop_price,status,result_usdt,result_percent,
                opened_at,closed_at,robot_id
         FROM robot_operations
         WHERE user_id=$1 AND account_id=$2
         ORDER BY id DESC LIMIT 500`,
        [userId,account.id]
      );

      const nowMs=Date.now();
      const since24=nowMs-24*60*60*1000;
      const since7=nowMs-7*24*60*60*1000;
      let realized24h=0;
      let realized7d=0;

      for(const op of ops.rows){
        const openedMs=op.opened_at?new Date(op.opened_at).getTime():0;
        const closedMs=op.closed_at?new Date(op.closed_at).getTime():0;
        const result=num(op.result_usdt);

        if(openedMs>=since24) buys24h++;
        if(closedMs>=since24){
          sells24h++;
          if(op.result_usdt!=null){
            realized24h+=result;
            closed24h++;
            if(result>0){wins24h++;winSum24h+=result;}
            else if(result<0){losses24h++;lossSum24h+=Math.abs(result);}
            const trade={
              symbol:String(op.symbol||"").toUpperCase(),
              resultUsdt:result,
              resultPercent:num(op.result_percent)
            };
            if(!bestTrade||result>bestTrade.resultUsdt) bestTrade=trade;
            if(!worstTrade||result<worstTrade.resultUsdt) worstTrade=trade;
          }
        }
        if(closedMs>=since7 && op.result_usdt!=null) realized7d+=result;

        if(String(op.status||"").toUpperCase()==="OPEN"){
          const symbol=String(op.symbol||"").toUpperCase();
          const price=num(prices[symbol]);
          const buy=num(op.buy_price);
          const qty=num(op.quantity);
          if(price>0&&buy>0&&qty>0){
            const invested=buy*qty;
            const currentValue=price*qty;
            const pnl=currentValue-invested;
            const openedAt=openedMs||nowMs;
            const durationMinutes=Math.max(0,Math.floor((nowMs-openedAt)/60000));

            totalUnrealized+=pnl;
            accountUnrealized+=pnl;
            accountInvested+=invested;

            allOpen.push({
              account:account.name,
              accountId:Number(account.id),
              robotId:Number(op.robot_id||1),
              symbol,quantity:qty,buyPrice:buy,currentPrice:price,
              invested,currentValue,pnlUsdt:pnl,
              pnlPercent:(price/buy-1)*100,
              tpPrice:num(op.tp_price),
              stopPrice:num(op.stop_price),
              durationMinutes,
              openedAt:op.opened_at
            });
          }
        }
      }

      totalRealized24h+=realized24h;
      totalRealized7d+=realized7d;
      totalUsdt+=accountUsdt;
      totalFreeUsdt+=accountFreeUsdt;

      accounts.push({
        id:Number(account.id),
        name:account.name,
        totalUsdt:accountUsdt,
        totalBrl:accountUsdt*usdtBrl,
        freeUsdt:accountFreeUsdt,
        invested:accountInvested,
        unrealized:accountUnrealized,
        realized24h,
        assets:assets.slice(0,8)
      });

      if(market.btc24h===null||market.eth24h===null){
        try{
          const [btcStats,ethStats]=await Promise.all([
            client.dailyStats({symbol:"BTCUSDT"}),
            client.dailyStats({symbol:"ETHUSDT"})
          ]);
          const btc=Number(btcStats?.priceChangePercent);
          const eth=Number(ethStats?.priceChangePercent);
          if(Number.isFinite(btc)) market.btc24h=btc;
          if(Number.isFinite(eth)) market.eth24h=eth;
        }catch(_){}
      }
    }catch(error){
      console.error("[NOTIFICAÃÃES] resumo conta:",account.id,error.message||error);
    }
  }

  allOpen.sort((a,b)=>b.pnlUsdt-a.pnlUsdt);

  const combined24h=totalRealized24h+totalUnrealized;
  const winRate=closed24h>0?(wins24h/closed24h)*100:0;
  const avgWin=wins24h>0?winSum24h/wins24h:0;
  const avgLoss=losses24h>0?lossSum24h/losses24h:0;

  return {
    userName,plan,robots,
    totalUsdt,
    totalBrl:accounts.reduce((s,a)=>s+a.totalBrl,0),
    totalFreeUsdt,
    totalInvested:accounts.reduce((s,a)=>s+a.invested,0),
    totalCurrentOpenValue:accounts.reduce((s,a)=>s+a.invested,0)+totalUnrealized,
    realized24h:totalRealized24h,
    realized7d:totalRealized7d,
    unrealized:totalUnrealized,
    combined24h,
    openCount:allOpen.length,
    open:allOpen,
    closed24h,wins24h,losses24h,winRate,avgWin,avgLoss,
    buys24h,sells24h,bestTrade,worstTrade,market,accounts
  };
}

function formatNotificationSummary(resumo,{teste=false}={}) {
  const sinal=v=>Number(v)>=0?"+":"-";
  const money=v=>"US$ "+Math.abs(Number(v)||0).toFixed(2);
  const pct=v=>sinal(v)+Math.abs(Number(v)||0).toFixed(2)+"%";
  const status=resumo.robots.some(r=>r.running)?"OPERANDO":"PARADO";
  const ativos=resumo.robots.filter(r=>r.running).length;

  // As primeiras linhas sÃ£o propositalmente curtas para aparecerem
  // na notificaÃ§Ã£o recolhida do Android/Samsung.
  const linhas=[
    "ð¤ "+resumo.userName,
    "ð¤ "+status+" | RobÃ´s: "+ativos+"/"+resumo.robots.length+" | Abertas: "+resumo.openCount,
    "ð° R$ "+resumo.totalBrl.toFixed(2)+" | "+money(resumo.totalUsdt),
    "ð 24h: "+sinal(resumo.combined24h)+money(resumo.combined24h)+" | 7d: "+sinal(resumo.realized7d)+money(resumo.realized7d),
  ];

  if(resumo.open.length){
    const compact=resumo.open.slice(0,4).map(o=>
      o.symbol+" "+sinal(o.pnlUsdt)+money(o.pnlUsdt)
    ).join(" | ");
    linhas.push("ðª "+compact);
    if(resumo.open.length>4) linhas.push("ðª +"+(resumo.open.length-4)+" operaÃ§Ãµes abertas");
  }else{
    linhas.push("ðª Nenhuma operaÃ§Ã£o aberta");
  }

  linhas.push(
    "ð³ Plano: "+resumo.plan,
    "ðµ Livre: "+money(resumo.totalFreeUsdt)+" | Investido: "+money(resumo.totalInvested),
    "ð Realizado 24h: "+sinal(resumo.realized24h)+money(resumo.realized24h)+" | P/L aberto: "+sinal(resumo.unrealized)+money(resumo.unrealized)
  );

  if(resumo.robots.length){
    linhas.push("ð¤ CONFIGURAÃÃO DOS ROBÃS:");
    for(const r of resumo.robots.slice(0,6)){
      linhas.push(
        (r.running?"ð¢ ":"âª ")+"RobÃ´ "+r.robotId+" â¢ "+r.strategy+
        " â¢ "+r.interval+" â¢ mÃ¡x "+r.maxOperations+
        " â¢ TP "+r.takeProfit.toFixed(2)+"%"+
        (r.stopLossActive?" â¢ SL "+r.stopLoss.toFixed(2)+"%":" â¢ sem SL")
      );
    }
  }

  if(resumo.open.length){
    linhas.push("ðª OPERAÃÃES ABERTAS:");
    for(const o of resumo.open.slice(0,8)){
      const dur=o.durationMinutes<60
        ? o.durationMinutes+"min"
        : Math.floor(o.durationMinutes/60)+"h "+(o.durationMinutes%60)+"min";
      const tp=o.tpPrice>0?" | TP "+o.tpPrice.toFixed(6):"";
      const sl=o.stopPrice>0?" | SL "+o.stopPrice.toFixed(6):"";
      linhas.push(
        "â¢ "+o.symbol+" ["+o.account+"] "+
        sinal(o.pnlUsdt)+money(o.pnlUsdt)+" ("+pct(o.pnlPercent)+")"+
        " | entrada "+o.buyPrice.toFixed(6)+" | atual "+o.currentPrice.toFixed(6)+
        " | "+dur+tp+sl
      );
    }
    if(resumo.open.length>8) linhas.push("â¢ +"+(resumo.open.length-8)+" operaÃ§Ãµes abertas...");
  }

  linhas.push(
    "ð Fechadas 24h: "+resumo.closed24h+
    " | ð acerto "+resumo.winRate.toFixed(1)+"%"+
    " | ganhos "+resumo.wins24h+
    " | perdas "+resumo.losses24h,
    "ð Compras 24h: "+resumo.buys24h+" | Vendas 24h: "+resumo.sells24h
  );

  if(resumo.bestTrade){
    linhas.push("ð Melhor: "+resumo.bestTrade.symbol+" "+sinal(resumo.bestTrade.resultUsdt)+money(resumo.bestTrade.resultUsdt));
  }
  if(resumo.worstTrade){
    linhas.push("â ï¸ Pior: "+resumo.worstTrade.symbol+" "+sinal(resumo.worstTrade.resultUsdt)+money(resumo.worstTrade.resultUsdt));
  }
  if(resumo.closed24h){
    linhas.push("ð MÃ©dia: ganho "+money(resumo.avgWin)+" | perda -"+money(resumo.avgLoss));
  }

  const btc=resumo.market?.btc24h;
  const eth=resumo.market?.eth24h;
  linhas.push(
    "ð Mercado: BTC "+(Number.isFinite(btc)?pct(btc):"n/d")+
    " | ETH "+(Number.isFinite(eth)?pct(eth):"n/d")
  );

  if(resumo.accounts.length){
    linhas.push("ð¦ CONTAS:");
    for(const a of resumo.accounts.slice(0,6)){
      linhas.push(
        "â¢ "+a.name+
        " | "+money(a.totalUsdt)+
        " | livre "+money(a.freeUsdt)+
        " | aberto "+sinal(a.unrealized)+money(a.unrealized)
      );
    }
  }

  linhas.push("â° Resumo "+(teste?"de teste ":"")+"CriptoPro");
  return linhas.join("\n");
}


async function resumeRunning(){ await ensureSchema(); const r=await db.query(`SELECT user_id,account_id,robot_id FROM robot_configs WHERE running=true`); for(const x of r.rows){ console.log(`[ROBO] RETOMADO | usuÃ¡rio=${x.user_id} | conta=${x.account_id}`); loop(x.user_id,String(x.account_id),Number(x.robot_id||1)); } }

async function getStatus(userId,accountId,robotId=1){
  await ensureSchema();
  const c=await getConfig(userId,accountId,robotId);

  const r=await db.query(
    `SELECT id,symbol,buy_price,quantity,tp_price,stop_price,status,opened_at,closed_at,close_reason,close_price,result_percent,result_usdt
     FROM robot_operations
     WHERE user_id=$1 AND account_id=$2 AND robot_id=$3
     ORDER BY id DESC LIMIT 20`,
    [userId,accountId,robotId]
  );

  const totals=await db.query(
    `SELECT
       COUNT(*)::int AS total_operations,
       COUNT(*) FILTER (WHERE UPPER(status)='OPEN')::int AS open_operations,
       COUNT(*) FILTER (WHERE UPPER(status)<>'OPEN' AND result_usdt IS NOT NULL)::int AS closed_operations,
       COALESCE(SUM(CASE WHEN UPPER(status)<>'OPEN' THEN result_usdt ELSE 0 END),0)::numeric AS realized_pnl_usdt
     FROM robot_operations
     WHERE user_id=$1 AND account_id=$2 AND robot_id=$3`,
    [userId,accountId,robotId]
  );

  const logs=await db.query(
    `SELECT id,level,message,created_at
     FROM robot_logs
     WHERE user_id=$1 AND account_id=$2 AND robot_id=$3
     ORDER BY id DESC LIMIT 80`,
    [userId,accountId,robotId]
  );

  const engineRunning=runners.has(`${userId}:${accountId}:${robotId}`);

  let account=null;
  let client=null;
  try{
    account=await getAccount(userId,accountId);
    if(account?.active) client=clientFor(account);
  }catch(e){
    console.warn('[ROBO] NÃ£o foi possÃ­vel preparar cotaÃ§Ã£o em tempo real:',errText(e));
  }

  const operations=await Promise.all(r.rows.map(async op=>{
    const item={...op};
    if(String(op.status||'').toUpperCase()!=='OPEN' || !client){
      item.current_price=null;
      item.unrealized_pnl_usdt=0;
      item.unrealized_pnl_percent=0;
      return item;
    }

    try{
      const prices=await client.prices({symbol:String(op.symbol||'').toUpperCase()});
      const current=num(prices?.[String(op.symbol||'').toUpperCase()]);
      const buy=num(op.buy_price);
      const qty=num(op.quantity);
      const pnl=(current-buy)*qty;
      item.current_price=current;
      item.unrealized_pnl_usdt=pnl;
      item.unrealized_pnl_percent=buy>0?((current-buy)/buy)*100:0;
      item.current_value_usdt=current*qty;
    }catch(e){
      item.current_price=null;
      item.unrealized_pnl_usdt=0;
      item.unrealized_pnl_percent=0;
      console.warn(`[ROBO] CotaÃ§Ã£o ${op.symbol}:`,errText(e));
    }
    return item;
  }));

  const realizedPnl=num(totals.rows[0]?.realized_pnl_usdt);
  const unrealizedPnl=operations
    .filter(o=>String(o.status||'').toUpperCase()==='OPEN')
    .reduce((sum,o)=>sum+num(o.unrealized_pnl_usdt),0);

  return {
    success:true,
    config:c,
    running:!!c?.running,
    engineRunning,
    operations,
    robotLogs:logs.rows.reverse(),
    performance:{
      totalOperations:Number(totals.rows[0]?.total_operations||0),
      openOperations:Number(totals.rows[0]?.open_operations||0),
      closedOperations:Number(totals.rows[0]?.closed_operations||0),
      realizedPnlUsdt:realizedPnl,
      unrealizedPnlUsdt:unrealizedPnl,
      totalPnlUsdt:realizedPnl+unrealizedPnl,
      updatedAt:new Date().toISOString()
    }
  };
}

async function listRobots(userId,accountId){
  await ensureSchema();
  const planRules=await getUserPlanRules(userId);
  const max=Number(planRules?.maxRobots||1);
  const rows=[];
  for(let robotId=1;robotId<=max;robotId++){
    const status=await getStatus(userId,accountId,robotId);
    rows.push({
      robotId,
      config:status.config,
      running:status.running,
      engineRunning:status.engineRunning,
      operations:status.operations,
      robotLogs:status.robotLogs,
      performance:status.performance
    });
  }
  return {success:true,plan:planRules?.name||null,maxRobots:max,robots:rows};
}


module.exports={ensureSchema,getConfig,saveConfig,start,stop,getStatus,resumeRunning,listRobots,getNotificationSummary,formatNotificationSummary};
