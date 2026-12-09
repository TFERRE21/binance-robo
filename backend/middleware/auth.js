const jwt = require('jsonwebtoken');

async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Token de acesso não informado.'
      });
    }

    const token = authHeader.substring(7);

    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET
    );

    req.user = decoded;

    const id=decoded.id||decoded.userId;
    const url=req.originalUrl.split('?')[0];
    if(/^\/api\/(binance|panel|robot)(\/|$)/.test(url)){
      const db=require('../services/db');
      const result=await db.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.active=true AND (u.created_at > NOW()-INTERVAL '72 hours' OR EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id=u.id AND s.status='ACTIVE' AND COALESCE(s.payment_provider,'') <> 'TRIAL' AND (s.expires_at IS NULL OR s.expires_at>NOW())))`,[id]);
      if(!result.rows.length)return res.status(403).json({success:false,code:'PLAN_REQUIRED',message:'Teste gratuito encerrado. Contrate um plano ativo para continuar.'});
    }
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Token inválido ou expirado.'
    });
  }
}

module.exports = authMiddleware;
