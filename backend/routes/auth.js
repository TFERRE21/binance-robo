const express = require('express');
const bcrypt = require('bcryptjs');
const security = require('../services/accountSecurity');
const activity = require('../services/securityActivity');
const crypto = require('crypto');
const db = require('../services/db');
const { ensureTrialRegistry, recordRegistration } = require('../services/trialRegistry');

const {
  enviarEmailRecuperacaoSenha
} = require('../services/emailService');

const router = express.Router();


// ============================================================
// TESTE DA ROTA
// ============================================================

router.get('/teste', (req, res) => {
  res.json({
    success: true,
    message: 'Rota de autenticacao OK'
  });
});


// ============================================================
// CADASTRO
// ============================================================

router.post('/register', security.limit('register',5,3600,40), async (req, res) => {
  let client;
  try {
    const { name, email, password, whatsapp, referral } = req.body;
    if (typeof name !== 'string' || !name.trim() ||
        typeof email !== 'string' || !email.trim() ||
        typeof password !== 'string') {
      return res.status(400).json({ success:false, message:'Nome, e-mail e senha são obrigatórios.' });
    }
    const emailNormalizado = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailNormalizado)) {
      return res.status(400).json({ success:false, message:'Informe um e-mail válido.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success:false, message:'A senha deve ter pelo menos 6 caracteres.' });
    }
    await ensureTrialRegistry();
    const referrals=require('../services/referrals');
    if(referrals.validCode(referral))await referrals.ensure();
    const passwordHash = await bcrypt.hash(password, 12);
    const whatsappNormalizado = String(whatsapp || "").replace(/\D/g, "").trim();
    client = await db.connect();
    await client.query("BEGIN");
    // Serializa concorrência para o mesmo e-mail, inclusive variações de caixa.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [emailNormalizado]);
    const existingUser=await client.query(
      "SELECT id FROM users WHERE LOWER(BTRIM(email))=$1 LIMIT 1", [emailNormalizado]
    );
    if(existingUser.rows.length){
      await client.query("ROLLBACK");
      return res.status(409).json({success:false,message:"Este e-mail já está cadastrado. Entre na sua conta ou recupere sua senha. O teste gratuito é único por e-mail."});
    }
    const result=await client.query(`
      INSERT INTO users(name,email,password_hash,whatsapp,active)
      VALUES($1,$2,$3,$4,true)
      RETURNING id,name,email,whatsapp,active,created_at
    `,[name.trim(),emailNormalizado,passwordHash,whatsappNormalizado||null]);
    const user=result.rows[0];
    await recordRegistration(client,user);
    await referrals.register(client,user,referral);
    await client.query("COMMIT");
    return res.status(201).json({success:true,message:"Usuário criado com sucesso.",user});
  } catch(error){
    if(client) await client.query("ROLLBACK").catch(()=>{});
    if(error.code==="23505")return res.status(409).json({success:false,message:"Este e-mail já está cadastrado. O teste gratuito é único por e-mail."});
    console.error("ERRO NO CADASTRO:",error.message);
    return res.status(500).json({success:false,message:"Erro interno ao criar usuário."});
  } finally {
    if(client)client.release();
  }
});


// ============================================================
// LOGIN
// ============================================================

