const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function accountsPage() {
  const dom = new JSDOM(read('accounts.html'), {
    url: 'https://cloud.example/accounts.html', runScripts: 'outside-only'
  });
  const window = dom.window;
  const errors = [];
  const warnings = [];
  const requests = new Map();
  window.addEventListener('error', event => {
    errors.push(event.error ? event.error.stack : event.message);
    event.preventDefault();
  });
  window.console = {
    log() {}, info() {}, debug() {}, warn: (...args) => warnings.push(args.map(String).join(' ')),
    error: message => errors.push(String(message))
  };
  const chain = new Proxy({ length: 0 }, {
    get: (target, name) => name in target ? target[name] : () => chain
  });
  window.$ = () => chain;
  window.$.each = (items, callback) => {
    if (items) Object.keys(items).forEach(key => callback(key, items[key]));
  };
  window.$.map = (items, callback) => Array.from(items, callback);
  window.$.unique = items => [...new Set(items)];
  window.jQuery = window.$;
  window.$.get = (url, callback) => requests.set(url, callback);
  window.$env = { server: 'https://api.example' };
  window.CustMgmtClient = function() {};
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval(read('js/string-functions.js'));
  window.eval(read('js/base.js'));
  window.eval(read('custmgmt/js/acct-mgmt.js'));
  const ractive = window.ractive;
  // The legacy partial loader catches failures, so record them before it does.
  for (const method of ['set', 'resetPartial']) {
    const original = ractive[method];
    ractive[method] = function(...args) {
      try {
        return original.apply(this, args);
      } catch (error) {
        errors.push(error.stack);
        throw error;
      }
    };
  }
  ractive.loadStandardPartials(ractive.get('stdPartials'));
  return {
    dom, ractive, errors, warnings,
    load(name) {
      const partial = ractive.get('stdPartials').find(partial => partial.name === name);
      assert.ok(partial, name + ' must be a registered standard partial');
      requests.get(partial.url)(read(partial.url.substring(1)));
    }
  };
}

test('account details partial can load before authentication without recursion', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  page.load('accountListTable');
  page.load('accountListSect');
  page.load('currentAccountSect');
  assert.deepEqual(page.errors, []);
  assert.equal(page.warnings.some(warning => warning.includes("partial 'socialModal'")), false);
  assert.ok(page.dom.window.document.querySelector('#currentSect'));
});

test('account details render an account without an ID without mutating observer state', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  page.ractive.set('current', {});
  page.ractive.set('saveObserver', false);
  page.load('socialModal');
  page.load('currentAccountSect');
  assert.deepEqual(page.errors, []);
  assert.equal(page.ractive.get('saveObserver'), true);
});

test('fetched accounts appear after account partials load', async t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  page.ractive.get('stdPartials').forEach(partial => page.load(partial.name));
  page.ractive.set('tenant', {
    id: 'alife', features: { account: true }, strings: {}, partials: [], typeaheadControls: []
  });
  page.ractive.hasRole = () => false;
  page.ractive.cm.fetchAccounts = () => Promise.resolve({
    _embedded: { accounts: [{ id: '1', name: 'Example account' }, { id: '2', name: 'Another account' }] }
  });
  page.ractive.showSearchMatched = () => {};
  page.ractive.fetch();
  await new Promise(setImmediate);
  assert.deepEqual(page.errors, []);
  assert.equal(page.ractive.get('accounts').length, 2);
  assert.match(page.dom.window.document.querySelector('#accountsTable tbody').textContent, /Example account/,
    page.warnings.join('\n'));
});

test('URI resolution preserves observer state and does not write reactive data', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  page.ractive.set('saveObserver', true);
  const mutations = [];
  const set = page.ractive.set;
  page.ractive.set = function(...args) {
    mutations.push(args);
    return set.apply(this, args);
  };
  for (const [entity, expected] of [
    [{ id: '42' }, 'https://api.example/accounts/42'],
    [{ _links: { self: { href: '/accounts/42' } } }, 'https://api.example/accounts/42'],
    [{ links: [{ rel: 'self', href: 'https://old.example/accounts/42' }] }, 'https://api.example/accounts/42'],
    [{}, undefined]
  ]) {
    assert.equal(page.ractive.uri(entity), expected);
  }
  assert.deepEqual(mutations, []);
  assert.equal(page.ractive.get('saveObserver'), true);
});

