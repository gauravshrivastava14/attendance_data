const crypto = require('crypto');
const pool = require('./db');

const MAX_FAILED_LOGINS = 10;
const LOCK_WINDOW = '15 minutes';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Hashing gives equal-length buffers, so timingSafeEqual works for any input length.
const hash = (s) => crypto.createHash('sha256').update(s).digest();

// Vercel sets x-real-ip itself. Elsewhere the header can be forged, so use the socket address.
const clientIp = (req) => (process.env.VERCEL && req.headers['x-real-ip']) || req.socket.remoteAddress || 'unknown';

// On Vercel these headers come from vercel.json, which also covers CDN-served static files.
function securityHeaders() {
  if (process.env.VERCEL) return (req, res, next) => next();
  const headers = require('../vercel.json').headers[0].headers;
  return (req, res, next) => {
    headers.forEach(({ key, value }) => res.setHeader(key, value));
    next();
  };
}

// Browsers attach saved Basic Auth logins to cross-site requests, so reject writes from other origins.
function sameOriginWrites(req, res, next) {
  const { origin, host } = req.headers;
  if (SAFE_METHODS.has(req.method) || !origin || origin === `https://${host}` || origin === `http://${host}`) return next();
  res.status(403).json({ error: 'Cross-site request blocked.' });
}

// Failures are stored in the database because serverless instances do not share memory.
async function recordFailure(ip) {
  const { rows } = await pool.query(
    `INSERT INTO login_failures AS f (ip) VALUES ($1)
     ON CONFLICT (ip) DO UPDATE SET
       failures     = CASE WHEN f.window_start < NOW() - $2::interval THEN 1 ELSE f.failures + 1 END,
       window_start = CASE WHEN f.window_start < NOW() - $2::interval THEN NOW() ELSE f.window_start END
     RETURNING failures`,
    [ip, LOCK_WINDOW]
  );
  return rows[0].failures > MAX_FAILED_LOGINS;
}

async function isLocked(ip) {
  const { rowCount } = await pool.query(
    'SELECT 1 FROM login_failures WHERE ip = $1 AND failures >= $2 AND window_start >= NOW() - $3::interval',
    [ip, MAX_FAILED_LOGINS, LOCK_WINDOW]
  );
  return rowCount > 0;
}

// HTTP Basic Auth. Optional on a local machine, mandatory on Vercel.
function requireLogin() {
  const { APP_PASSWORD, APP_USERNAME, VERCEL } = process.env;
  if (!APP_PASSWORD) {
    if (!VERCEL) return (req, res, next) => next();
    return (req, res) => res.status(503).send('APP_PASSWORD is not configured.');
  }
  const expectedUser = hash(APP_USERNAME || 'Admin');
  const expectedPass = hash(APP_PASSWORD);

  return async (req, res, next) => {
    try {
      const [scheme, encoded] = (req.headers.authorization || '').split(' ');
      if (scheme === 'Basic' && encoded) {
        const decoded = Buffer.from(encoded, 'base64').toString();
        const sep = decoded.indexOf(':');
        // Evaluate both checks so timing does not reveal which part was wrong.
        const userOk = crypto.timingSafeEqual(hash(decoded.slice(0, Math.max(sep, 0))), expectedUser);
        const passOk = crypto.timingSafeEqual(hash(decoded.slice(sep + 1)), expectedPass);
        const valid = sep >= 0 && userOk && passOk;
        const ip = clientIp(req);
        // A locked IP is refused even with the right password, so guessing gains nothing.
        const locked = valid ? await isLocked(ip) : await recordFailure(ip);
        if (locked) return res.status(429).send('Too many failed logins. Try again in 15 minutes.');
        if (valid) return next();
      }
      res.set('WWW-Authenticate', 'Basic realm="Attendance & Mess Manager"').status(401).send('Login required.');
    } catch (err) {
      next(err);
    }
  };
}

module.exports = { securityHeaders, sameOriginWrites, requireLogin };
