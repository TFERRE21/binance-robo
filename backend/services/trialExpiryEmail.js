// Aviso transacional do fim do período gratuito, uma vez por e-mail cadastrado.
const crypto = require('crypto');
const db = require('./db');
const { ensureTrialRegistry } = require('./trialRegistry');
const { enviarEmail } = require('./emailService');
const { paidSubscriptionSql } = require('./accessPolicy');

const SUBJECT = 'CriptoPro | Seu período gratuito terminou';
const PLANS_URL = 'https://criptoprobot.com.br/planos.html';
const MAX_ATTEMPTS = 5;
let busy = false;
let missingKeyLogged = false;
let blockedUntil = 0;

const escapeHtml = value => String(value || '').replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));

function isDeliverableCustomer(email, name) {
  const e = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return false;
  const [local, domain] = e.split('@');
  if (['example.com','example.net','example.org','mailinator.com','guerrillamailblock.com','guerrillamail.com','emalupe.com'].includes(domain)) return false;
  if (/^(?:qa|teste|test|probe|idprobe|audit\.test|cp\.test)(?:[._+\d-]|$)/i.test(local)) return false;
  if (domain==='maxxspace.com' && /^(?:qam\d+|sq\d+|b0)$/i.test(local)) return false;
  if (/^(?:teste\b|qa(?:\s|\d|$)|audit test|ssrf proof|probe\b|id probe|idt$|mbxtest|seagull\b)/i.test(String(name || '').trim())) return false;
  return true;
}

function makeTrialExpiryEmail(name, endAt, formerPaid=false) {
  const first = String(name || '').trim().split(/\s+/)[0].slice(0,60);
  const greeting = first ? `Olá, ${first}!` : 'Olá!';
  const date = new Intl.DateTimeFormat('pt-BR', {
    dateStyle:'long', timeStyle:'short', timeZone:'America/Sao_Paulo'
  }).format(new Date(endAt));
  const subject = formerPaid ? 'CriptoPro | Reative seu acesso' : SUBJECT;
  const headline = formerPaid ? 'Seu plano não está vigente' : 'Seu período gratuito terminou';
  const status = formerPaid ? 'Sua conta CriptoPro está sem um plano vigente.' :
    `Seu período gratuito de 3 dias na CriptoPro terminou em ${date} (horário de Brasília).`;
  const paragraphs = [
    greeting, status,
    'Para voltar a utilizar os recursos operacionais, consulte os planos disponíveis e utilize o mesmo e-mail cadastrado.',
    'O teste gratuito é único por e-mail. Seu cadastro e histórico serão preservados. Se já efetuou o pagamento, aguarde a confirmação.',
    'Caso não reconheça este cadastro, desconsidere esta mensagem.'
  ];
  const text = paragraphs.slice(0,3).join('\n\n')+`\n\nConsultar planos: ${PLANS_URL}\n\n`+paragraphs.slice(3).join('\n\n')+'\n\nAtenciosamente,\nEquipe CriptoPro';
  const html = `<!doctype html>
<html lang="pt-BR" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;background:#f5f6f8;font-family:Arial,Helvetica,sans-serif;color:#172334">
<div style="max-width:600px;margin:24px auto;background:#fff;padding:26px;font-size:16px;line-height:1.6">
  <div style="font-size:21px;font-weight:bold;color:#172334">Cripto<span style="color:#966d13">Pro</span></div>
  <h1 style="font-size:22px;line-height:1.3;margin:20px 0 16px">${escapeHtml(headline)}</h1>
  ${paragraphs.slice(0,3).map(p=>`<p>${escapeHtml(p)}</p>`).join('')}
  <p><a href="${PLANS_URL}" style="color:#245a9c">Consultar planos</a></p>
  ${paragraphs.slice(3).map(p=>`<p>${escapeHtml(p)}</p>`).join('')}
  <p>Atenciosamente,<br>Equipe CriptoPro</p>
</div></body></html>`;
  return {subject,html,text};
}

// Inclui bloqueados, mesmo se já tiveram um plano que venceu. Nunca envia a quem possui plano vigente.
const eligibleNoticeSql = (r = 'r', u = 'u') => `
  ${u}.active IS TRUE
  AND LOWER(BTRIM(${u}.email)) = ${r}.email_key
  AND ${r}.first_registered_at + INTERVAL '72 hours' <= NOW()
  AND NOT EXISTS (
    SELECT 1 FROM users same_email JOIN subscriptions s ON s.user_id=same_email.id
    WHERE LOWER(BTRIM(same_email.email)) = ${r}.email_key
      AND ${paidSubscriptionSql('s')}
  )
`;

function getSender() {
  const configured = String(process.env.TRIAL_EMAIL_FROM || process.env.MAIL_FROM || '').trim();
  // oolivo.com.br é um domínio de envio verificado na conta Resend da empresa.
  return configured && !/@resend\.dev/i.test(configured)
    ? configured : 'CriptoPro <notificacoes@oolivo.com.br>';
}

