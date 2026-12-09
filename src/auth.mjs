import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'muse_bot_session';
const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!password || !storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexDigest] = parts;
  if (!salt || !hexDigest) return false;
  try {
    const expected = Buffer.from(hexDigest, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length, SCRYPT_OPTS);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function isValidScryptHash(storedHash) {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  return parts.length === 3 && parts[0] === 'scrypt' && parts[1].length >= 16 && parts[2].length === 128;
}

export function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        map[k] = decodeURIComponent(v);
      } catch {
        map[k] = v;
      }
    }
  }
  return map;
}

export function createLoginRateLimiter({ maxFailures = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const attempts = new Map();

  function cleanup(now) {
    for (const [ip, rec] of attempts.entries()) {
      if (now - rec.firstAt > windowMs) attempts.delete(ip);
    }
  }

  return {
    check(ip, now = Date.now()) {
      cleanup(now);
      const rec = attempts.get(ip);
      if (!rec) return { allowed: true, remaining: maxFailures, retryAfterSec: 0 };
      if (now - rec.firstAt > windowMs) {
        attempts.delete(ip);
        return { allowed: true, remaining: maxFailures, retryAfterSec: 0 };
      }
      if (rec.count >= maxFailures) {
        const retryAfterSec = Math.max(1, Math.ceil((rec.firstAt + windowMs - now) / 1000));
        return { allowed: false, remaining: 0, retryAfterSec };
      }
      return { allowed: true, remaining: maxFailures - rec.count, retryAfterSec: 0 };
    },
    recordFailure(ip, now = Date.now()) {
      const rec = attempts.get(ip);
      if (!rec || now - rec.firstAt > windowMs) {
        attempts.set(ip, { count: 1, firstAt: now });
      } else {
        rec.count += 1;
      }
    },
    reset(ip) {
      attempts.delete(ip);
    },
  };
}

export function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff.trim()) {
      return xff.split(',')[0].trim();
    }
    const xri = req.headers['x-real-ip'];
    if (typeof xri === 'string' && xri.trim()) return xri.trim();
  }
  return req.socket?.remoteAddress || '127.0.0.1';
}

export function isHttpsRequest(req, trustProxy) {
  if (req.socket?.encrypted) return true;
  if (trustProxy) {
    const proto = req.headers['x-forwarded-proto'];
    if (typeof proto === 'string' && proto.split(',')[0].trim().toLowerCase() === 'https') {
      return true;
    }
  }
  return false;
}

export function verifyWriteOrigin(req, config) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const allowedHosts = new Set([host].filter(Boolean));
  if (config.publicOrigin) {
    try {
      allowedHosts.add(new URL(config.publicOrigin).host);
    } catch {}
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      return allowedHosts.has(parsed.host);
    } catch {
      return false;
    }
  }

  const referer = req.headers.referer;
  if (referer) {
    try {
      const parsed = new URL(referer);
      return allowedHosts.has(parsed.host);
    } catch {
      return false;
    }
  }

  // Non-browser API clients without Origin/Referer are only allowed if explicitly using same-host local curl/tests
  const secFetchSite = req.headers['sec-fetch-site'];
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }
  return true;
}

export function buildSessionCookie(token, config, req) {
  const cookiePath = config.basePath ? `${config.basePath}/` : '/';
  const maxAge = Math.floor(config.sessionTtlMs / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    `Path=${cookiePath}`,
    `Max-Age=${maxAge}`,
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isHttpsRequest(req, config.trustProxy)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookie(config, req) {
  const cookiePath = config.basePath ? `${config.basePath}/` : '/';
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    `Path=${cookiePath}`,
    'Max-Age=0',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (isHttpsRequest(req, config.trustProxy)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function createSessionToken() {
  return crypto.randomBytes(32).toString('hex');
}