test('account row cells and edit icon call the instance edit method with the selected account', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const ractive = page.ractive;
  const edited = [];
  ractive.edit = account => edited.push(account);
  ractive.hasRole = () => false;
  ractive.set('tenant', { features: { account: true, stage: true }, strings: {} });
  ractive.set('accounts', [{ id: '1', name: 'Example account' }, { id: '2', name: 'Other account' }]);
  page.load('accountListSect');
  page.load('accountListTable');
  const row = page.dom.window.document.querySelector('#accountsTable tbody tr');
  row.querySelectorAll('td').forEach(cell => {
    if (!cell.classList.contains('col-actions')) cell.click();
  });
  row.querySelector('a.glyphicon-pencil').click();
  assert.deepEqual(page.errors, []);
  assert.equal(edited.length, row.querySelectorAll('td').length);
  edited.forEach(account => assert.equal(account.id, row.getAttribute('data-href')));
});

test('clicking an account runs the real edit handler and selects the correct record', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const ractive = page.ractive;
  const selected = [];
  ractive.select = account => selected.push(account);
  ractive.hasRole = () => false;
  ractive.set('tenant', { features: { account: true }, strings: {} });
  ractive.set('accounts', [{ id: '1', name: 'Example account' }, { id: '2', name: 'Other account' }]);
  page.load('accountListSect');
  page.load('accountListTable');
  const row = page.dom.window.document.querySelector('#accountsTable tr[data-href="2"]');
  row.querySelector('td:nth-child(2)').click();
  assert.deepEqual(page.errors, []);
  assert.equal(ractive.get('current.id'), '2');
  assert.equal(ractive.get('currentIdx'), 1);
  assert.equal(selected.length, 1);
  assert.equal(selected[0], ractive.get('accounts.1'));
});

test('account contacts load and display all orders without embedded stock items', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const { window } = page.dom;
  const requests = [];
  window.$.ajax = options => requests.push(options);
  const ractive = page.ractive;
  ractive.hasRole = () => false;
  ractive.set('tenant', {
    id: 'alife', features: { orders: true, orderName: true }, strings: { orders: 'Orders' }, partials: []
  });
  ractive.set('current', { id: 23162, contacts: [] });
  page.load('currentAccountSect');
  page.load('currentOrderListSect');
  ractive.fetchAccountContacts();
  assert.match(requests[0].url, /\/contacts\/findByAccountId\?accountId=23162$/);
  requests[0].success([{ id: 43078, fullName: 'Example contact' }]);
  assert.match(requests[1].url, /\/orders\/findByContacts\/43078$/);
  requests[1].success(Array.from({ length: 7 }, (_, index) => ({
    id: index + 1, contactId: 43078, name: 'Order ' + (index + 1), type: 'order',
    stockItemId: 12, orderItems: index === 0 ? undefined : []
  })));
  assert.deepEqual(page.errors, []);
  assert.equal(ractive.get('orders').length, 7);
  assert.equal(window.document.querySelectorAll('#orderSect tbody > tr:not(.feedback):not(.orderItems)').length, 7);
  assert.match(window.document.querySelector('#orderSect tbody').textContent, /Order 7/);
  assert.match(window.document.querySelector('#orderSect tbody').textContent, /Example contact/);
  assert.match(window.document.querySelector('#orderSect h3 a').getAttribute('href'), /accountId=23162&q=contactId:43078/);
});

