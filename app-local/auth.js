// app-local/auth.js — local identity.
//
// P0 shipped a stub: one local owner, no credentials, so the mirror could run
// offline with no login screen. P2 fills in the inside of the same shape —
// real signup/login, scrypt password hashing, expiring sessions — while every
// caller stays the same and every query already filters by owner_id.
//
// Two modes (CLOUD_AUTH env, default `stub`):
//   * stub — a request with no session cookie resolves to the single local
//     owner, so the mirrored UI keeps working with no login. (default)
//   * real — identity comes only from a valid session cookie; no cookie means
//     no owner (the API answers 401). This is the cloud behaviour.
'use strict';

const crypto = require('crypto');

const COOKIE = 'cloud_session';
const LOCAL_USERNAME = process.env.CLOUD_LOCAL_USER || 'local';
const MIN_PASSWORD = 8;
const MODE = (process.env.CLOUD_AUTH || 'stub').toLowerCase() === 'real' ? 'real' : 'stub';
const USERNAME_RE = /^[A-Za-z0-9._-]{3,32}$/;

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// scrypt via node:crypto — no dependency, no plaintext, salted per user.
// Stored form: "scrypt$<salt-hex>$<derived-key-hex>".
function hashPassword(password, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const dk = crypto.scryptSync(String(password), s, 64).toString('hex');
  return 'scrypt$' + s + '$' + dk;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  let expected;
  try { expected = Buffer.from(parts[2], 'hex'); } catch { return false; }
  if (!expected.length) return false;
  const actual = crypto.scryptSync(String(password), parts[1], expected.length);
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function authError(status, message) {
  return Object.assign(new Error(message), { status });
}

function sessionCookie(session) {
  const maxAge = Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000));
  return COOKIE + '=' + encodeURIComponent(session.token) +
    '; Path=/; Max-Age=' + maxAge + '; HttpOnly; SameSite=Lax';
}
function clearSessionCookie() {
  return COOKIE + '=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax';
}

function createAuth(db, options) {
  const opts = options || {};
  const mode = (opts.mode || MODE) === 'real' ? 'real' : 'stub';

  // One local owner, created on first boot. No identity is copied from any
  // external account: this user is ours, and its id is the owner_id used by
  // every row it creates in stub mode.
  const localUser = db.users.ensure({ username: LOCAL_USERNAME });

  function publicUser(u) {
    return { id: u.id, username: u.username, email: u.email || null, createdAt: u.createdAt };
  }

  return {
    mode: mode,
    cookieName: COOKIE,
    localUser: publicUser(localUser),

    // Returns the user that owns this request. A valid session cookie always
    // wins. Without one, stub mode falls back to the single local owner (the
    // mirror needs no login); real mode returns null.
    resolve(req) {
      const token = parseCookies(req.headers && req.headers.cookie)[COOKIE];
      const fromSession = token ? db.sessions.resolve(token) : null;
      if (fromSession) return fromSession;
      return mode === 'stub' ? localUser : null;
    },

    // Real signup: validates, hashes, creates the owner and a session.
    signup(input) {
      const body = input || {};
      const username = String(body.username || '').trim();
      const password = String(body.password || '');
      const email = body.email == null ? null : String(body.email).trim() || null;
      if (!username) throw authError(400, 'username is required');
      if (!USERNAME_RE.test(username)) {
        throw authError(400, 'username must be 3-32 chars: letters, digits, dot, underscore, hyphen');
      }
      if (password.length < MIN_PASSWORD) {
        throw authError(400, 'password must be at least ' + MIN_PASSWORD + ' characters');
      }
      if (db.users.byUsername(username)) throw authError(409, 'username already taken');
      const user = db.users.create({
        username: username, email: email, passwordHash: hashPassword(password),
      });
      const session = db.sessions.create(user.id);
      return { user: publicUser(user), session: session };
    },

    // Real login: password must verify. Returns null on any mismatch so the
    // caller cannot tell "no such user" from "wrong password".
    login(username, password) {
      const name = String(username || '').trim();
      const user = name ? db.users.byUsername(name) : null;
      if (!user) return null;
      if (!verifyPassword(String(password || ''), db.users.passwordHash(user.id))) return null;
      const session = db.sessions.create(user.id);
      return { user: publicUser(user), session: session };
    },

    logout(token) {
      if (token) db.sessions.destroy(token);
    },

    cookieHeader: sessionCookie,
    clearCookieHeader: clearSessionCookie,
    parseCookies: parseCookies,
  };
}

module.exports = {
  createAuth, parseCookies, hashPassword, verifyPassword,
  COOKIE, LOCAL_USERNAME, MIN_PASSWORD,
};