router.post('/login',security.limit('login',15,900),async(req,res)=>{
  try{
    const {email,password,code}=req.body||{};
    if(typeof email!=='string'||typeof password!=='string'||email.length>254||password.length>1024||!email.trim()||!password)return res.status(400).json({success:false,message:'E-mail e senha são obrigatórios.'});
    const initial=(await db.query('SELECT id,password_hash FROM users WHERE LOWER(email)=$1 LIMIT 1',[email.trim().toLowerCase()])).rows[0];
    if(!initial||!await bcrypt.compare(password,initial.password_hash))return res.status(401).json({success:false,message:'E-mail ou senha inválidos.'});
    const identity=activity.browser(req.headers.cookie,req.body.deviceId),device=identity.kind==='app'?'Android · aplicativo':security.deviceName(req.get('user-agent'));
    const result=await security.transaction(async c=>{
      const row=await security.lockedUser(c,initial.id);
      if(!row||row.user.password_hash!==initial.password_hash)return {status:401,message:'E-mail ou senha inválidos.'};
      if(!row.user.active)return {status:403,message:'Usuário inativo.'};
      if(row.security.mfa_secret){
        if(!code)return {status:401,code:'MFA_REQUIRED',message:'Informe o código do autenticador ou um código de recuperação.'};
        if(typeof code!=='string'||code.length>40||!await security.validateFactor(c,row.security,code)){await activity.record(c,row.user.id,'MFA_FAILED',device);return {status:401,code:'MFA_INVALID',message:'Código inválido ou já utilizado.'};}
      }
      const user=row.user;
      const token=await security.issueSession(c,user,req.get('user-agent'));
      const newDevice=await activity.login(c,user.id,identity,device);
      return {status:200,success:true,token,newDevice,user:{id:user.id,name:user.name,email:user.email,whatsapp:user.whatsapp||''}};
    });
    if(result.success){activity.setCookie(res,identity);if(result.newDevice)void activity.notifyNewDevice(result.user,device).catch(()=>console.warn('[SECURITY] Aviso de novo acesso indisponível.'));}
    const {newDevice,...response}=result;
    return res.status(response.status).json(response);
  }catch(error){console.error('ERRO NO LOGIN:',error.code||error.name);return res.status(500).json({success:false,message:'Não foi possível realizar login.'});}
});


// ============================================================
// USUÁRIO LOGADO
// ============================================================

const authMiddleware =
  require('../middleware/auth');

// ============================================================
// ATUALIZAR TELEFONE DO USUÁRIO
// ============================================================

router.put('/me/phone', authMiddleware, async (req, res) => {
  try {
    let whatsapp = String(req.body?.whatsapp || '').replace(/\D/g, '');
    if (whatsapp.startsWith('00')) whatsapp = whatsapp.slice(2);
    if (whatsapp && !whatsapp.startsWith('55') && (whatsapp.length === 10 || whatsapp.length === 11)) {
      whatsapp = '55' + whatsapp;
    }

    if (whatsapp && (whatsapp.length < 10 || whatsapp.length > 15)) {
      return res.status(400).json({
        success: false,
        message: 'Informe um número de telefone válido com DDI.'
      });
    }

    const result = await security.transaction(async c=>{
      const row=await c.query('UPDATE users SET whatsapp=$1, updated_at=NOW() WHERE id=$2 RETURNING id,name,email,whatsapp',[whatsapp||null,req.user.id]);
      if(row.rowCount)await activity.record(c,req.user.id,'PHONE_UPDATED',security.deviceName(req.get('user-agent')));return row;
    });

    if (!result.rows.length) {
      return res.status(404).json({ success:false, message:'Usuário não encontrado.' });
    }

    return res.json({
      success: true,
      message: whatsapp ? 'Telefone atualizado com sucesso.' : 'Telefone removido da conta.',
      user: result.rows[0]
    });
  } catch (error) {
    console.error('ERRO AO ATUALIZAR TELEFONE:', error);
    return res.status(500).json({
      success:false,
      message:'Não foi possível atualizar o telefone.'
    });
  }
});

router.get('/me', authMiddleware, async (req, res) => {

  try {

    const result = await db.query(
      `SELECT
        id,
        name,
        email,
        whatsapp,
        active,
        created_at,
        updated_at
       FROM users
       WHERE id = $1`,
      [req.user.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Usuário não encontrado.'
      });
    }

    return res.json({
      success: true,
      user: result.rows[0]
    });

  } catch (error) {

    console.error(
      'ERRO AO BUSCAR USUARIO:',
      error
    );

    return res.status(500).json({
      success: false,
      message: 'Erro interno ao buscar usuário.'
    });
  }

});


// ============================================================
// RECUPERAÇÃO DE SENHA
// ============================================================

