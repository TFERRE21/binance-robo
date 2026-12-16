const express = require("express");
const db = require("../services/db");
const authMiddleware = require("../middleware/auth");

const router = express.Router();
const { eligibleSupportSql, ticketOwnerEligibleSql } = require("../services/supportAccess");
const { eligibleNoticeSql, runTrialExpiryEmails } = require("../services/trialExpiryEmail");
const { accessStateSql, trialEndSql, validSubscriptionSql, paidSubscriptionSql } = require("../services/accessPolicy");

function isAdmin(req) {
  const configuredAdminId = String(process.env.ADMIN_USER_ID || "").trim();
  const currentUserId = String(req.user?.id || req.user?.userId || "").trim();

  return !!configuredAdminId &&
    !!currentUserId &&
    configuredAdminId === currentUserId;
}

function deny(res) {
  return res.status(403).json({
    success: false,
    error: "Acesso administrativo não autorizado."
  });
}

router.get("/dashboard", authMiddleware, async (req, res) => {
  if (!isAdmin(req)) return deny(res);

  try {
    const [
      subscriptionsResult,
      robotsResult,
      accountsResult,
      plansResult,
      recentPaymentsResult
    ] = await Promise.all([
      db.query(`
        SELECT
          COUNT(*) FILTER (WHERE ${validSubscriptionSql()})::int AS active,
          COUNT(*) FILTER (WHERE s.status = 'PENDING')::int AS pending,
          COUNT(*) FILTER (WHERE s.status = 'CANCELLED')::int AS cancelled,
          COUNT(*) FILTER (WHERE s.status = 'EXPIRED' OR
            (s.status = 'ACTIVE' AND NOT COALESCE(${validSubscriptionSql()}, false)))::int AS expired,
          COALESCE(SUM(CASE WHEN ${paidSubscriptionSql()} THEN s.amount ELSE 0 END), 0)::numeric AS mrr
        FROM subscriptions s JOIN users u ON u.id = s.user_id
      `),

      db.query(`
        SELECT
          COUNT(*)::int AS configured,
          COUNT(*) FILTER (WHERE running = true)::int AS running
        FROM robot_configs
      `),

      db.query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE active = true)::int AS active
        FROM binance_accounts
      `),

      db.query(`
        SELECT
          s.plan,
          COUNT(*) FILTER (WHERE ${validSubscriptionSql()})::int AS active,
          COALESCE(SUM(CASE WHEN ${paidSubscriptionSql()} THEN s.amount ELSE 0 END), 0)::numeric AS monthly_value
        FROM subscriptions s JOIN users u ON u.id = s.user_id
        GROUP BY s.plan
        ORDER BY
          CASE s.plan
            WHEN 'premium' THEN 1
            WHEN 'profissional' THEN 2
            WHEN 'basico' THEN 3
            ELSE 4
          END
      `),

      db.query(`
        SELECT
          u.id,
          u.name,
          u.email,
          u.active,
          u.created_at AS user_created_at,
          ${trialEndSql()} AS trial_ends_at,
          ${accessStateSql()} AS access_state,
          CASE WHEN r.notice_state = 'PENDING' AND NOT COALESCE((${eligibleNoticeSql()}),false)
            THEN NULL ELSE r.notice_state END AS notice_state,
          r.notice_sent_at AS notice_sent_at,
          r.notice_error AS notice_error,
          s.id AS subscription_id,
          s.plan,
          CASE WHEN s.status = 'ACTIVE' AND NOT COALESCE(${validSubscriptionSql()}, false)
            THEN 'EXPIRED' ELSE s.status END AS status,
          s.amount,
          s.payment_provider,
          s.payment_method,
          s.started_at,
          CASE WHEN UPPER(COALESCE(s.payment_provider, '')) = 'TRIAL'
            THEN LEAST(s.expires_at, ${trialEndSql()}) ELSE s.expires_at END AS expires_at,
          s.created_at AS subscription_created_at
        FROM users u
        LEFT JOIN trial_email_registry r ON r.email_key=LOWER(BTRIM(u.email)) AND r.first_user_id=u.id
        LEFT JOIN LATERAL (
          SELECT *
          FROM subscriptions s
          WHERE s.user_id = u.id
          ORDER BY CASE WHEN ${paidSubscriptionSql()} THEN 0
            WHEN ${validSubscriptionSql()} THEN 1 ELSE 2 END, s.id DESC
          LIMIT 1
        ) s ON true
        ORDER BY u.id DESC
      `)
    ]);

    const userRows = recentPaymentsResult.rows;
    const paidCount = userRows.filter(row => row.access_state === "PLANO_ATIVO").length;
    const trialCount = userRows.filter(row => row.access_state === "TESTE_GRATIS").length;
    const blockedCount = userRows.filter(row => row.access_state === "BLOQUEADA").length;
    const inactiveCount = userRows.filter(row => row.access_state === "INATIVA").length;
    const subscriptions = subscriptionsResult.rows[0] || {};
    const robots = robotsResult.rows[0] || {};
    const accounts = accountsResult.rows[0] || {};

    const money = value => Number(value || 0);

    const planNames = {
      basico: "Básico",
      profissional: "Profissional",
      premium: "Premium"
    };

    res.json({
      success: true,
      generatedAt: new Date().toISOString(),

      resumo: {
        usuariosTotal: userRows.length,
        usuariosAtivos: paidCount + trialCount,
        usuariosInativos: blockedCount + inactiveCount,
        usuariosComPlano: paidCount,
        usuariosEmTeste: trialCount,
        usuariosBloqueados: blockedCount,
        cadastrosInativos: inactiveCount,

        assinaturasAtivas: Number(subscriptions.active || 0),
        pagamentosPendentes: Number(subscriptions.pending || 0),
        assinaturasCanceladas: Number(subscriptions.cancelled || 0),
        assinaturasExpiradas: Number(subscriptions.expired || 0),

        valorMensalAtivo: money(subscriptions.mrr),

        robosConfigurados: Number(robots.configured || 0),
        robosRodando: Number(robots.running || 0),

        apisBinanceTotal: Number(accounts.total || 0),
        apisBinanceAtivas: Number(accounts.active || 0)
      },

      planos: plansResult.rows.map(row => ({
        plan: row.plan,
        nome: planNames[row.plan] || row.plan || "—",
        ativos: Number(row.active || 0),
        valorMensal: money(row.monthly_value)
      })),

      usuarios: recentPaymentsResult.rows.map(row => ({
        id: row.id,
        nome: row.name || "—",
        email: row.email || "—",
        ativo: ["PLANO_ATIVO", "TESTE_GRATIS"].includes(row.access_state),
        cadastroAtivo: row.active === true,
        acesso: row.access_state,
        cadastradoEm: row.user_created_at || null,
        testeExpiraEm: row.trial_ends_at || null,
        avisoTeste: String(row.id) === String(process.env.ADMIN_USER_ID || "") ? null : (row.notice_state || null),
        avisoEnviadoEm: row.notice_sent_at || null,
        avisoErro: row.notice_error || null,
        assinaturaId: row.subscription_id || null,
        plano: row.plan || null,
        status: row.status || "SEM ASSINATURA",
        valor: money(row.amount),
        provedor: row.payment_provider || "—",
        metodo: row.payment_method || "—",
        iniciadoEm: row.started_at || null,
        expiraEm: row.expires_at || null,
        criadoEm: row.subscription_created_at || null
      })),

      assinaturasRecentes: recentPaymentsResult.rows.slice(0, 20).map(row => ({
        id: row.subscription_id,
        userId: row.id,
        nome: row.name || "—",
        email: row.email || "—",
        plano: row.plan,
        status: row.status,
        valor: money(row.amount),
        provedor: row.payment_provider || "—",
        metodo: row.payment_method || "—",
        iniciadoEm: row.started_at,
        expiraEm: row.expires_at,
        criadoEm: row.subscription_created_at
      }))
    });
  } catch (error) {
    console.error("ERRO DASHBOARD ADMIN:", error);

    res.status(500).json({
      success: false,
      error: "Erro interno ao carregar o painel administrativo."
    });
  }
});

router.post("/trial-notices/process", authMiddleware, async(req,res)=>{
  if(!isAdmin(req))return deny(res);
  if(!process.env.RESEND_API_KEY||process.env.TRIAL_EMAIL_ENABLED==='false')return res.status(503).json({success:false,message:"Serviço de e-mail desativado ou sem chave Resend."});
  // A rotina existente protege contra concorrência e não reenvia avisos já aceitos.
  runTrialExpiryEmails().catch(error=>console.error("[AVISO TESTE] disparo manual:",error.message));
  return res.status(202).json({success:true,message:"Processamento solicitado. A fila continua automaticamente a cada minuto."});
});

router.get("/teste", authMiddleware, async (req, res) => {
  if (!isAdmin(req)) return deny(res);

  res.json({
    success: true,
    admin: true,
    userId: req.user?.id || req.user?.userId || null
  });
});

/*
=========================================================
CRIPTOPRO — CENTRAL DE CHAMADOS DO ADMIN
Somente ADMIN_USER_ID pode acessar estas rotas.
=========================================================
*/

router.get("/support/tickets", authMiddleware, async (req, res) => {
  if (!isAdmin(req)) return deny(res);

  try {
    const result = await db.query(`
      SELECT
        t.id,
        t.user_id,
        u.name AS user_name,
        u.email AS user_email,
        t.subject,
        t.category,
        t.priority,
        t.status,
        t.created_at,
        t.updated_at,
        t.closed_at,
        (
          SELECT sm.message
          FROM support_messages sm
          WHERE sm.ticket_id = t.id
          ORDER BY sm.id DESC
          LIMIT 1
        ) AS last_message
      FROM support_tickets t
      JOIN users u ON u.id = t.user_id
      WHERE ${eligibleSupportSql()}
      ORDER BY
        CASE t.status
          WHEN 'ABERTO' THEN 1
          WHEN 'EM_ATENDIMENTO' THEN 2
          WHEN 'RESPONDIDO' THEN 3
          WHEN 'FECHADO' THEN 4
          ELSE 5
        END,
        t.updated_at DESC,
        t.id DESC
    `);

    return res.json({
      ok: true,
      tickets: result.rows
    });
  } catch (error) {
    console.error("ADMIN SUPORTE — LISTAR:", error);

    return res.status(500).json({
      ok: false,
      erro: "Não foi possível carregar os chamados."
    });
  }
});

router.get("/support/tickets/:id", authMiddleware, async (req, res) => {
  if (!isAdmin(req)) return deny(res);

  const ticketId = Number(req.params.id);

  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return res.status(400).json({
      ok: false,
      erro: "Chamado inválido."
    });
  }

  try {
    const ticketResult = await db.query(`
      SELECT
        t.id,
        t.user_id,
        u.name AS user_name,
        u.email AS user_email,
        t.subject,
        t.category,
        t.priority,
        t.status,
        t.created_at,
        t.updated_at,
        t.closed_at
      FROM support_tickets t
      JOIN users u ON u.id = t.user_id
      WHERE t.id = $1 AND ${eligibleSupportSql()}
      LIMIT 1
    `, [ticketId]);

    if (!ticketResult.rows.length) {
      return res.status(404).json({
        ok: false,
        erro: "Chamado não encontrado."
      });
    }

    const messagesResult = await db.query(`
      SELECT
        id,
        sender_type,
        sender_user_id,
        message,
        created_at
      FROM support_messages
      WHERE ticket_id = $1
      ORDER BY id ASC
    `, [ticketId]);

    return res.json({
      ok: true,
      chamado: ticketResult.rows[0],
      mensagens: messagesResult.rows
    });
  } catch (error) {
    console.error("ADMIN SUPORTE — DETALHE:", error);

    return res.status(500).json({
      ok: false,
      erro: "Não foi possível carregar o chamado."
    });
  }
});

router.post("/support/tickets/:id/messages", authMiddleware, async (req, res) => {
  if (!isAdmin(req)) return deny(res);

  const ticketId = Number(req.params.id);
  const message = String(
    req.body?.message ||
    req.body?.mensagem ||
    ""
  ).trim();

  const adminUserId = Number(
    req.user?.id ||
    req.user?.userId
  );

  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return res.status(400).json({
      ok: false,
      erro: "Chamado inválido."
    });
  }

  if (!message) {
    return res.status(400).json({
      ok: false,
      erro: "Digite uma mensagem."
    });
  }

  if (message.length > 10000) {
    return res.status(400).json({
      ok: false,
      erro: "Mensagem muito longa."
    });
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const ticketResult = await client.query(
      `SELECT t.id, t.status FROM support_tickets t WHERE t.id = $1 AND ${ticketOwnerEligibleSql()} FOR UPDATE`,
      [ticketId]
    );

    if (!ticketResult.rows.length) {
      await client.query("ROLLBACK");

      return res.status(404).json({
        ok: false,
        erro: "Chamado não encontrado."
      });
    }

    const ticket = ticketResult.rows[0];

    if (ticket.status === "FECHADO") {
      await client.query("ROLLBACK");

      return res.status(400).json({
        ok: false,
        erro: "Este chamado está fechado."
      });
    }

    const messageResult = await client.query(
      `
      INSERT INTO support_messages
        (
          ticket_id,
          sender_type,
          sender_user_id,
          message
        )
      VALUES
        ($1, 'ADMIN', $2, $3)
      RETURNING
        id,
        sender_type,
        sender_user_id,
        message,
        created_at
      `,
      [
        ticketId,
        adminUserId || null,
        message
      ]
    );

    await client.query(
      `
      UPDATE support_tickets
      SET
        status = 'RESPONDIDO',
        updated_at = CURRENT_TIMESTAMP
      WHERE id = $1
      `,
      [ticketId]
    );

    await client.query("COMMIT");

    return res.json({
      ok: true,
      mensagem: "Resposta enviada ao usuário.",
      mensagemChamado: messageResult.rows[0]
    });

  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (e) {}

    console.error("ADMIN SUPORTE — RESPONDER:", error);

    return res.status(500).json({
      ok: false,
      erro: "Não foi possível enviar a resposta."
    });

  } finally {
    client.release();
  }
});

router.patch("/support/tickets/:id/status", authMiddleware, async (req, res) => {
  if (!isAdmin(req)) return deny(res);

  const ticketId = Number(req.params.id);
  const status = String(
    req.body?.status || ""
  ).trim().toUpperCase();

  const permitidos = [
    "ABERTO",
    "EM_ATENDIMENTO",
    "RESPONDIDO",
    "FECHADO"
  ];

  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return res.status(400).json({
      ok: false,
      erro: "Chamado inválido."
    });
  }

  if (!permitidos.includes(status)) {
    return res.status(400).json({
      ok: false,
      erro: "Status inválido."
    });
  }

  try {
    // Atualiza primeiro o status do chamado.
    // O fechamento da data é tratado separadamente para não impedir
    // a mudança de status caso closed_at não esteja disponível.
    const result = await db.query(
      `
      UPDATE support_tickets AS t
      SET
        status = $1,
        updated_at = CURRENT_TIMESTAMP
      WHERE t.id = $2 AND ${ticketOwnerEligibleSql()}
      RETURNING
        id,
        user_id,
        subject,
        category,
        priority,
        status,
        created_at,
        updated_at
      `,
      [
        status,
        ticketId
      ]
    );

    if (!result.rows.length) {
      return res.status(404).json({
        ok: false,
        erro: "Chamado não encontrado."
      });
    }

    let chamado = result.rows[0];

    // Registra closed_at separadamente.
    try {
      if (status === "FECHADO") {
        const fechado = await db.query(
          `
          UPDATE support_tickets
          SET closed_at = CURRENT_TIMESTAMP
          WHERE id = $1
          RETURNING closed_at
          `,
          [ticketId]
        );

        if (fechado.rows.length) {
          chamado = {
            ...chamado,
            closed_at: fechado.rows[0].closed_at
          };
        }
      } else {
        await db.query(
          `
          UPDATE support_tickets
          SET closed_at = NULL
          WHERE id = $1
          `,
          [ticketId]
        );

        chamado = {
          ...chamado,
          closed_at: null
        };
      }
    } catch (closedAtError) {
      // O status já foi atualizado. Um eventual problema em closed_at
      // não deve impedir o fechamento/alteração do chamado.
      console.warn(
        "ADMIN SUPORTE — closed_at indisponível:",
        closedAtError.message
      );
    }

    return res.json({
      ok: true,
      chamado
    });

  } catch (error) {
    console.error("ADMIN SUPORTE — STATUS:", error);

    return res.status(500).json({
      ok: false,
      erro: "Não foi possível atualizar o status."
    });
  }
});



router.get("/binance-accounts", authMiddleware, async (req,res)=>{
  if(!isAdmin(req)) return deny(res);
  try {
    const result=await db.query(`SELECT a.id,a.user_id,a.name,a.active,a.updated_at,u.name AS owner_name,u.email AS owner_email FROM binance_accounts a JOIN users u ON u.id=a.user_id ORDER BY a.id DESC`);
    res.json({success:true,accounts:result.rows});
  } catch(e){res.status(500).json({success:false,error:"Não foi possível listar as APIs."});}
});
router.patch("/binance-accounts/:id",authMiddleware,async(req,res)=>{
  if(!isAdmin(req)) return deny(res);
  const id=Number(req.params.id), name=String(req.body?.name||"").trim();
  if(!Number.isSafeInteger(id)||id<=0||!name||name.length>120) return res.status(400).json({error:"Dados inválidos."});
  try {
    const result=await db.query("UPDATE binance_accounts SET name=$1,updated_at=NOW() WHERE id=$2 RETURNING id,name,active",[name,id]);
    if(!result.rows.length)return res.status(404).json({error:"API não encontrada."});
    console.info("[ADMIN API] rename", {admin:req.user.id,account:id});
    res.json({success:true,account:result.rows[0]});
  }catch(e){res.status(500).json({error:"Não foi possível atualizar a API."});}
});


router.get("/binance-accounts/:id/balance",authMiddleware,async(req,res)=>{
  if(!isAdmin(req))return deny(res);
  const id=Number(req.params.id);
  if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({error:"Conta inválida."});
  try{
    const q=await db.query("SELECT id,user_id,api_key_encrypted,api_secret_encrypted FROM binance_accounts WHERE id=$1",[id]);
    const a=q.rows[0];
    if(!a)return res.status(404).json({error:"Conta não encontrada."});
    // Saldos privados somente para o próprio titular.
    if(String(a.user_id)!==String(req.user?.id||req.user?.userId))return res.status(403).json({error:"Saldo privado: requer autorização do titular."});
    const cryptoService=require("../services/cryptoService");
    const Binance=require("binance-api-node").default;
    const client=Binance({apiKey:cryptoService.decrypt(a.api_key_encrypted),apiSecret:cryptoService.decrypt(a.api_secret_encrypted),recvWindow:10000});
    const info=await client.accountInfo();
    const usdt=(info.balances||[]).find(b=>b.asset==="USDT");
    const prices=await client.prices();
    const assets=(info.balances||[]).filter(b=>Number(b.free)>0||Number(b.locked)>0).map(b=>{
      const free=Number(b.free||0),locked=Number(b.locked||0);
      const direct=Number(prices[b.asset+"USDT"]),inverse=Number(prices["USDT"+b.asset]);
      const price=b.asset==="USDT"?1:direct>0?direct:inverse>0?1/inverse:null;
      return {asset:b.asset,free,locked,valueUSDT:price===null?null:(free+locked)*price};
    });
    res.json({success:true,free:Number(usdt?.free||0),locked:Number(usdt?.locked||0),canTrade:info.canTrade===true,assets,totalUSDT:assets.reduce((s,b)=>s+(b.valueUSDT??0),0),unpriced:assets.filter(b=>b.valueUSDT===null).length});
  }catch(e){res.status(502).json({error:"Não foi possível consultar a Binance. Verifique conexão e permissões."});}
});
module.exports = router;

