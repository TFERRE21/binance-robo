const jwt = require('jsonwebtoken');
const security = require('../services/accountSecurity');
const { getUserAccess, canOperate } = require('../services/accessPolicy');

async function authMiddleware(req, res, next) {
  let decoded;
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ success: false, message: 'Token de acesso não informado.' });
    }
    decoded = jwt.verify(authHeader.substring(7), process.env.JWT_SECRET,{algorithms:['HS256']});
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Token inválido ou expirado.' });
  }

  const id = decoded.id || decoded.userId;
  if (!id) return res.status(401).json({ success: false, message: 'Usuário não identificado.' });
  req.user = decoded;
  try {
    if(!req.sessionChecked){
      if(!await security.checkSession(decoded))return res.status(401).json({success:false,message:'Sessão encerrada ou expirada.'});
      req.sessionChecked=true;
    }
    const access = req.userAccess || await getUserAccess(id);
    req.userAccess = access;
    if (!access || access.access_state === 'INATIVA') {
      return res.status(403).json({ success: false, code: 'ACCOUNT_INACTIVE', message: 'Usuário inativo ou inexistente.' });
    }
    const url = req.originalUrl.split('?')[0];
    if (/^\/api\/(binance|panel|robot)(\/|$)/i.test(url) && !canOperate(access)) {
      return res.status(403).json({
        success: false,
        code: 'PLAN_REQUIRED',
        message: 'Teste gratuito de 72 horas encerrado. Contrate um plano ativo para continuar.',
        trialEndsAt: access.trial_ends_at
      });
    }
    return next();
  } catch (error) {
    console.error('[AUTH] Falha ao verificar acesso:', error.message);
    return res.status(503).json({ success: false, code: 'ACCESS_UNAVAILABLE', message: 'Não foi possível verificar seu acesso. Tente novamente.' });
  }
}

module.exports = authMiddleware;
