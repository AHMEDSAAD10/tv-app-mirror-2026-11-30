// P2 auth: real signup/login + sessions + per-user isolation.
//
// Runs fully in-process against a throwaway database (no live server, no
// pollution of data/cloud.db). It drives app-local/api through real request /
// response objects, so it covers the HTTP routes, the owner resolution, and
// the password hashing together.
//
//   node test-auth.js
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

const authMod = require('./app-local/auth');
const { createAuth } = authMod;
const { hashPassword, verifyPassword } = authMod;
const { createDb } = require('./app-local/db');
const { createApi } = require('./app-local/api');

let pass = 0;
let fail = 0;
function check(name, ok, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
  if (ok) pass++; else fail++;
}

// Minimal req/res doubles shaped like what api.handle() touches.
function fakeReq(method, url, opts) {
  const o = opts || {};
  const r = new Readable({ read() {} });
  r.url = url;
  r.method = method;
  r.headers = Object.assign({}, o.headers || {});
  if (o.cookie) r.headers.cookie = o.cookie;
  process.nextTick(function () {
    if (o.body != null) r.push(typeof o.body === 'string' ? o.body : JSON.stringify(o.body));
    r.push(null);
  });
  return r;
}
function fakeRes() {
  const res = { statusCode: 0, headers: {}, body: '', _done: false };
  res.setHeader = function (k, v) { res.headers[String(k).toLowerCase()] = v; };
  res.end = function (t) { res.body = t == null ? '' : String(t); res._done = true; };
  res.on = function () {}; res.once = function () {}; res.emit = function () {};
  res.removeListener = function () {};
  return res;
}
async function call(api, method, url, opts) {
  const res = fakeRes();
  const claimed = await api.handle(fakeReq(method, url, opts), res);
  let json = null;
  try { json = JSON.parse(res.body); } catch (e) { /* not json */ }
  return {
    claimed: claimed, status: res.statusCode,
    setCookie: res.headers['set-cookie'] || null, json: json, body: res.body,
  };
}
function cookieOf(setCookie) {
  if (!setCookie) return null;
  return String(setCookie).split(';')[0];
}

(async function main() {
  const tmp = path.join(os.tmpdir(), 'tv-auth-probe-' + Date.now() + '.db');
  const db = createDb({ file: tmp });
  const auth = createAuth(db, { mode: 'real' });
  const api = createApi({ db: db, auth: auth });
  const B = '/api/cloud/v1';

  try {
    // ---- password hashing (unit) -----------------------------------------
    if (typeof hashPassword === 'function' && typeof verifyPassword === 'function') {
      const h = hashPassword('correct horse');
      check('hash is scrypt-salted, not plaintext',
        /^scrypt\$/.test(h) && h.indexOf('correct horse') === -1, h.slice(0, 22) + '...');
      check('verify accepts the right password', verifyPassword('correct horse', h) === true);
      check('verify rejects the wrong password', verifyPassword('wrong', h) === false);
      check('verify rejects an absent hash', verifyPassword('x', null) === false);
    } else {
      check('auth exports hashPassword + verifyPassword', false, 'not exported yet');
    }

    // ---- signup ----------------------------------------------------------
    const s = await call(api, 'POST', B + '/auth/signup',
      { body: { username: 'alice', password: 's3cret-pass' } });
    check('signup -> 201', s.status === 201, 'status ' + s.status);
    check('signup sets a session cookie', !!cookieOf(s.setCookie), s.setCookie || 'none');
    check('signup never echoes a password or hash',
      !/password|scrypt/.test(s.body), s.body.slice(0, 90));
    const aliceCookie = cookieOf(s.setCookie);

    // ---- login -----------------------------------------------------------
    const bad = await call(api, 'POST', B + '/auth/login',
      { body: { username: 'alice', password: 'nope' } });
    check('login, wrong password -> 401', bad.status === 401, 'status ' + bad.status);
    const good = await call(api, 'POST', B + '/auth/login',
      { body: { username: 'alice', password: 's3cret-pass' } });
    check('login, right password -> 200 + cookie',
      good.status === 200 && !!cookieOf(good.setCookie), 'status ' + good.status);

    // ---- me --------------------------------------------------------------
    const me = await call(api, 'GET', B + '/auth/me', { cookie: aliceCookie });
    check('me returns the session user',
      me.status === 200 && me.json && me.json.user && me.json.user.username === 'alice',
      JSON.stringify(me.json).slice(0, 120));
    const anon = await call(api, 'GET', B + '/auth/me', {});
    check('me with no cookie (real mode) -> 401', anon.status === 401, 'status ' + anon.status);

    // ---- validation ------------------------------------------------------
    const dup = await call(api, 'POST', B + '/auth/signup',
      { body: { username: 'alice', password: 'another-pass' } });
    check('duplicate username -> 409', dup.status === 409, 'status ' + dup.status);
    const short = await call(api, 'POST', B + '/auth/signup',
      { body: { username: 'bob', password: 'x' } });
    check('short password -> 400', short.status === 400, 'status ' + short.status);
    const nouser = await call(api, 'POST', B + '/auth/signup',
      { body: { password: 'longenough1' } });
    check('missing username -> 400', nouser.status === 400, 'status ' + nouser.status);

    // ---- per-user isolation ---------------------------------------------
    const s2 = await call(api, 'POST', B + '/auth/signup',
      { body: { username: 'bob', password: 'bob-pass-123' } });
    const bobCookie = cookieOf(s2.setCookie);
    const rA = await call(api, 'POST', B + '/resources',
      { cookie: aliceCookie, body: { type: 'layout', name: 'alice-only', data: { a: 1 } } });
    check('alice creates a resource', rA.status === 201 && rA.json && rA.json.id,
      'status ' + rA.status);
    const listB = await call(api, 'GET', B + '/resources?type=layout', { cookie: bobCookie });
    check('bob sees none of alice resources',
      listB.status === 200 && listB.json && listB.json.items.length === 0,
      JSON.stringify(listB.json).slice(0, 120));
    const getB = await call(api, 'GET', B + '/resources/' + (rA.json && rA.json.id),
      { cookie: bobCookie });
    check('bob GET alice id -> 404', getB.status === 404, 'status ' + getB.status);

    // ---- logout ----------------------------------------------------------
    const lo = await call(api, 'POST', B + '/auth/logout', { cookie: aliceCookie });
    check('logout -> 200', lo.status === 200, 'status ' + lo.status);
    const after = await call(api, 'GET', B + '/auth/me', { cookie: aliceCookie });
    check('session dead after logout -> 401', after.status === 401, 'status ' + after.status);

    // ---- stub mode keeps the mirror working with no login ----------------
    const stubApi = createApi({ db: db, auth: createAuth(db, { mode: 'stub' }) });
    const stubMe = await call(stubApi, 'GET', B + '/me', {});
    check('stub mode: no cookie still resolves the local user',
      stubMe.status === 200 && stubMe.json && stubMe.json.user,
      JSON.stringify(stubMe.json).slice(0, 120));
  } catch (e) {
    check('no unexpected exception', false, e && e.stack ? e.stack.split('\n')[0] : String(e));
  } finally {
    try { db.close(); } catch (e) { /* already closed */ }
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmp + suffix); } catch (e) { /* temp */ }
    }
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