test('stock item names tolerate missing data and resolve IDs without losing distinct items', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const ractive = page.ractive;
  ractive.set('tenant', { features: { orderItems: false } });
  assert.equal(ractive.getStockItemNames({}), '');
  assert.equal(ractive.getStockItemNames({ stockItemId: 12 }), '');
  ractive.set('stockItems', [{ id: 2, name: 'Two' }, { id: 12, name: 'Twelve' }]);
  assert.equal(ractive.getStockItemNames({ stockItemId: 12 }), 'Twelve');
  assert.equal(ractive.getStockItemNames({ stockItem: { id: 2 } }), 'Two');
  ractive.set('tenant.features.orderItems', true);
  assert.equal(ractive.getStockItemNames({}), '');
  assert.equal(ractive.getStockItemNames({ orderItems: [
    { stockItemId: 12 }, { stockItemId: 2 }, { stockItemId: 12 }, { stockItemId: 999 }, {}
  ] }), 'Twelve,Two');
  assert.deepEqual(page.errors, []);
});

test('account orders preserve indexed and unindexed order items', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const { window } = page.dom;
  const requests = [];
  window.$.ajax = options => requests.push(options);
  const ractive = page.ractive;
  ractive.set('tenant', { id: 'alife', features: { orders: true, orderItems: true } });
  ractive.set('current', { id: 23162, contacts: [{ id: 43078 }] });
  ractive.fetchOrders(ractive.get('current'));
  requests[0].success([
    { id: 1, orderItems: [{ id: 'third', index: 3 }, { id: 'removed', index: 2, status: 'deleted' }, { id: 'first', index: 1 }] },
    { id: 2, orderItems: [{ id: 'unindexed' }, { id: 'indexed', index: 2 }] },
    { id: 3 }
  ]);
  assert.deepEqual(Array.from(ractive.get('orders.0.orderItems'), item => item.id), ['first', 'third']);
  assert.deepEqual(Array.from(ractive.get('orders.1.orderItems'), item => item.id), ['unindexed', 'indexed']);
  assert.equal(ractive.get('orders.2.orderItems').length, 0);
  assert.deepEqual(page.errors, []);
});

test('account changes discard stale order and contact responses and clear empty results', t => {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const { window } = page.dom;
  const requests = [];
  window.$.ajax = options => requests.push(options);
  const ractive = page.ractive;
  ractive.set('tenant', { id: 'alife', features: { orders: true } });
  ractive.set('current', { id: 1, contacts: [{ id: 10 }] });
  ractive.fetchOrders(ractive.get('current'));
  ractive.fetchAccountContacts();
  ractive.set('current', { id: 2 });
  ractive.fetchAccountContacts();
  requests[1].success([{ id: 10 }]);
  assert.equal(ractive.get('current.contacts'), undefined);
  requests[2].success([]);
  assert.equal(ractive.get('current.contactIds'), '');
  assert.equal(ractive.get('orders').length, 0);
  assert.equal(ractive.get('saveObserver'), true);
  requests[0].success([{ id: 100, contactId: 10, orderItems: [] }]);
  assert.equal(ractive.get('orders').length, 0);
  assert.equal(requests.length, 3);
  assert.deepEqual(page.errors, []);
});

function notesPage(t) {
  const page = accountsPage();
  t.after(() => page.dom.window.close());
  const { window } = page.dom;
  const ractive = page.ractive;
  window.eval(read('js/support.js'));
  window.Autolinker = { link: content => content };
  window.i18n = { getAgeString: () => 'now' };
  ractive.hash = () => 'test-avatar';
  ractive.hasRole = () => false;
  ractive.showMessage = () => {};
  ractive.toggleSection = () => {};
  ractive.set('tenant', { id: 'alife', features: {}, strings: {} });
  ractive.set('profile.username', 'test-user');
  ractive.set('saveObserver', false);
  ractive.set('current', { id: '42', owner: 'test-user', notes: [] });
  page.load('currentAccountSect');
  page.load('currentNoteListSect');
  return page;
}

