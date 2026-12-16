// Regra única de acesso comercial, avaliada pelo relógio do PostgreSQL.
// Trial nunca pode prolongar as primeiras 72 horas contadas do cadastro.
const db = require('./db');
const { ensureTrialRegistry, firstRegistrationSql, originalTrialOwnerSql } = require('./trialRegistry');

const trialEndSql = (u = 'u') => `${firstRegistrationSql(u)} + INTERVAL '72 hours'`;
const trialOpenSql = (u = 'u') => `(${originalTrialOwnerSql(u)} AND ${trialEndSql(u)} > NOW())`;
const validSubscriptionSql = (s = 's', u = 'u') => `(
  ${s}.status = 'ACTIVE'
  AND (${s}.expires_at IS NULL OR ${s}.expires_at > NOW())
  AND (UPPER(COALESCE(${s}.payment_provider, '')) <> 'TRIAL' OR ${trialOpenSql(u)})
)`;
const paidSubscriptionSql = (s = 's') => `(
  ${s}.status = 'ACTIVE'
  AND UPPER(COALESCE(${s}.payment_provider, '')) <> 'TRIAL'
  AND (${s}.expires_at IS NULL OR ${s}.expires_at > NOW())
)`;
const accessStateSql = (u = 'u') => `CASE
  WHEN ${u}.active IS NOT TRUE THEN 'INATIVA'
  WHEN EXISTS (SELECT 1 FROM subscriptions paid WHERE paid.user_id = ${u}.id AND ${paidSubscriptionSql('paid')}) THEN 'PLANO_ATIVO'
  WHEN ${trialOpenSql(u)} THEN 'TESTE_GRATIS'
  ELSE 'BLOQUEADA'
END`;

async function getUserAccess(userId) {
  await ensureTrialRegistry();
  const result = await db.query(`
    SELECT u.id, u.created_at, ${trialEndSql()} AS trial_ends_at,
      ${accessStateSql()} AS access_state
    FROM users u WHERE u.id = $1
  `, [userId]);
  return result.rows[0] || null;
}

async function expireInvalidSubscriptions(userId) {
  await ensureTrialRegistry();
  await db.query(`
    UPDATE subscriptions s SET status = 'EXPIRED', updated_at = NOW()
    FROM users u WHERE s.user_id = u.id AND u.id = $1
      AND s.status = 'ACTIVE' AND NOT COALESCE(${validSubscriptionSql()}, false)
  `, [userId]);
}

function canOperate(access) {
  return access?.access_state === 'PLANO_ATIVO' || access?.access_state === 'TESTE_GRATIS';
}

module.exports = { trialEndSql, trialOpenSql, validSubscriptionSql, paidSubscriptionSql, accessStateSql, getUserAccess, expireInvalidSubscriptions, canOperate };
