// Uma identidade normalizada de e-mail possui um único período gratuito.
// O registro não tem FK para users: apagar/recriar uma conta não reinicia o teste.
const db = require('./db');
let schemaPromise;

function ensureTrialRegistry() {
  if (!schemaPromise) schemaPromise = (async () => {
    await db.query(`
      CREATE TABLE IF NOT EXISTS trial_email_registry (
        email_key TEXT PRIMARY KEY,
        first_user_id BIGINT NOT NULL,
        first_registered_at TIMESTAMPTZ NOT NULL,
        notice_state TEXT NOT NULL DEFAULT 'PENDING',
        notice_attempts INTEGER NOT NULL DEFAULT 0,
        first_attempt_at TIMESTAMPTZ,
        next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        notice_sent_at TIMESTAMPTZ,
        provider_message_id TEXT,
        notice_error TEXT
      )
    `);
    // Inclui todos os cadastros já existentes e escolhe o mais antigo se
    // houver contas antigas com o mesmo e-mail em caixa diferente.
    await db.query(`
      INSERT INTO trial_email_registry(email_key, first_user_id, first_registered_at)
      SELECT DISTINCT ON (LOWER(BTRIM(email))) LOWER(BTRIM(email)), id, created_at
      FROM users WHERE email IS NOT NULL AND BTRIM(email) <> '' AND created_at IS NOT NULL
      ORDER BY LOWER(BTRIM(email)), created_at ASC, id ASC
      ON CONFLICT (email_key) DO NOTHING
    `);
  })().catch(error => { schemaPromise = null; throw error; });
  return schemaPromise;
}

const normalizedEmailSql = (u = 'u') => `LOWER(BTRIM(${u}.email))`;
const firstRegistrationSql = (u = 'u') => `COALESCE((SELECT r.first_registered_at FROM trial_email_registry r WHERE r.email_key = ${normalizedEmailSql(u)}), ${u}.created_at)`;
const originalTrialOwnerSql = (u = 'u') => `EXISTS (SELECT 1 FROM trial_email_registry r WHERE r.email_key = ${normalizedEmailSql(u)} AND r.first_user_id = ${u}.id)`;

async function recordRegistration(client, user) {
  await client.query(`
    INSERT INTO trial_email_registry(email_key, first_user_id, first_registered_at)
    VALUES (LOWER(BTRIM($1)), $2, $3)
    ON CONFLICT (email_key) DO NOTHING
  `, [user.email, user.id, user.created_at]);
}

module.exports = {ensureTrialRegistry, normalizedEmailSql, firstRegistrationSql, originalTrialOwnerSql, recordRegistration};