test('a new account note saves on blur and displays the saved response', t => {
  const page = notesPage(t);
  const { window } = page.dom;
  const ractive = page.ractive;
  const requests = [];
  window.$.ajax = options => requests.push(options);
  ractive.addNote();
  const textarea = window.document.querySelector('#note');
  assert.ok(textarea, 'adding a note must render the input');
  textarea.value = 'A new account note';
  textarea.dispatchEvent(new window.Event('change', { bubbles: true }));
  textarea.blur();
  assert.deepEqual(page.errors, []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://api.example/alife/accounts/42/notes');
  assert.equal(requests[0].type, 'POST');
  assert.equal(requests[0].contentType, 'application/json');
  const note = JSON.parse(requests[0].data);
  assert.equal(note.content, 'A new account note');
  assert.equal(note.author, 'test-user');
  assert.equal(note.entityName, 'https://api.example/accounts/42');
  requests[0].success({ id: 'note-1', created: '2026-12-21T00:00:00Z' });
  assert.deepEqual(page.errors, []);
  assert.equal(ractive.get('current.notes.0.id'), 'note-1');
  assert.equal(ractive.get('saveObserver'), true);
  assert.equal(window.document.querySelector('#note'), null);
  assert.match(window.document.querySelector('#notesTable').textContent, /A new account note/);
});

test('a blank account note is not posted and can be cancelled', t => {
  const page = notesPage(t);
  const { window } = page.dom;
  const requests = [];
  window.$.ajax = options => requests.push(options);
  page.ractive.addNote();
  window.document.querySelector('#note').blur();
  window.document.querySelector('#notesTable a').click();
  assert.deepEqual(page.errors, []);
  assert.equal(requests.length, 0);
  assert.equal(page.ractive.get('current.notes').length, 0);
});

test('saved account note favorite and confidentiality actions post the correct changes', t => {
  const page = notesPage(t);
  const { window } = page.dom;
  const requests = [];
  window.$.ajax = options => requests.push(options);
  page.ractive.set('current.notes', [{ id: 'note-1', content: 'Saved note', created: '2026-12-21T00:00:00Z' }]);
  const buttons = window.document.querySelectorAll('#notesTable .pull-right span');
  buttons[0].click();
  buttons[1].click();
  assert.deepEqual(page.errors, []);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].url, 'https://api.example/alife/notes/note-1/favorite');
  assert.equal(requests[0].data.favorite, true);
  assert.equal(requests[1].url, 'https://api.example/alife/notes/note-1/confidential');
  assert.equal(requests[1].data.confidential, true);
});

for (const stage of [false, true]) {
  for (const enquiryType of [false, true]) {
    test('navbar filters fire with stage=' + stage + ', enquiryType=' + enquiryType, t => {
      const page = accountsPage();
      t.after(() => page.dom.window.close());
      const ractive = page.ractive;
      ractive.set('tenant', { features: { stage, enquiryType }, strings: {} });
      ractive.set('profile.username', 'test-user');
      ractive.set('accountStages', [{ id: 'Qualified Lead', name: 'Qualified' }]);
      ractive.set('enquiryTypes', [{ id: 'New Business', name: 'Enquiry' }]);
      ractive.set('accountTypes', [{ id: 'Key Account', name: 'Account type' }]);
      const filters = [];
      ractive.on('filter', (event, filter) => {
        assert.equal(event.node.tagName, 'LI');
        filters.push({ idx: filter.idx, value: filter.value });
      });
      page.load('accountListSect');
      page.load('navbar');
      assert.deepEqual(page.errors, []);
      const menu = page.dom.window.document.querySelector('#filterMenu');
      assert.ok(menu, 'navbar must render its filter menu');
      menu.querySelectorAll('li:not(.divider)').forEach(item => item.click());
      const expected = [
        { idx: 1, value: '' },
        { idx: 2, value: 'active' },
        { idx: 3, value: 'active owner:test-user' },
        { idx: 4, value: '!active owner:test-user' },
        { idx: 6, value: 'updated>' + ractive.get('daysAgo')(7) }
      ];
      if (stage) expected.push({ idx: 8, value: 'stage:Qualified_Lead' });
      if (enquiryType) expected.push({ idx: 9, value: 'enquiry:New_Business' });
      expected.push({ idx: 10, value: 'type:Key_Account' });
      assert.deepEqual(filters, expected);
    });
  }
}