router.post('/forgot-password', security.limit('forgot',3,900,40), async (req, res) => {

  try {

    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        success: false,
        message: 'Informe o e-mail.'
      });
    }

    const emailNormalizado =
      String(email)
        .trim()
        .toLowerCase();


    // --------------------------------------------------------
    // BUSCAR USUÁRIO
    // --------------------------------------------------------

    const result = await db.query(
      `
      SELECT
        id,
        name,
        email,
        active
      FROM users
      WHERE LOWER(email) = $1
      LIMIT 1
      `,
      [emailNormalizado]
    );


    // --------------------------------------------------------
    // RESPOSTA GENÉRICA
    // --------------------------------------------------------

    if (result.rows.length === 0) {

      return res.json({
        success: true,
        message:
          'Se o e-mail estiver cadastrado, você receberá as instruções para redefinir sua senha.'
      });

    }


    const user = result.rows[0];


    // --------------------------------------------------------
    // USUÁRIO INATIVO
    // --------------------------------------------------------

    if (user.active === false) {

      return res.json({
        success: true,
        message:
          'Se o e-mail estiver cadastrado, você receberá as instruções para redefinir sua senha.'
      });

    }


    // --------------------------------------------------------
    // GERAR TOKEN
    // --------------------------------------------------------

    const resetToken =
      crypto
        .randomBytes(32)
        .toString('hex');


    // --------------------------------------------------------
    // HASH DO TOKEN
    // --------------------------------------------------------

    const tokenHash =
      crypto
        .createHash('sha256')
        .update(resetToken)
        .digest('hex');


    // --------------------------------------------------------
    // VALIDADE: 30 MINUTOS
    // --------------------------------------------------------

    const expiresAt =
      new Date(
        Date.now() +
        30 * 60 * 1000
      );


    // --------------------------------------------------------
    // INVALIDAR TOKENS ANTERIORES
    // --------------------------------------------------------

    await db.query(
      `
      UPDATE password_resets
      SET used = TRUE
      WHERE user_id = $1
      AND used = FALSE
      `,
      [user.id]
    );


    // --------------------------------------------------------
    // SALVAR TOKEN
    // --------------------------------------------------------

    await db.query(
      `
      INSERT INTO password_resets
      (
        user_id,
        token_hash,
        expires_at,
        used
      )
      VALUES
      (
        $1,
        $2,
        $3,
        FALSE
      )
      `,
      [
        user.id,
        tokenHash,
        expiresAt
      ]
    );


    // --------------------------------------------------------
    // MONTAR LINK
    // --------------------------------------------------------

    const origin = new URL(process.env.CP_PUBLIC_ORIGIN || 'https://criptoprobot.com.br').origin;
    const linkRecuperacao = origin+'/reset-password.html?token='+encodeURIComponent(resetToken);


    // --------------------------------------------------------
    // ENVIAR E-MAIL
    // --------------------------------------------------------

    try {

      await enviarEmailRecuperacaoSenha({

        email: user.email,

        nome: user.name,

        link: linkRecuperacao

      });

      console.log(
        `E-MAIL DE RECUPERAÇÃO ENVIADO: ${user.email}`
      );

    } catch (emailError) {

      console.error(
        'ERRO AO ENVIAR E-MAIL DE RECUPERAÇÃO:',
        emailError
      );


      // ------------------------------------------------------
      // INVALIDAR TOKEN SE O ENVIO FALHAR
      // ------------------------------------------------------

      await db.query(
        `
        UPDATE password_resets
        SET used = TRUE
        WHERE token_hash = $1
        `,
        [tokenHash]
      );


      return res.status(500).json({
        success: false,
        message:
          'Não foi possível enviar o e-mail de recuperação. Tente novamente.'
      });

    }


    // --------------------------------------------------------
    // RESPOSTA
    // --------------------------------------------------------

    return res.json({
      success: true,
      message:
        'Se o e-mail estiver cadastrado, você receberá as instruções para redefinir sua senha.'
    });


  } catch (error) {

    console.error(
      'ERRO NA RECUPERAÇÃO DE SENHA:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Não foi possível iniciar a recuperação de senha.'
    });

  }

});


// ============================================================
// REDEFINIR SENHA
// ============================================================

