const express = require("express");
const authMiddleware = require("../middleware/auth");
const notifications = require("../services/notificationService");
const robotEngine = require("../services/robotEngine");

const router = express.Router();

router.get("/vapid-public-key", authMiddleware, async (req,res) => {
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

router.post("/test", authMiddleware, async (req,res) => {
  try {
    await notifications.ensureSchema();

    const resumo = await robotEngine.getNotificationSummary(req.user.id);
    const body = robotEngine.formatNotificationSummary(resumo,{teste:true});

    const push=await notifications.sendPush(req.user.id,{
      title:"🔔 Resumo CriptoPro — TESTE",
      body,url:"/index.html",tag:"criptopro-resumo-teste-"+Date.now(),urgency:"high",ttl:3600
    },{endpoint:req.body?.endpoint||null});
    // A aceitação do provedor não prova a exibição pelo aparelho.
    const diagnostics={count:push.count||0,subscriptions:push.subscriptions||0,reason:push.reason||null,errors:(push.errors||[]).map(e=>({status:e.status,reason:e.reason}))};
    const messages={
      push_not_configured:"Notificações push não configuradas no servidor.",
      push_disabled:"As notificações estão desativadas. Salve as preferências ou ative o celular.",
      no_active_push_subscription:"Nenhum aparelho ativo. Abra o painel no celular e toque em Ativar neste aparelho.",
      push_delivery_failed:"O serviço de push rejeitou a entrega. Reative as notificações neste aparelho."
    };
    if(!push.sent)return res.status(400).json({success:false,message:messages[push.reason]||"Não foi possível enviar o teste.",diagnostics,preview:body});
    return res.json({success:true,message:`Teste aceito pelo serviço de push para ${push.count} aparelho(s). Confira a notificação na tela do celular.`,diagnostics,preview:body});

  } catch (error) {
    console.error("NOTIFICATION TEST:",error);
    return res.status(500).json({success:false,message:"Não foi possível gerar o resumo de teste: "+(error.message||"erro")});
  }
});

module.exports = router;
