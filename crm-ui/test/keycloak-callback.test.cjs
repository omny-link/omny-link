const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const adapterSource = fs.readFileSync(path.join(__dirname, '../src/js/keycloak.js'), 'utf8');
const baseSource = fs.readFileSync(path.join(__dirname, '../src/js/base.js'), 'utf8');
const config = { url: 'https://auth.example/auth', realm: 'crm', clientId: 'crm' };

function browser(href, storage, tokenResponse, options = {}) {
  const location = { href };
  location.replace = url => { location.href = url; };
  const messageListeners = new Set();
  const sessionMessages = [];
  const timers = new Map();
  let timerId = 0;
  function emitMessage(iframe, data) {
    for (const listener of [...messageListeners]) {
      listener({ origin: new URL(config.url).origin, source: iframe.contentWindow, data });
    }
  }
  const document = {
    readyState: 'complete',
    getElementsByTagName: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    createElement: () => {
      const iframe = { style: {}, setAttribute(name, value) { this[name] = value; } };
      iframe.contentWindow = {
        postMessage(message, origin) {
          sessionMessages.push({ message, origin });
          queueMicrotask(() => emitMessage(iframe,
            message === config.clientId + ' ' + options.sessionId ? 'unchanged' : 'changed'));
        }
      };
      return iframe;
    },
    body: {
      appendChild(iframe) {
        queueMicrotask(() => {
          if (iframe.title === 'keycloak-3p-check-iframe') emitMessage(iframe, 'supported');
          else if (iframe.onload) iframe.onload();
        });
      },
      removeChild() {}
    }
  };
  const window = {
    location,
    history: { state: null, replaceState: (_state, _title, url) => { location.href = url; } },
    addEventListener: (type, listener) => { if (type === 'message') messageListeners.add(listener); },
    removeEventListener: (type, listener) => { if (type === 'message') messageListeners.delete(listener); },
    Uint8Array
  };
  const requests = [];
  class XMLHttpRequest {
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader() {}
    send(body) {
      requests.push({ method: this.method, url: this.url, body });
      this.readyState = 4;
      this.status = 200;
      this.responseText = JSON.stringify(tokenResponse);
      this.onreadystatechange();
    }
  }
  const context = {
    window, location, document, localStorage: storage, XMLHttpRequest, console,
    setTimeout: options.sessionId ? (callback, delay) => {
      // The adapter's bundled Promise polyfill schedules its microtask queue at 1ms.
      if (delay === 1) {
        queueMicrotask(callback);
        return ++timerId;
      }
      timers.set(++timerId, { callback, delay });
      return timerId;
    } : setTimeout,
    clearTimeout: options.sessionId ? id => timers.delete(id) : clearTimeout,
    Uint8Array,
    atob: value => Buffer.from(value, 'base64').toString('binary')
  };
  vm.runInNewContext(adapterSource, context);
  return {
    Keycloak: context.Keycloak, location, requests, sessionMessages,
    async checkSession() {
      const scheduled = [...timers.entries()].find(([, timer]) => timer.delay === 5000);
      assert.ok(scheduled, 'a periodic session check must be scheduled');
      timers.delete(scheduled[0]);
      scheduled[1].callback();
      await new Promise(setImmediate);
    }
  };
}

function localStorage() {
  const items = new Map();
  return {
    get length() { return items.size; },
    key: index => [...items.keys()][index],
    getItem: key => items.has(key) ? items.get(key) : null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key)
  };
}

function jwt(payload) {
  return 'header.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.signature';
}

test('application initialization strips a stale issuer fragment from the redirect URI', () => {
  let ready;
  let initOptions;
  const chain = { length: 1, show() { return this; }, hide() { return this; },
    ajaxStart() { return this; }, ajaxStop() { return this; }, ajaxComplete() { return this; } };
  function $(value) {
    return value === document ? { ready: callback => { ready = callback; }, ...chain } : chain;
  }
  const document = {};
  const ractive = { set() {}, get() {}, loadStandardPartials() {}, observe() {}, on() {} };
  const location = { href: 'https://cloud.example/accounts.html?search=x#iss=old', search: '' };
  const context = {
    document, window: { location }, location, ractive, $,
    Ractive: { extend: () => function BaseRactive() {} },
    Keycloak: () => ({ init: options => { initOptions = options; return new Promise(() => {}); } }),
    I18nController: function() {}, console, setTimeout
  };
  vm.runInNewContext(baseSource, context);
  ready();
  assert.equal(initOptions.redirectUri, 'https://cloud.example/accounts.html?search=x');
  assert.equal(initOptions.onLoad, 'login-required');
});

