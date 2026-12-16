const express = require("express");
const authMiddleware = require("../middleware/auth");
const notifications = require("../services/notificationService");
const robotEngine = require("../services/robotEngine");
const receipts = require("../services/pushReceipt");
const inbox = require("../services/notificationInbox");

const router = express.Router();

router.get("/vapid-public-key", authMiddleware, async (req,res) => {
  try{await notifications.ensureSchema();}catch(_){return res.status(503).json({success:false,message:"Serviço de push indisponível."});}
  if (!notifications.pushConfigured()) return res.status(503).json({success:false,message:"Push ainda não configurado no servidor."});
  return res.json({success:true,publicKey:process.env.VAPID_PUBLIC_KEY});
});

router.post("/push/status",authMiddleware,async(req,res)=>{
  try{
    await notifications.ensureSchema();
    return res.json({success:true,...await notifications.pushStatus(req.user.id,req.body?.endpoint||null)});
  }catch(error){return res.status(500).json({success:false,message:"Não foi possível verificar o aparelho."});}
});

router.get("/preferences", authMiddleware, async (req,res) => {
  try {
    await notifications.ensureSchema();
    const preferences = await notifications.getPreferences(req.user.id);
    return res.json({success:true,preferences});
  } catch (error) {
    console.error("NOTIFICATIONS PREF GET:",error);
    return res.status(500).json({success:false,message:"Não foi possível carregar as notificações."});
  }
});

router.put("/preferences", authMiddleware, async (req,res) => {
  try {
    await notifications.ensureSchema();
    const preferences = await notifications.updatePreferences(req.user.id, req.body || {});
    return res.json({success:true,message:"Preferências de notificações salvas.",preferences});
  } catch (error) {
    console.error("NOTIFICATIONS PREF PUT:",error);
    return res.status(500).json({success:false,message:"Não foi possível salvar as notificações."});
  }
});

router.post("/push/subscribe", authMiddleware, async (req,res) => {
  try {
    await notifications.ensureSchema();
    await notifications.savePushSubscription(req.user.id, req.body?.subscription);
    return res.json({success:true,message:"Notificações do celular ativadas."});
  } catch (error) {
    console.error("PUSH SUBSCRIBE:",error);
    return res.status(400).json({success:false,message:error.message || "Não foi possível ativar as notificações."});
  }
});

router.post("/push/unsubscribe", authMiddleware, async (req,res) => {
  try {
    await notifications.ensureSchema();
    await notifications.removePushSubscription(req.user.id, req.body?.endpoint);
    return res.json({success:true});
  } catch (error) {
    console.error("PUSH UNSUBSCRIBE:",error);
    return res.status(500).json({success:false,message:"Não foi possível desativar as notificações."});
  }
});

// Recebimento assinado pelo nonce de cada mensagem; não requer sessão,
// pois o service worker também executa enquanto o painel está fechado.
router.post("/push/receipt",async(req,res)=>{
  if(!receipts.validAck(req.body))return res.sendStatus(400);
  try{await notifications.ensureSchema();await receipts.acknowledge(req.body);return res.status(204).end();}
  catch(_){return res.sendStatus(503);}
});

router.get("/push/receipt/:id",authMiddleware,async(req,res)=>{
  try{await notifications.ensureSchema();const result=await receipts.get(req.user.id,req.params.id);if(!result)return res.status(404).json({success:false});return res.json({success:true,receipt:result});}
  catch(_){return res.status(503).json({success:false,message:"Comprovante indisponível."});}
});

router.get("/inbox",authMiddleware,async(req,res)=>{
  try{await notifications.ensureSchema();return res.json({success:true,...await inbox.list(req.user.id)});}
  catch(_){return res.status(503).json({success:false,message:"Histórico indisponível. Tente novamente."});}
});
router.post("/inbox/read",authMiddleware,async(req,res)=>{
  try{await notifications.ensureSchema();await inbox.markRead(req.user.id);return res.json({success:true});}
  catch(_){return res.status(503).json({success:false,message:"Não foi possível marcar como lidas."});}
});

router.post("/test", authMiddleware, async (req,res) => {
  try {
    await notifications.ensureSchema();
    const endpoint=req.body?.endpoint;
    const inboxOnly=req.body?.inboxOnly===true;
    if(!inboxOnly&&(typeof endpoint!=="string"||!endpoint))return res.status(400).json({success:false,message:"Ative as notificações neste aparelho antes do teste."});
    const simple=req.body?.mode!=="summary";
    // O teste de transporte não depende de consulta à Binance.
    const body=simple?(inboxOnly?"Teste de registro na central do CriptoPro. Nenhum push foi solicitado.":"CriptoPro: teste de entrega no seu aparelho. Se você recebeu este aviso como notificação do sistema, o navegador está recebendo os alertas.") :robotEngine.formatNotificationSummary(await robotEngine.getNotificationSummary(req.user.id),{teste:true});
    const payload={
      title:simple?"CriptoPro · Teste de notificação":"CriptoPro · Resumo de teste",
      body,url:"/index.html",tag:"criptopro-teste-"+Date.now(),urgency:"high",ttl:3600
    };
    const itemId=await inbox.add(req.user.id,simple?"test":"summary_test",payload);
    const push=inboxOnly?{sent:false,reason:"push_disabled"}:await notifications.sendPush(req.user.id,payload,{endpoint}).catch(()=>({sent:false,reason:"push_delivery_failed"}));
    await inbox.outcome(req.user.id,itemId,push);
    if(inboxOnly)return res.json({success:true,message:"Teste registrado na central. Nenhum push foi solicitado.",preview:body});
    const diagnostics={count:push.count||0,subscriptions:push.subscriptions||0,reason:push.reason||null,errors:(push.errors||[]).map(e=>({status:e.status,reason:e.reason}))};
    const messages={
      push_not_configured:"Notificações push não configuradas no servidor.",
      push_disabled:"As notificações estão desativadas. Ative neste aparelho.",
      no_active_push_subscription:"Nenhum vínculo ativo. Reconecte o aparelho.",
      push_delivery_failed:"O provedor rejeitou o envio. Reconecte o aparelho e tente novamente."
    };
    const receiptId=push.receipts?.[0]||null;
    if(!push.sent)return res.status(400).json({success:false,message:messages[push.reason]||"Não foi possível enviar o teste.",diagnostics,receiptId,preview:body,inboxSaved:true});
    return res.json({success:true,message:"Provedor aceitou o teste. Aguardando confirmação do aparelho.",diagnostics,receiptId,preview:body,inboxSaved:true});
  } catch (error) {
    console.error("NOTIFICATION TEST:",error.message);
    return res.status(500).json({success:false,message:"Não foi possível enviar o teste de notificação."});
  }
});

module.exports = router;