async function claimNextNotice() {
  const result = await db.query(`
    WITH candidate AS (
      SELECT r.email_key
      FROM trial_email_registry r JOIN users u ON u.id=r.first_user_id
      WHERE r.notice_state IN ('PENDING','RETRY','PROCESSING')
        AND r.notice_attempts < $1 AND r.next_attempt_at <= NOW()
        AND (r.first_attempt_at IS NULL OR r.first_attempt_at > NOW() - INTERVAL '20 hours')
        AND u.id::text <> $2
        AND ${eligibleNoticeSql()}
      ORDER BY r.first_registered_at, r.email_key
      LIMIT 1 FOR UPDATE OF r SKIP LOCKED
    )
    UPDATE trial_email_registry r SET notice_state='PROCESSING',
      notice_attempts=r.notice_attempts+1,
      first_attempt_at=COALESCE(r.first_attempt_at,NOW()),
      next_attempt_at=NOW()+INTERVAL '5 minutes'
    FROM candidate c WHERE r.email_key=c.email_key
    RETURNING r.email_key,r.first_user_id,r.first_registered_at,r.notice_attempts
  `, [MAX_ATTEMPTS,String(process.env.ADMIN_USER_ID || '')]);
  return result.rows[0];
}

async function updateNotice(row, state, error=null, messageId=null) {
  // Um worker antigo não pode sobrescrever uma tentativa mais recente.
  await db.query(`
    UPDATE trial_email_registry SET notice_state=$3, notice_error=$4,
      provider_message_id=CASE WHEN $3='SENT' THEN $5 ELSE provider_message_id END,
      notice_sent_at=CASE WHEN $3='SENT' THEN NOW() ELSE notice_sent_at END,
      next_attempt_at=NOW()+($6::int * INTERVAL '1 minute')
    WHERE email_key=$1 AND notice_attempts=$2 AND notice_state='PROCESSING'
  `,[row.email_key,row.notice_attempts,state,error,messageId,Math.min(60,2**row.notice_attempts)]);
}

async function processNotice(row) {
  const result = await db.query(`
    SELECT u.name,u.email, r.first_registered_at + INTERVAL '72 hours' AS ends_at,
      EXISTS(SELECT 1 FROM subscriptions past JOIN users same_user ON same_user.id=past.user_id
        WHERE LOWER(BTRIM(same_user.email))=r.email_key
          AND UPPER(COALESCE(past.payment_provider,''))<>'TRIAL'
          AND (past.started_at IS NOT NULL OR past.status='ACTIVE')) AS former_paid
    FROM trial_email_registry r JOIN users u ON u.id=r.first_user_id
    WHERE r.email_key=$1 AND r.notice_attempts=$2 AND r.notice_state='PROCESSING'
      AND ${eligibleNoticeSql()}
  `,[row.email_key,row.notice_attempts]);
  const user = result.rows[0];
  if (!user) return updateNotice(row,'SKIPPED','Conta não elegível ou já contratou plano.');
  if (!isDeliverableCustomer(user.email,user.name)) return updateNotice(row,'SKIPPED','Endereço inválido, descartável ou cadastro evidente de teste.');
  // O mesmo evento sempre usa a mesma chave dentro da janela de retry.
  const idempotencyKey = 'criptopro-trial-expired-' + crypto.createHash('sha256').update(row.email_key).digest('hex');
  let sent;
  try {
    sent = await enviarEmail({
      to: user.email, from: getSender(), replyTo:process.env.MAIL_REPLY_TO || undefined,
      ...makeTrialExpiryEmail(user.name,user.ends_at,user.former_paid), idempotencyKey
    });
  } catch (error) {
    const status=Number(error.statusCode || 0);
    const retryable=!status || status===429 || status===401 || status===403 || status>=500;
    await updateNotice(row,retryable && row.notice_attempts<MAX_ATTEMPTS?'RETRY':'FAILED',
      String(error.message || 'Falha de envio').slice(0,300));
    // Credenciais/domínio inválidos: não marcar toda a fila como falha.
    if(status===401 || status===403){blockedUntil=Date.now()+10*60*1000;throw error;}
    return;
  }
  // Só registra enviado quando o Resend aceitou efetivamente a mensagem.
  if(!sent?.id) throw new Error('Resend não retornou ID de envio.');
  await updateNotice(row,'SENT',null,sent.id);
  console.log('[AVISO TESTE] E-mail aceito pelo Resend para usuário', row.first_user_id);
}

async function runTrialExpiryEmails() {
  if (busy || Date.now()<blockedUntil || process.env.TRIAL_EMAIL_ENABLED === 'false') return {started:false,busy};
  if (!process.env.RESEND_API_KEY) {
    if (!missingKeyLogged) console.warn('[AVISO TESTE] RESEND_API_KEY não configurada; fila preservada.');
    missingKeyLogged=true;
    return {started:false,reason:'missing_key'};
  }
  busy=true;
  try {
    await ensureTrialRegistry();
    // Após a janela de idempotência/limite não tentamos de novo automaticamente.
    await db.query(`UPDATE trial_email_registry SET notice_state='FAILED', notice_error='Limite de tentativas ou janela de envio atingida.'
      WHERE notice_state IN ('RETRY','PROCESSING') AND next_attempt_at<=NOW()
        AND (notice_attempts >= $1 OR first_attempt_at <= NOW()-INTERVAL '20 hours')`,[MAX_ATTEMPTS]);
    const limit=Math.min(30,Math.max(1,Number(process.env.TRIAL_EMAIL_BATCH_SIZE)||5));
    let processed=0;
    for(let index=0;index<limit;index++){
      const row=await claimNextNotice();
      if(!row)break;
      await processNotice(row);
      processed++;
      await new Promise(resolve=>setTimeout(resolve,1500));
    }
    if(processed)console.log('[AVISO TESTE] Fila processada:',processed);
    return {started:true,processed};
  } catch(error){
    console.error('[AVISO TESTE] Falha no processamento:',error.message);
    return {started:false,reason:'processing_error'};
  } finally { busy=false; }
}

module.exports={runTrialExpiryEmails,makeTrialExpiryEmail,isDeliverableCustomer,eligibleNoticeSql};