router.post('/reset-password', security.limit('reset',12,900,60), async (req, res) => {

  try {

    const {
      token,
      password
    } = req.body;


    // --------------------------------------------------------
    // VALIDAR DADOS
    // --------------------------------------------------------

    if (!token || !password) {

      return res.status(400).json({
        success: false,
        message:
          'Token e nova senha são obrigatórios.'
      });

    }


    // --------------------------------------------------------
    // VALIDAR SENHA
    // --------------------------------------------------------

    if (typeof password !== 'string') {

      return res.status(400).json({
        success: false,
        message:
          'A senha informada é inválida.'
      });

    }


    if (password.length < 6) {

      return res.status(400).json({
        success: false,
        message:
          'A senha deve ter pelo menos 6 caracteres.'
      });

    }


    // --------------------------------------------------------
    // GERAR HASH DO TOKEN RECEBIDO
    // --------------------------------------------------------

    const tokenHash =
      crypto
        .createHash('sha256')
        .update(String(token))
        .digest('hex');


    // --------------------------------------------------------
    // BUSCAR TOKEN
    // --------------------------------------------------------

    const result = await db.query(
      `
      SELECT
        pr.id,
        pr.user_id,
        pr.expires_at,
        pr.used,
        u.active
      FROM password_resets pr
      INNER JOIN users u
        ON u.id = pr.user_id
      WHERE pr.token_hash = $1
      LIMIT 1
      `,
      [tokenHash]
    );


    // --------------------------------------------------------
    // TOKEN NÃO ENCONTRADO
    // --------------------------------------------------------

    if (result.rows.length === 0) {

      return res.status(400).json({
        success: false,
        message:
          'Link de recuperação inválido ou expirado.'
      });

    }


    const reset = result.rows[0];


    // --------------------------------------------------------
    // TOKEN JÁ UTILIZADO
    // --------------------------------------------------------

    if (reset.used) {

      return res.status(400).json({
        success: false,
        message:
          'Este link de recuperação já foi utilizado.'
      });

    }


    // --------------------------------------------------------
    // USUÁRIO INATIVO
    // --------------------------------------------------------

    if (!reset.active) {

      return res.status(400).json({
        success: false,
        message:
          'Esta conta está inativa.'
      });

    }


    // --------------------------------------------------------
    // VERIFICAR EXPIRAÇÃO
    // --------------------------------------------------------

    const agora =
      new Date();

    const expiracao =
      new Date(reset.expires_at);


    if (expiracao <= agora) {

      await db.query(
        `
        UPDATE password_resets
        SET used = TRUE
        WHERE id = $1
        `,
        [reset.id]
      );


      return res.status(400).json({
        success: false,
        message:
          'O link de recuperação expirou. Solicite uma nova recuperação de senha.'
      });

    }


    // --------------------------------------------------------
    // GERAR NOVO HASH DA SENHA
    // --------------------------------------------------------

    const passwordHash =
      await bcrypt.hash(
        password,
        12
      );


    // --------------------------------------------------------
    // ALTERAR SENHA
    // --------------------------------------------------------

    const changed=await security.transaction(async c=>{
      const row=await security.lockedUser(c,reset.user_id);
      if(!row?.user.active)return false;
      const pr=(await c.query('SELECT id FROM password_resets WHERE id=$1 AND user_id=$2 AND used=FALSE AND expires_at>NOW() FOR UPDATE',[reset.id,reset.user_id])).rows[0];
      if(!pr)return false;
      await c.query('UPDATE users SET password_hash=$1,updated_at=NOW() WHERE id=$2',[passwordHash,reset.user_id]);
      await c.query('UPDATE password_resets SET used=TRUE WHERE user_id=$1 AND used=FALSE',[reset.user_id]);
      await security.revokeOthers(c,reset.user_id);
      await activity.record(c,reset.user_id,'PASSWORD_RESET',security.deviceName(req.get('user-agent')));
      // Preserves the second factor even after email/password recovery.
      return true;
    });
    if(!changed)return res.status(400).json({success:false,message:'Link de recuperação inválido ou expirado.'});


    // --------------------------------------------------------
    // SUCESSO
    // --------------------------------------------------------

    console.log(
      `SENHA REDEFINIDA COM SUCESSO - USUARIO ID: ${reset.user_id}`
    );


    return res.json({

      success: true,

      message:
        'Senha redefinida com sucesso.'

    });


  } catch (error) {

    console.error(
      'ERRO AO REDEFINIR SENHA:',
      error
    );


    return res.status(500).json({

      success: false,

      message:
        'Não foi possível redefinir a senha.'

    });

  }

});


// ============================================================
// EXPORTAR ROTAS
// ============================================================

module.exports = router;
