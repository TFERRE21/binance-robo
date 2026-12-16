// A central de chamados segue a mesma vigência de acesso da plataforma.
const db = require('./db');
const { ensureTrialRegistry } = require('./trialRegistry');
const { accessStateSql, canOperate } = require('./accessPolicy');

const eligibleSupportSql = (u = 'u') =>
  `((${accessStateSql(u)}) IN ('PLANO_ATIVO', 'TESTE_GRATIS'))`;

const ticketOwnerEligibleSql = (t = 't') =>
  `EXISTS (SELECT 1 FROM users u WHERE u.id = ${t}.user_id AND ${eligibleSupportSql('u')})`;

// Encerra os chamados pendentes de usuários sem acesso sem apagar mensagens.
// Os clientes que voltarem a assinar mantêm seu histórico de chamados fechados.
const closeInactiveTicketsSql = () => `
  UPDATE support_tickets AS t
  SET status = 'FECHADO', closed_at = COALESCE(t.closed_at, CURRENT_TIMESTAMP),
      updated_at = CURRENT_TIMESTAMP
  WHERE t.status IN ('ABERTO', 'EM_ATENDIMENTO', 'RESPONDIDO')
    AND NOT (${ticketOwnerEligibleSql()})
`;

async function closeInactiveTickets() {
  await ensureTrialRegistry();
  const result = await db.query(closeInactiveTicketsSql());
  return result.rowCount || 0;
}

function requireActiveSupport(req, res, next) {
  if (canOperate(req.userAccess)) return next();
  const message = 'Chamados disponíveis para clientes com plano vigente ou dentro do teste gratuito de 72 horas.';
  return res.status(403).json({ ok: false, success: false, code: 'PLAN_REQUIRED', erro: message, message });
}

module.exports = {eligibleSupportSql, ticketOwnerEligibleSql, closeInactiveTicketsSql, closeInactiveTickets, requireActiveSupport};