test('Keycloak 26 issuer is removed after a valid callback and nonce remains intact', async () => {
  const storage = localStorage();
  const redirectUri = 'https://cloud.example/accounts.html?search=x';
  const first = browser(redirectUri + '#iss=stale', storage);
  const initialAdapter = new first.Keycloak(config);
  await initialAdapter.init({ checkLoginIframe: false, redirectUri });
  const authorization = new URL(initialAdapter.createLoginUrl());
  assert.equal(authorization.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(authorization.hash, '');
  const state = authorization.searchParams.get('state');
  const nonce = authorization.searchParams.get('nonce');
  assert.ok(state);
  assert.ok(nonce);

  const claims = { sub: 'user', iat: Math.floor(Date.now() / 1000) };
  const accessToken = jwt(claims);
  const refreshToken = jwt(claims);
  const idToken = jwt({ ...claims, nonce });
  const callback = redirectUri + '#state=' + state + '&session_state=session&iss=' +
    encodeURIComponent('https://auth.example/auth/realms/crm') + '&code=authorization-code';
  const second = browser(callback, storage, { access_token: accessToken, refresh_token: refreshToken, id_token: idToken });
  const callbackAdapter = new second.Keycloak(config);
  assert.equal(await callbackAdapter.init({ onLoad: 'login-required', checkLoginIframe: false, redirectUri }), true);
  assert.equal(second.location.href, redirectUri);
  assert.equal(second.requests.length, 1);
  const tokenRequest = new URLSearchParams(second.requests[0].body);
  assert.equal(tokenRequest.get('code'), 'authorization-code');
  assert.equal(tokenRequest.get('redirect_uri'), redirectUri);
  assert.equal(callbackAdapter.idTokenParsed.nonce, nonce);
  assert.equal(new URL(callbackAdapter.createLoginUrl()).searchParams.get('redirect_uri'), redirectUri);
});

test('a mismatched nonce is still rejected', async () => {
  const storage = localStorage();
  const redirectUri = 'https://cloud.example/';
  const first = browser(redirectUri, storage);
  const adapter = new first.Keycloak(config);
  await adapter.init({ checkLoginIframe: false, redirectUri });
  const authorization = new URL(adapter.createLoginUrl());
  const claims = { sub: 'user', iat: Math.floor(Date.now() / 1000) };
  const accessToken = jwt({ ...claims, nonce: authorization.searchParams.get('nonce') });
  const idToken = jwt({ ...claims, nonce: 'wrong' });
  const callback = redirectUri + '#state=' + authorization.searchParams.get('state') +
    '&iss=' + encodeURIComponent('https://auth.example/auth/realms/crm') + '&code=authorization-code';
  const second = browser(callback, storage, { access_token: accessToken, id_token: idToken });
  const callbackAdapter = new second.Keycloak(config);
  await assert.rejects(callbackAdapter.init({ onLoad: 'login-required', checkLoginIframe: false, redirectUri }));
  assert.equal(callbackAdapter.authenticated, false);
  assert.equal(new URL(second.location.href).pathname, '/auth/realms/crm/protocol/openid-connect/auth');
});

for (const [name, sessionClaims] of [
  ['Keycloak 26 sid', { sid: 'session' }],
  ['legacy session_state', { session_state: 'session' }],
  ['sid takes precedence', { sid: 'session', session_state: 'old-session' }]
]) {
  test(name + ' keeps the session iframe from triggering another login', async () => {
    const storage = localStorage();
    const redirectUri = 'https://cloud.example/accounts.html';
    const first = browser(redirectUri, storage);
    const adapter = new first.Keycloak(config);
    await adapter.init({ checkLoginIframe: false, redirectUri });
    const authorization = new URL(adapter.createLoginUrl());
    const claims = { sub: 'user', iat: Math.floor(Date.now() / 1000), ...sessionClaims };
    const tokenResponse = {
      access_token: jwt(claims), refresh_token: jwt(claims),
      id_token: jwt({ ...claims, nonce: authorization.searchParams.get('nonce') })
    };
    const callback = redirectUri + '#state=' + authorization.searchParams.get('state') +
      '&session_state=session&iss=' + encodeURIComponent(config.url + '/realms/crm') +
      '&code=authorization-code';
    const second = browser(callback, storage, tokenResponse, { sessionId: 'session' });
    const callbackAdapter = new second.Keycloak(config);
    let logoutCount = 0;
    callbackAdapter.onAuthLogout = () => { logoutCount++; };
    assert.equal(await callbackAdapter.init({ onLoad: 'login-required', redirectUri }), true);

    // Authentication succeeds first; the old adapter redirects at the next five-second check.
    await second.checkSession();
    assert.equal(second.sessionMessages[0].message, 'crm session');
    assert.equal(second.sessionMessages[0].origin, new URL(config.url).origin);
    assert.equal(callbackAdapter.sessionId, 'session');
    assert.equal(callbackAdapter.authenticated, true);
    assert.equal(logoutCount, 0);
    assert.equal(second.location.href, redirectUri);

    // Refresh uses setToken too and must retain the same session identifier.
    assert.equal(await callbackAdapter.updateToken(-1), true);
    await second.checkSession();
    assert.equal(second.requests.length, 2);
    assert.equal(new URLSearchParams(second.requests[1].body).get('grant_type'), 'refresh_token');
    assert.equal(callbackAdapter.sessionId, 'session');
    assert.equal(callbackAdapter.authenticated, true);
    assert.equal(logoutCount, 0);
    assert.equal(second.location.href, redirectUri);
  });
}