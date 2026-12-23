const jwt = require('jsonwebtoken');

function auth(req, res, next) {
  const header = req.get('authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ ok: false, error: 'Sesi berakhir, silakan masuk lagi', expired: true });
  }

  try {
    req.user = jwt.verify(match[1], process.env.JWT_SECRET || 'development-secret-change-me');
    next();
  } catch (error) {
    return res.status(401).json({ ok: false, error: 'Sesi berakhir, silakan masuk lagi', expired: true });
  }
}

module.exports = auth;
