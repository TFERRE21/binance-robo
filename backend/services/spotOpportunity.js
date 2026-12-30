'use strict';
const crypto=require('node:crypto');
const {decimal,text,validateBuy,linkedRef}=require('./spotMarketOrders');
const {safe}=require('./spotMarketData');
const SCALE=10n**18n, ACTIVE=['ARMED','SWITCHING','SENDING','UNKNOWN'];
// No arbitrary coin count limit: only distinct, valid Spot USDT pairs exist.
function parseTargets(values,excluded=[]){
  if(!Array.isArray(values)||!values.length)throw safe('Selecione pelo menos um preço-alvo.');
  const seen=new Set(excluded);
  return values.map(t=>{
    const symbol=t?.symbol,price=decimal(t?.price,'Preço-alvo');
    if(typeof symbol!=='string'||!/^[A-Z0-9]{2,25}USDT$/.test(symbol)||seen.has(symbol)||price<=0n)throw safe('Alvos inválidos ou repetidos. Use pares USDT diferentes e preços positivos.');
    seen.add(symbol);return {symbol,price:text(price)};
  });
}
function parseFunding(input){
  const budget=decimal(input?.budget,'Capital USDT');
  if(budget<=0n)throw safe('Informe capital positivo.');
  const linked=input.linkedOrder?{...linkedRef(input.linkedOrder),price:text(decimal(input.linkedOrder.price,'Preço da ordem vinculada')),quantity:text(decimal(input.linkedOrder.quantity,'Quantidade da ordem vinculada')),clientId:input.linkedOrder.clientId}:null;
  if(linked&&(!linked.clientId||typeof linked.clientId!=='string'||linked.clientId.length>64||decimal(linked.price)<=0n||decimal(linked.quantity)<=0n))throw safe('Dados da ordem vinculada incompletos. Atualize a lista.');
  if(linked&&input.cancelConfirmation!=='AUTORIZAR CANCELAMENTO DA ORDEM VINCULADA')throw safe('Confirme o cancelamento da ordem vinculada se outro alvo vencer.');
  const autoLink=input.autoLink===true;
  if(autoLink&&input.autoCancelConfirmation!=='AUTORIZAR VINCULO AUTOMATICO DE UMA COMPRA')throw safe('Confirme a autorização de vínculo e cancelamento automático de uma única compra elegível.');
  return {budget:text(budget),linked,autoLink};
}
function parseDraft(input){
  if(input?.confirmation!=='ATIVAR COMPRA AUTOMATICA')throw safe('Confirme a compra automática real.');
  const funding=parseFunding(input),hours=Number(input.hours);
  if(!Number.isFinite(hours)||![1,6,24,72].includes(hours))throw safe('Informe validade de 1, 6, 24 ou 72 horas.');
  const targets=parseTargets(input.targets,funding.linked?[funding.linked.symbol]:[]);
  return {...funding,hours,targets};
}
function reached(last,price){try{return decimal(last)>0n&&decimal(last)<=decimal(price);}catch(_){return false;}}
function candidate(targets,quotes){return targets.find(t=>reached(quotes.get(t.symbol),t.price));}
function preview(m,target,budget,free,last){
  if(m.quote!=='USDT'||m.id!==target.symbol||!m.limit)throw safe('Par Spot USDT sem negociação limite.');
  const cap=decimal(budget),price=decimal(target.price),step=decimal(m.step);
  if(cap<=0n||price<=0n||step<=0n)throw safe('Capital, preço ou incremento inválido.');
  if(decimal(free)<cap)throw safe('Saldo livre insuficiente para o capital do grupo.');
  let qty=cap*SCALE/price;qty-=qty%step;
  const v=validateBuy(m,{type:'LIMIT',price:target.price,quantity:text(qty)},free,last);
  if(decimal(v.budget)>cap)throw safe('Ordem excede o capital do grupo.');
  return {...v,timeInForce:'IOC'};
}
function unchangedLinked(saved,current){
  return !!current&&saved.symbol===current.symbol&&saved.orderId===current.orderId&&saved.price===current.price&&saved.quantity===current.quantity&&(current.status!=='NEW'||saved.clientId===current.clientId);
}
function unfilledLinked(o){return o?.status==='NEW'&&o.filled==='0'&&o.spent==='0';}
function cancelledLinked(saved,o){return unchangedLinked(saved,o)&&o.status==='CANCELED'&&o.filled==='0'&&o.spent==='0';}
function linkedExecution(o){try{return decimal(o.filled)>0n?(o.status==='FILLED'?'FILLED':'PARTIAL'):null;}catch(_){return null;}}
function availableWithLinked(free,linked){return text(decimal(free)+decimal(linked.reserved));}
function finalState(v){
  if(v?.state==='FILLED')return 'FILLED';
  if(v?.state==='REJECTED')return 'FAILED';
  if(v?.state==='CANCELLED'){try{return decimal(v.filled)>0n?'PARTIAL':'NO_FILL';}catch(_){return 'UNKNOWN';}}
  return 'UNKNOWN';
}
// After the durable claim, this path can submit at most once. Reconciliation
// is read-only even when ACK, process, network or database confirmation is lost.
async function submitOnce(trader,v,id){
  let response;
  try{response=await trader.placeOpportunity(v,id);}catch(e){
    if(e.safe&&!e.unknown)return {state:'REJECTED'};
    response={state:'UNKNOWN'};
  }
  try{return await trader.lookup(v.symbol,id);}catch(_){return {...response,state:'UNKNOWN'};}
}
function publicGroup(r){return {id:r.id,accountId:String(r.account_id),budget:r.budget,targets:r.targets,cancelledTargets:r.cancelled_targets||[],linkedOrder:r.linked_order||null,autoLink:r.auto_link===true,state:r.state==='SENDING'?'UNKNOWN':r.state,winner:r.winner,clientId:r.client_id,filled:r.filled,spent:r.spent,reason:r.reason,createdAt:r.created_at,expiresAt:r.expires_at,updatedAt:r.updated_at};}
function createOpportunityEngine({db,marketData,account,verifyAccess,guard,locked,ensureOrders,updateOrder,notify,log=console}){
  let schema,busy=false,timer;
  function ensure(){
    if(!schema)schema=(async()=>{await ensureOrders();await db.query(`
      CREATE TABLE IF NOT EXISTS market_spot_opportunities (
        id TEXT PRIMARY KEY,user_id BIGINT NOT NULL,account_id BIGINT NOT NULL,account_fingerprint TEXT NOT NULL,
        budget TEXT NOT NULL,targets JSONB NOT NULL,state TEXT NOT NULL,winner JSONB,client_id TEXT,
        filled TEXT,spent TEXT,reason TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),expires_at TIMESTAMPTZ NOT NULL
      );
      ALTER TABLE market_spot_opportunities ADD COLUMN IF NOT EXISTS linked_order JSONB;
      ALTER TABLE market_spot_opportunities ADD COLUMN IF NOT EXISTS auto_link BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE market_spot_opportunities ADD COLUMN IF NOT EXISTS funding_checked_at TIMESTAMPTZ;
      ALTER TABLE market_spot_opportunities ADD COLUMN IF NOT EXISTS cancelled_targets JSONB NOT NULL DEFAULT '[]'::jsonb;
      CREATE UNIQUE INDEX IF NOT EXISTS market_spot_opportunities_active_v2 ON market_spot_opportunities(user_id,account_id) WHERE state IN ('ARMED','SWITCHING','SENDING','UNKNOWN');
      CREATE INDEX IF NOT EXISTS market_spot_opportunities_scan ON market_spot_opportunities(state,checked_at);
      CREATE INDEX IF NOT EXISTS market_spot_opportunities_owner ON market_spot_opportunities(user_id,account_id,created_at DESC);
    `);})().catch(e=>{schema=null;throw e;});
    return schema;
  }
  const pending=async(q,u,a)=>(await q.query("SELECT 1 FROM market_spot_buys WHERE user_id=$1 AND exchange='binance' AND account_id=$2 AND state IN ('SENDING','UNKNOWN') LIMIT 1",[u,a])).rowCount;
  async function list(u,a){await ensure();return (await db.query("SELECT * FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 ORDER BY (state IN ('ARMED','SWITCHING','SENDING','UNKNOWN')) DESC,created_at DESC LIMIT 30",[u,a])).rows.map(publicGroup);}
  async function eligible(u,a){
    const acc=await account(u,'binance',a);
    const [orders,funding]=await Promise.allSettled([acc.trader.eligibleLinkedBuys(),acc.trader.quoteFunding()]);
    if(orders.status==='rejected'&&funding.status==='rejected')throw safe('Não foi possível consultar o saldo e as compras abertas.',503);
    return {orders:orders.status==='fulfilled'?orders.value.filter(unfilledLinked):[],funding:funding.status==='fulfilled'?funding.value:null,ordersAvailable:orders.status==='fulfilled'};

  }
  async function resolveAutoSource(acc,targets){
    const orders=await acc.trader.openLinkedBuys();
    if(!Array.isArray(orders))throw safe('Compras abertas indisponíveis para vínculo automático.',503);
    if(orders.some(o=>!unfilledLinked(o)))throw safe('Há compra já parcialmente executada. Revise as ordens antes de usar o vínculo automático.',409);
    if(orders.length>1)throw safe('Há mais de uma compra elegível. Selecione explicitamente qual ordem vincular.',409);
    if(!orders.length)return null;
    const o=orders[0];
    if(targets.some(t=>t.symbol===o.symbol))throw safe('A compra aberta é do mesmo par de um alvo. Escolha outra moeda ou revise o grupo.',409);
    const fresh=await acc.trader.lookupLinkedBuy(o);
    if(!unfilledLinked(fresh)||!unchangedLinked(o,fresh))throw safe('A compra aberta mudou ou executou. Nenhuma substituição autorizada.',409);
    const market=await marketData.market('binance',fresh.symbol);
    if(!market||market.quote!=='USDT'||!market.limit)throw safe('Compra aberta não elegível para vínculo.',409);
    return fresh;
  }
  async function validateFunding(acc,byId,targets,d,prior=null){
    const m=byId.get(targets[0]?.symbol);if(!m||m.quote!=='USDT'||!m.limit)throw safe('Par Spot USDT indisponível.');
    const b=await acc.trader.balances(m);
    let linked=null;
    if(prior){
      const source=await acc.trader.lookupLinkedBuy(prior);
      if(!unchangedLinked(prior,source)||linkedExecution(source))throw safe('A ordem vinculada mudou ou executou. Atualize o grupo.',409);
      if(unfilledLinked(source)){
        if(!d.linked||!unchangedLinked(prior,d.linked)||d.linked.clientId!==prior.clientId)throw safe('A compra vinculada ainda está aberta. Mantenha a mesma ordem ou cancele-a separadamente na corretora antes de mudar o vínculo.',409);
        linked=source;
      }else if(!cancelledLinked(prior,source))throw safe('A ordem vinculada ainda não foi conciliada. Atualize o grupo.',409);
    }
    if(!linked&&d.linked){
      const market=byId.get(d.linked.symbol);if(!market||market.quote!=='USDT'||!market.limit)throw safe('Par da ordem vinculada indisponível.');
      linked=await acc.trader.lookupLinkedBuy(d.linked);
      if(!unfilledLinked(linked)||!unchangedLinked(d.linked,linked))throw safe('A ordem vinculada mudou ou executou. Atualize a lista.',409);
    }else if(!linked&&d.autoLink)linked=await resolveAutoSource(acc,targets);
    if(linked&&targets.some(t=>t.symbol===linked.symbol))throw safe('A compra vinculada não pode ser também um alvo alternativo.');
    const available=linked?availableWithLinked(b.quote,linked):b.quote;
    for(const t of targets){const pair=byId.get(t.symbol);if(!pair?.ticker?.last)throw safe('Cotação indisponível para '+t.symbol+'.');preview(pair,t,d.budget,available,pair.ticker.last);}
    return linked;
  }
  async function arm(u,a,input){
    const d=parseDraft(input);await ensure();await verifyAccess(u,'binance');
    return locked(u,'binance',a,async q=>{
      await guard(q,u,'binance',a);
      if(await pending(q,u,a))throw safe('Existe uma compra sem confirmação. Consulte o histórico.',409);
      await q.query("UPDATE market_spot_opportunities SET state='EXPIRED',updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND state='ARMED' AND expires_at<=NOW()",[u,a]);
      if((await q.query("SELECT 1 FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 AND state IN ('ARMED','SWITCHING','SENDING','UNKNOWN')",[u,a])).rowCount)throw safe('Já existe um grupo ativo ou aguardando conciliação nesta conta.',409);
      const acc=await account(u,'binance',a),markets=await marketData.catalog('binance'),byId=new Map(markets.map(m=>[m.id,m]));
      const linked=await validateFunding(acc,byId,d.targets,d);
      await verifyAccess(u,'binance');
      const r=(await q.query("INSERT INTO market_spot_opportunities(id,user_id,account_id,account_fingerprint,budget,targets,state,expires_at,linked_order,auto_link,funding_checked_at) VALUES($1,$2,$3,$4,$5,$6,'ARMED',NOW()+$7::integer*INTERVAL '1 hour',$8,$9,NOW()) RETURNING *",[crypto.randomUUID(),u,a,acc.fingerprint,d.budget,JSON.stringify(d.targets),d.hours,linked?JSON.stringify(linked):null,d.autoLink])).rows[0];
      return publicGroup(r);
    });
  }
  async function updateFunding(u,a,id,input){
    if(input?.confirmation!=='ALTERAR CAPITAL DO GRUPO ATIVO')throw safe('Confirme a alteração do capital real.');
    const d=parseFunding(input);
    await ensure();await verifyAccess(u,'binance');
    return locked(u,'binance',a,async q=>{
      await guard(q,u,'binance',a);if(await pending(q,u,a))throw safe('Existe uma compra sem confirmação. Consulte o histórico.',409);
      const r=(await q.query("SELECT * FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' AND expires_at>NOW()",[u,a,id])).rows[0];
      if(!r)throw safe('O grupo não está mais aguardando. Atualize o painel.',409);
      const expected=input.expectedFunding;
      if(!expected||expected.budget!==r.budget||expected.autoLink!==(r.auto_link===true)||expected.linkedOrderId!==(r.linked_order?.orderId||null)||expected.linkedSymbol!==(r.linked_order?.symbol||null))throw safe('O capital ou vínculo mudou. Atualize o painel e confirme novamente.',409);
      const acc=await account(u,'binance',a);if(acc.fingerprint!==r.account_fingerprint)throw safe('A API vinculada foi alterada.',409);
      const byId=new Map((await marketData.catalog('binance')).map(m=>[m.id,m]));
      const linked=await validateFunding(acc,byId,r.targets,d,r.linked_order);
      await verifyAccess(u,'binance');
      const updated=(await q.query("UPDATE market_spot_opportunities SET budget=$4,linked_order=$5,auto_link=$6,funding_checked_at=NOW(),updated_at=NOW(),reason=NULL WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' AND expires_at>NOW() RETURNING *",[u,a,id,d.budget,linked?JSON.stringify(linked):null,d.autoLink])).rows[0];
      if(!updated)throw safe('O grupo expirou ou começou a executar. Capital não alterado.',409);
      return publicGroup(updated);
    });
  }
  // Extend the exact already-authorized group, never create a second group,
  // change its capital/expiry/source, or mutate after the worker claims it.
  async function addTargets(u,a,id,input){
    if(input?.confirmation!=='ADICIONAR ALVOS AO GRUPO ATIVO')throw safe('Confirme os novos alvos de compra real.');
    const targets=parseTargets(input.targets);
    await ensure();await verifyAccess(u,'binance');
    return locked(u,'binance',a,async q=>{
      await guard(q,u,'binance',a);
      if(await pending(q,u,a))throw safe('Existe uma compra sem confirmação. Consulte o histórico.',409);
      const r=(await q.query("SELECT * FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' AND expires_at>NOW()",[u,a,id])).rows[0];
      if(!r)throw safe('Este grupo não está mais aguardando alvos. Atualize o painel.',409);
      const existing=new Set([...r.targets.map(t=>t.symbol),...(r.linked_order?[r.linked_order.symbol]:[])]);
      if(targets.some(t=>existing.has(t.symbol)))throw safe('Um dos pares já pertence ao grupo. Atualize a lista.',409);
      const acc=await account(u,'binance',a);
      if(acc.fingerprint!==r.account_fingerprint)throw safe('A API vinculada foi alterada. Cancele o grupo e crie outro.',409);
      const byId=new Map((await marketData.catalog('binance')).map(m=>[m.id,m]));
      const m=byId.get(targets[0].symbol);
      if(!m||m.quote!=='USDT'||!m.limit)throw safe('Par Spot USDT indisponível.');
      const b=await acc.trader.balances(m);
      let available=b.quote;
      if(r.linked_order){
        const linked=await acc.trader.lookupLinkedBuy(r.linked_order);
        if(!unfilledLinked(linked)||!unchangedLinked(r.linked_order,linked))throw safe('A ordem vinculada mudou ou executou. Atualize o grupo.',409);
        available=availableWithLinked(b.quote,linked);
      }
      for(const t of targets){
        const pair=byId.get(t.symbol);
        if(!pair?.ticker?.last)throw safe('Cotação indisponível para '+t.symbol+'.');
        preview(pair,t,r.budget,available,pair.ticker.last);
      }
      await verifyAccess(u,'binance');
      const updated=(await q.query("UPDATE market_spot_opportunities SET targets=$4,updated_at=NOW(),reason=NULL WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' AND expires_at>NOW() RETURNING *",[u,a,id,JSON.stringify([...r.targets,...targets])])).rows[0];
      if(!updated)throw safe('O grupo expirou ou começou a executar. Nenhum alvo adicionado.',409);
      return publicGroup(updated);
    });
  }
  // Cancel only the selected internal target; never send a cancellation
  // to Binance. The last remaining alternate closes the group, leaving the
  // real linked purchase untouched.
  async function cancelTarget(u,a,id,symbol){
    if(typeof symbol!=='string'||!/^[A-Z0-9]{2,25}USDT$/.test(symbol))throw safe('Par USDT inválido.');
    await ensure();
    return locked(u,'binance',a,async q=>{
      const r=(await q.query("SELECT * FROM market_spot_opportunities WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' AND expires_at>NOW()",[u,a,id])).rows[0];
      if(!r)throw safe('O grupo não está mais aguardando. Uma compra enviada não pode ser desfeita por aqui.',409);
      const selected=r.targets.find(t=>t.symbol===symbol);
      if(!selected)throw safe('Este alvo não está mais ativo no grupo. Atualize o painel.',409);
      const rest=r.targets.filter(t=>t.symbol!==symbol);
      const cancelled=[...(r.cancelled_targets||[]),{...selected,cancelledAt:new Date().toISOString()}];
      const updated=(await q.query("UPDATE market_spot_opportunities SET targets=$4,cancelled_targets=$5,state=$6,updated_at=NOW(),reason=$7 WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' AND expires_at>NOW() RETURNING *",[u,a,id,JSON.stringify(rest),JSON.stringify(cancelled),rest.length?'ARMED':'CANCELLED',rest.length?r.reason:'Último alvo cancelado. A ordem de compra vinculada, se houver, foi mantida.'])).rows[0];
      if(!updated)throw safe('O grupo expirou ou começou a executar. Consulte o painel.',409);
      return publicGroup(updated);
    });
  }
  async function cancel(u,a,id){await ensure();return locked(u,'binance',a,async q=>{
    const r=(await q.query("UPDATE market_spot_opportunities SET state='CANCELLED',updated_at=NOW() WHERE user_id=$1 AND account_id=$2 AND id=$3 AND state='ARMED' RETURNING *",[u,a,id])).rows[0];
    if(!r)throw safe('Grupo não está aguardando. Uma compra já enviada não pode ser desfeita por aqui.',409);return publicGroup(r);
  });}
  async function transaction(q,fn){await q.query('BEGIN');try{const r=await fn();await q.query('COMMIT');return r;}catch(e){await q.query('ROLLBACK').catch(()=>{});throw e;}}
  async function finish(q,r,v){
    const state=finalState(v);
    return transaction(q,async()=>{
      await updateOrder(q,r.user_id,r.client_id,v);
      return (await q.query("UPDATE market_spot_opportunities SET state=$2,filled=COALESCE($3,filled),spent=COALESCE($4,spent),reason=$5,updated_at=NOW(),checked_at=NOW() WHERE id=$1 AND state IN ('SENDING','UNKNOWN') RETURNING *",[r.id,state,v.filled??null,v.spent??null,state==='UNKNOWN'?'Aguardando confirmação da corretora; sem reenvio.':state==='NO_FILL'?'Preço limite não executado; grupo encerrado.':state==='FAILED'?'Corretora recusou a compra.':null])).rows[0];
    });
  }
  async function syncLinkedHistory(q,r,o){
    if(!o||!unchangedLinked(r.linked_order,o))return;
    const state=({NEW:'OPEN',PARTIALLY_FILLED:'PARTIAL',FILLED:'FILLED',CANCELED:'CANCELLED',EXPIRED:'CANCELLED',EXPIRED_IN_MATCH:'CANCELLED',REJECTED:'REJECTED'})[o.status];
    if(!state)return;
    // Only update history rows already belonging to this exact account/order.
    await q.query("UPDATE market_spot_buys SET state=$6,order_id=$4,filled=$7,spent=$8,updated_at=NOW() WHERE user_id=$1 AND exchange='binance' AND account_id=$2 AND symbol=$3 AND (order_id=$4 OR client_id=$5)",[r.user_id,r.account_id,o.symbol,o.orderId,r.linked_order.clientId,state,o.filled,o.spent]);
  }
  async function endLinked(q,r,o,state,reason,sourceWins=false){
    return transaction(q,async()=>{
      if(o)await syncLinkedHistory(q,r,o);
      const winner=sourceWins?{symbol:r.linked_order.symbol,price:r.linked_order.price,source:true}:r.winner;
      return (await q.query("UPDATE market_spot_opportunities SET state=$2,winner=$3,filled=$4,spent=$5,reason=$6,updated_at=NOW(),checked_at=NOW() WHERE id=$1 AND state IN ('ARMED','SWITCHING') RETURNING *",[r.id,state,winner?JSON.stringify(winner):null,sourceWins?o.filled:null,sourceWins?o.spent:null,reason])).rows[0];
    });
  }
  async function reconcileLinked(q,r,acc){
    let o;try{o=await acc.trader.lookupLinkedBuy(r.linked_order);}catch(_){return null;}
    if(!unchangedLinked(r.linked_order,o))return endLinked(q,r,null,'FAILED','Ordem vinculada alterada. Nenhuma nova compra enviada.');
    const execution=linkedExecution(o);
    if(execution)return endLinked(q,r,o,execution,'A ordem vinculada executou primeiro. Demais alvos encerrados.',true);
    if(r.state==='SWITCHING'){
      // Recovery never repeats a cancellation or sends a delayed replacement.
      return endLinked(q,r,o,cancelledLinked(r.linked_order,o)?'NO_FILL':'FAILED',cancelledLinked(r.linked_order,o)?'Cancelamento confirmado após interrupção. Nenhuma nova compra enviada.':'Substituição interrompida; consulte a situação da ordem vinculada. Nenhuma nova compra enviada.');
    }
    if(!unfilledLinked(o))return endLinked(q,r,o,'CANCELLED','A ordem vinculada deixou de estar aberta. Nenhuma nova compra enviada.');
    return null;
  }
  async function announce(r,stage){
    if(!r||!notify)return;
    const title=stage==='trigger'?'Alvo de compra atingido':'Compra por oportunidade · '+({FILLED:'executada',PARTIAL:'parcial',NO_FILL:'não executada',FAILED:'recusada',UNKNOWN:'aguardando confirmação'}[r.state]||r.state);
    const marked=r.winner||r.linked_order;const body=(marked?marked.symbol+' · limite '+marked.price+' USDT. ':'')+(stage==='trigger'?'Demais alvos desativados; tentativa única.':r.spent?'Valor executado: '+r.spent+' USDT.':r.reason||'Consulte o histórico.');
    try{await notify(r.user_id,'opportunity',title,body,{url:'/mercado.html#smOpportunityPanel',eventKey:'opportunity:'+r.id+':'+stage,tag:'opportunity-'+r.id,priceAlert:true});}catch(e){log.warn('[opportunity] notificação indisponível');}
  }
  async function runGroup(row,quotes){
    const u=String(row.user_id),a=String(row.account_id);
    const result=await locked(u,'binance',a,async q=>{
      let r=(await q.query('SELECT * FROM market_spot_opportunities WHERE id=$1',[row.id])).rows[0];
      if(!r||!ACTIVE.includes(r.state))return;
      if(r.state==='SWITCHING'){
        const acc=await account(u,'binance',a);if(acc.fingerprint!==r.account_fingerprint)return;
        const finished=await reconcileLinked(q,r,acc);return finished?{result:finished}:null;
      }
      if(r.state!=='ARMED'){
        if(!r.client_id||!r.winner)return;
        const acc=await account(u,'binance',a);if(acc.fingerprint!==r.account_fingerprint)return;
        let v;try{v=await acc.trader.lookup(r.winner.symbol,r.client_id);}catch(_){return;}
        const updated=await finish(q,r,v);return updated&&updated.state!==r.state?{result:updated}:null;
      }
      if(Date.parse(r.expires_at)<=Date.now()){await q.query("UPDATE market_spot_opportunities SET state='EXPIRED',updated_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id]);return;}
      const t=candidate(r.targets,quotes);
      const autoDue=r.auto_link&&!r.linked_order&&(!!t||!r.funding_checked_at||Date.now()-Date.parse(r.funding_checked_at)>=30000);
      if(!t&&!r.linked_order&&!autoDue)return;
      let acc,v,current,m;
      try{
        acc=await account(u,'binance',a);
        if(acc.fingerprint!==r.account_fingerprint){await q.query("UPDATE market_spot_opportunities SET state='CANCELLED',reason='API alterada; crie outro grupo.',updated_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id]);return;}
        if(autoDue){
          await verifyAccess(u,'binance');await guard(q,u,'binance',a);if(await pending(q,u,a))return;
          await q.query("UPDATE market_spot_opportunities SET funding_checked_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id]);
          // At a trigger, always query the exact open buys. During idle scans,
          // skip the expensive all-symbol order request when USDT isn't locked.
          const funding=t?null:await acc.trader.quoteFunding();
          const found=(t||decimal(funding.locked)>0n)?await resolveAutoSource(acc,r.targets):null;
          if(found){
            r=(await q.query("UPDATE market_spot_opportunities SET linked_order=$2,updated_at=NOW(),reason=NULL WHERE id=$1 AND state='ARMED' AND expires_at>NOW() AND linked_order IS NULL RETURNING *",[r.id,JSON.stringify(found)])).rows[0];
            if(!r)return;
          }
        }
        if(r.linked_order){
          current=await acc.trader.lookupLinkedBuy(r.linked_order);
          if(!unchangedLinked(r.linked_order,current))return {result:await endLinked(q,r,null,'FAILED','Ordem vinculada alterada. Nenhuma nova compra enviada.')};
          const execution=linkedExecution(current);
          if(execution)return {result:await endLinked(q,r,current,execution,'A ordem vinculada executou primeiro. Demais alvos encerrados.',true)};
          if(cancelledLinked(r.linked_order,current)){
            await syncLinkedHistory(q,r,current);
            r=(await q.query("UPDATE market_spot_opportunities SET linked_order=NULL,funding_checked_at=NULL,updated_at=NOW(),reason='Compra vinculada cancelada sem execução. Alvos mantidos; saldo será conferido novamente.' WHERE id=$1 AND state='ARMED' AND expires_at>NOW() RETURNING *",[r.id])).rows[0];
            // Re-evaluate next cycle rather than trade in the same cycle as an
            // external cancellation or adopt a different order without a fresh check.
            return;
          }
          if(!unfilledLinked(current))return {result:await endLinked(q,r,current,'CANCELLED','A ordem vinculada não está mais aberta ou conciliada. Nenhuma nova compra enviada.')};
        }
        if(!t)return;
        await verifyAccess(u,'binance');await guard(q,u,'binance',a);if(await pending(q,u,a))return;
        m=await marketData.market('binance',t.symbol);
        const b=await acc.trader.balances(m),fresh=await marketData.ticker('binance',t.symbol,{fresh:true});
        if(!reached(fresh.last,t.price))return;
        v=preview(m,t,r.budget,current?availableWithLinked(b.quote,current):b.quote,fresh.last);
        await verifyAccess(u,'binance');
      }catch(e){if(e.safe)await q.query("UPDATE market_spot_opportunities SET reason=$2,updated_at=NOW() WHERE id=$1 AND state='ARMED'",[r.id,e.message]);return;}
      if(r.linked_order){
        // Commit a distinct one-time cancellation claim before the external DELETE.
        // A process restart at this stage can only reconcile; it cannot place a buy.
        r=(await q.query("UPDATE market_spot_opportunities SET state='SWITCHING',winner=$2,reason='Confirmando cancelamento da ordem vinculada.',updated_at=NOW() WHERE id=$1 AND state='ARMED' AND expires_at>NOW() RETURNING *",[r.id,JSON.stringify(t)])).rows[0];
        if(!r)return;
        let o;
        try{
          // Refresh the exact source once more and rely on exchange ONLY_NEW
          // to close the race between lookup and cancellation.
          o=await acc.trader.lookupLinkedBuy(r.linked_order);
          if(!unchangedLinked(r.linked_order,o)||!unfilledLinked(o)){
            const execution=unchangedLinked(r.linked_order,o)&&linkedExecution(o);
            return {result:await endLinked(q,r,unchangedLinked(r.linked_order,o)?o:null,execution||'FAILED',execution?'Ordem vinculada executou primeiro. Nenhuma nova compra.':'Ordem vinculada alterada ou encerrada. Nenhuma nova compra.',!!execution)};
          }
          await verifyAccess(u,'binance');await guard(q,u,'binance',a);
          if(Date.parse(r.expires_at)<=Date.now()||await pending(q,u,a))throw safe('Grupo expirado ou outra compra aguardando confirmação.');
          await acc.trader.cancelLinkedBuy(r.linked_order);
        }catch(_){
          // Ambiguous or refused cancellation: no new purchase, even if a later
          // read shows the original was canceled. Reconcile the original only.
          return {result:await reconcileLinked(q,r,acc)};
        }
        try{o=await acc.trader.lookupLinkedBuy(r.linked_order);}catch(_){return;}
        if(!cancelledLinked(r.linked_order,o)){
          const execution=unchangedLinked(r.linked_order,o)&&linkedExecution(o);
          return {result:await endLinked(q,r,unchangedLinked(r.linked_order,o)?o:null,execution||'FAILED',execution?'Ordem vinculada executou primeiro. Nenhuma nova compra.':'Cancelamento sem confirmação de execução zero. Nenhuma nova compra.',!!execution)};
        }
        await syncLinkedHistory(q,r,o);
        try{
          await verifyAccess(u,'binance');await guard(q,u,'binance',a);
          if(await pending(q,u,a))throw safe('Outra compra aguardando confirmação.');
          const b=await acc.trader.balances(m),fresh=await marketData.ticker('binance',t.symbol,{fresh:true});
          if(!reached(fresh.last,t.price)||Date.parse(r.expires_at)<=Date.now())throw safe('Preço-alvo deixou de estar disponível ou grupo expirou.');
          v=preview(m,t,r.budget,b.quote,fresh.last);
        }catch(e){return {result:await endLinked(q,r,o,'NO_FILL','Ordem vinculada cancelada. Nova compra não enviada: '+(e.safe?e.message:'não foi possível confirmar saldo e preço.'))};}
      }
      const clientId='cpb'+crypto.randomBytes(14).toString('hex'),expected=r.linked_order?'SWITCHING':'ARMED';
      r=await transaction(q,async()=>{
        const claimed=(await q.query("UPDATE market_spot_opportunities SET state='SENDING',winner=$2,client_id=$3,reason=NULL,updated_at=NOW() WHERE id=$1 AND state=$4 AND expires_at>NOW() RETURNING *",[r.id,JSON.stringify(t),clientId,expected])).rows[0];
        if(!claimed)return null;
        await q.query("INSERT INTO market_spot_buys(client_id,user_id,exchange,account_id,account_name,account_fingerprint,symbol,preview,state,expires_at) VALUES($1,$2,'binance',$3,$4,$5,$6,$7,'SENDING',NOW())",[clientId,u,a,acc.name,acc.fingerprint,t.symbol,JSON.stringify(v)]);
        return claimed;
      });
      if(!r)return;
      const outcome=await submitOnce(acc.trader,v,clientId);
      const updated=await finish(q,r,outcome);
      return {trigger:r,result:updated};
    });
    if(result?.trigger)await announce(result.trigger,'trigger');
    if(result?.result)await announce(result.result,result.result.state);
  }
  async function tick(){
    if(busy)return;busy=true;
    try{
      await ensure();
      await db.query("UPDATE market_spot_opportunities SET state='EXPIRED',updated_at=NOW() WHERE state='ARMED' AND expires_at<=NOW()");
      const rows=(await db.query("SELECT * FROM market_spot_opportunities WHERE state='ARMED' OR (state IN ('SWITCHING','SENDING','UNKNOWN') AND updated_at<NOW()-INTERVAL '45 seconds') ORDER BY checked_at LIMIT 40")).rows;
      if(!rows.length)return;
      let quotes=new Map();if(rows.some(r=>r.state==='ARMED'))try{quotes=new Map((await marketData.catalog('binance')).map(m=>[m.id,m.ticker?.last]));}catch(_){}
      for(const r of rows){await db.query('UPDATE market_spot_opportunities SET checked_at=NOW() WHERE id=$1',[r.id]);try{await runGroup(r,quotes);}catch(_){log.warn('[opportunity] grupo não processado; permanece seguro para consulta');}}
    }catch(_){log.warn('[opportunity] ciclo indisponível');}finally{busy=false;}
  }
  function start(){if(!timer){timer=setInterval(()=>void tick(),15000);timer.unref?.();}return timer;}
  return {arm,updateFunding,addTargets,cancelTarget,list,eligible,cancel,tick,start,runGroup};
}
module.exports={parseDraft,parseFunding,parseTargets,reached,candidate,preview,finalState,submitOnce,unchangedLinked,unfilledLinked,cancelledLinked,availableWithLinked,createOpportunityEngine};
