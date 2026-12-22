const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const partials = [
  'account-navbar', 'stock-category-navbar', 'memo-dist-navbar', 'memo-navbar',
  'image-current-sect', 'status-current-sect', 'status-table', 'stock-category-current-sect',
  'profile-area', 'support-bar', 'sidebar', 'account-list-sect', 'contact-list-sect'
];
const pages = {
  account: ['accounts.html', 'custmgmt/js/acct-mgmt.js'],
  contact: ['contacts.html', 'custmgmt/js/contacts.js'],
  category: ['stock-categories.html', 'catalog/js/stock-category.js'],
  stock: ['stock-items.html', 'catalog/js/stock-item.js'],
  memo: ['memo.html', 'custmgmt/js/memo.js'],
  distribution: ['memo-distribution.html', 'custmgmt/js/memo-distribution.js'],
  status: ['status.html', 'js/status.js']
};

function page(t, kind) {
  const [html, controller] = pages[kind];
  const dom = new JSDOM(read(html), { url: 'https://cloud.example/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.document.querySelector('#template').textContent = '{{>testTarget}}';
  const errors = [];
  window.addEventListener('error', event => {
    errors.push(event.error ? event.error.stack : event.message);
    event.preventDefault();
  });
  window.console = { log() {}, info() {}, debug() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) };
  const chain = new Proxy({ length: 0 }, {
    get: (target, name) => name in target ? target[name] : () => chain
  });
  window.$ = () => chain;
  window.$.each = (items, callback) => {
    if (window.ractive && items) Object.keys(items).forEach(key => callback(key, items[key]));
  };
  window.$env = { server: 'https://api.example' };
  window.CustMgmtClient = function() {};
  window.i18n = { getAgeString: () => 'now', getDurationString: () => 'now' };
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval(read('js/base.js'));
  window.eval(read(controller));
  window.eval(read('js/support.js'));
  const ractive = window.ractive;
  ractive.hasRole = () => true;
  ractive.set('tenant', { id: 'tenant', features: { supportBar: true }, strings: {}, show: {}, partials: [], toolbar: [] });
  ractive.set('profile', { username: 'test-user' });
  return {
    window, ractive, errors,
    render(name) { ractive.resetPartial('testTarget', read('partials/' + name + '.html')); },
    spy(methods) {
      const calls = [];
      for (const method of methods) {
        assert.equal(typeof ractive[method], 'function', kind + ' must define ' + method);
        ractive[method] = (...args) => calls.push([method, ...args]);
      }
      return calls;
    }
  };
}

test('all requested complete partials parse with Ractive 0.10.14', t => {
  const p = page(t, 'account');
  assert.equal(p.window.Ractive.VERSION, '0.10.14');
  for (const name of partials) {
    assert.doesNotThrow(() => p.window.Ractive.parse(read('partials/' + name + '.html')), name);
  }
  assert.deepEqual(p.errors, []);
});

for (const [kind, partial, toggle] of [
  ['account', 'account-navbar', '#contactsTableToggle'],
  ['category', 'stock-category-navbar', '#stockCategoriesTableToggle'],
  ['memo', 'memo-navbar', '#memosTableToggle'],
  ['distribution', 'memo-dist-navbar', '#memoDistributionsTableToggle']
]) {
  test(kind + ' navbar invokes its verified no-argument methods', t => {
    const p = page(t, kind);
    const calls = p.spy(['toggleResults', 'add', 'fetch']);
    p.render(partial);
    for (const selector of [toggle, '.glyphicon-plus', '.glyphicon-refresh']) {
      const node = p.window.document.querySelector(selector);
      assert.ok(node, selector);
      node.click();
    }
    assert.deepEqual(calls, [['toggleResults'], ['add'], ['fetch']]);
    assert.deepEqual(p.errors, []);
  });
}

test('memo searches preserve no arguments and literal search terms', t => {
  const p = page(t, 'memo');
  const calls = p.spy(['search']);
  p.render('memo-navbar');
  [...p.window.document.querySelectorAll('#filterMenu li')]
    .filter(node => node.hasAttribute('on-click') || ['Show All', 'Draft', 'Pending Review', 'Published'].includes(node.textContent.trim()))
    .forEach(node => node.click());
  assert.deepEqual(calls, [['search'], ['search', 'status:draft'], ['search', 'status:review'], ['search', 'status:published']]);
  assert.deepEqual(p.errors, []);
});

for (const kind of ['stock', 'category']) {
  test(kind + ' image controls preserve current and indexed image arguments', t => {
    const p = page(t, kind);
    const image = { url: 'https://example.com/image.png', main: false };
    const current = { name: 'Selected', images: [image] };
    p.ractive.set('current', current);
    p.ractive.set({ formatAge: () => '', formatDateTime: () => '', gravatar: () => '', matchRole: () => true });
    const calls = p.spy(['addImage', 'saveNewImage', 'saveImage', 'deleteImage']);
    p.render('image-current-sect');
    const doc = p.window.document;
    doc.querySelector('#imageSect .glyphicon-plus').click();
    doc.querySelector('#image').dispatchEvent(new p.window.FocusEvent('blur'));
    doc.querySelector('#imagesTable input[type=checkbox]').dispatchEvent(new p.window.Event('change', { bubbles: true }));
    doc.querySelector('#imagesTable .glyphicon-remove').click();
    assert.deepEqual(calls, [['addImage', current], ['saveNewImage'], ['saveImage', image], ['deleteImage', image]]);
    assert.deepEqual(p.errors, []);
  });
}

test('stock category detail focus and blur pass field selectors and paths', t => {
  const p = page(t, 'category');
  p.ractive.set('current', { id: 'category-1', name: 'Category' });
  const calls = p.spy(['editField', 'updateField']);
  p.render('stock-category-current-sect');
  const node = p.window.document.querySelector('#curName2');
  node.dispatchEvent(new p.window.FocusEvent('focus'));
  node.dispatchEvent(new p.window.FocusEvent('blur'));
  assert.deepEqual(calls, [['editField', '#curName2', 'current.name'], ['updateField', '#curName2', 'current.name']]);
  assert.deepEqual(p.errors, []);
});

test('status actions pass booleans, CSV resource names and selected deployment objects', t => {
  const p = page(t, 'status');
  const template = { name: 'Template', ref: 'ref', status: 'false' };
  const process = { name: 'Process', url: '/test.bpmn', status: 'false' };
  p.ractive.set('current', { name: 'Tenant', bot: { valid: false }, templates: [template], processes: [process], features: {} });
  const calls = p.spy(['createBot', 'download', 'deployTemplate', 'deployProcess']);
  p.ractive.resetPartial('statusTable', read('partials/status-table.html'));
  p.render('status-current-sect');
  const doc = p.window.document;
  doc.querySelector('#curBotCreate').click();
  p.ractive.set('current.bot.apiKey', 'existing');
  doc.querySelector('#curBotCreate').click();
  doc.querySelectorAll('#backupsSect .glyphicon-cloud-download').forEach(node => node.click());
  doc.querySelector('[title="Create a stub of the template"]').click();
  doc.querySelector('[title="(Re)Deploy the process"]').click();
  assert.deepEqual(calls, [
    ['createBot', false], ['createBot', true],
    ...['accounts', 'contacts', 'orders', 'stock-items', 'stock-categories', 'tasks'].map(name => ['download', name]),
    ['deployTemplate', template], ['deployProcess', process]
  ]);
  assert.equal(typeof p.ractive.editField, 'undefined');
  assert.equal(typeof p.ractive.updateField, 'undefined');
  assert.deepEqual(p.errors, []);
});

test('shared profile, sidebar and support controls use inherited and support methods', t => {
  const p = page(t, 'account');
  const calls = p.spy(['logout', 'showHelp', 'toggleSidebar', 'takeScreenshot', 'submit']);
  p.render('profile-area');
  p.window.document.querySelector('.logout').click();
  p.window.document.querySelector('.glyphicon-question-sign').click();
  p.render('sidebar');
  p.window.document.querySelector('.menu-burger').click();
  p.window.document.querySelector('.toolbar .glyphicon-menu-hamburger').click();
  p.render('support-bar');
  p.window.document.querySelector('.support-bar').click();
  p.window.document.querySelector('#ticketModal .btn-primary').click();
  assert.deepEqual(calls, [['logout'], ['showHelp'], ['toggleSidebar'], ['toggleSidebar'], ['takeScreenshot'], ['submit']]);
  assert.deepEqual(p.errors, []);
});

for (const kind of ['account', 'contact']) {
  test(kind + ' import controls invoke the corresponding controller methods', t => {
    const p = page(t, kind);
    p.ractive.set('matchRole', () => true);
    const calls = p.spy(['pasteImport', 'pasteInit']);
    p.render(kind + '-list-sect');
    p.window.document.querySelector('#pasteSect .glyphicon-import').click();
    if (kind === 'contact') p.window.document.querySelector('#contactsSect .glyphicon-cloud-upload').click();
    assert.deepEqual(calls, kind === 'contact' ? [['pasteImport'], ['pasteInit']] : [['pasteImport']]);
    assert.deepEqual(p.errors, []);
  });
}

test('legacy category filter proxy and inline global remain unchanged', () => {
  const template = read('partials/stock-category-navbar.html');
  assert.match(template, /on-click="filter:\{idx:1\}"/);
  assert.match(template, /onclick="ractive\.search\(/);
});