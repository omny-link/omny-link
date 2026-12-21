const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function page(t, kind) {
  const stock = kind === 'stock';
  const dom = new JSDOM(read(stock ? 'stock-items.html' : 'work.html'), {
    url: 'https://cloud.example/', runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  const errors = [];
  let ready;
  window.addEventListener('error', event => {
    errors.push(event.error ? event.error.stack : event.message);
    event.preventDefault();
  });
  window.console = { log() {}, info() {}, debug() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) };
  const chain = new Proxy({ length: 0 }, {
    get: (target, name) => name === 'ready' ? callback => { ready = callback; } :
      name in target ? target[name] : () => chain
  });
  window.$ = () => chain;
  window.$.each = (items, callback) => {
    if (items) Object.keys(items).forEach(key => callback(key, items[key]));
  };
  window.$env = { server: 'https://api.example' };
  window.I18nController = function() {};
  window.setTimeout = () => 0;
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval(read('js/base.js'));
  window.eval(read(stock ? 'catalog/js/stock-item.js' : 'workmgmt/js/workmgmt.js'));
  const ractive = window.ractive;
  ractive.loadStandardPartials = () => {};
  ractive.hasRole = role => role === 'allowed';
  const searches = [];
  ractive.search = value => searches.push(value);
  ready();
  const template = read('partials/' + (stock ? 'stock-item-navbar.html' : 'work-navbar.html'));
  assert.doesNotThrow(() => window.Ractive.parse(template));
  return {
    window, ractive, errors, searches,
    render() {
      ractive.resetPartial('navbar', template);
      ractive.resetPartial(stock ? 'stockItemListSect' : 'workListSect', '{{>navbar}}');
    }
  };
}

function observeFilters(page) {
  const observed = [];
  page.ractive.on('filter', (context, filter) => {
    observed.push({ node: context.node, filter: { ...filter } });
  });
  return observed;
}

test('stock status filters dispatch exact payloads and preserve interpolated strings', t => {
  const p = page(t, 'stock');
  p.ractive.set('tenant', { strings: { stockItems: 'Stock' }, features: {} });
  p.ractive.set('status', [
    { id: 'ready & "quoted" \'value\'', name: 'Ready' },
    { id: 42, name: 'Numeric' },
    { id: null, name: 'Null' },
    { name: 'Missing' }
  ]);
  p.ractive.set('stockTypes', [{ id: 'type-a', name: 'Type A' }]);
  const observed = observeFilters(p);
  p.render();
  const items = [...p.window.document.querySelectorAll('#filterMenu li')];
  const filters = items.filter(item => ['Show All', 'Ready', 'Numeric', 'Null', 'Missing'].includes(item.textContent.trim()));
  filters.forEach(item => item.click());
  assert.deepEqual(observed.map(event => event.node), filters);
  assert.deepEqual(observed.map(event => event.filter), [
    { idx: 1 },
    { idx: 2, field: 'status', value: 'ready & "quoted" \'value\'' },
    { idx: 3, field: 'status', value: '42' },
    { idx: 4, field: 'status', value: '' },
    { idx: 5, field: 'status', value: '' }
  ]);
  assert.deepEqual(p.searches, [undefined, 'ready & "quoted" \'value\'', '42', '', '']);
  assert.ok(items.some(item => item.textContent.trim() === 'Type A'));
  assert.deepEqual(p.errors, []);
});

test('work filters dispatch each original value and pass the clicked context to the base listener', t => {
  const p = page(t, 'work');
  p.ractive.set('tenant', { show: {} });
  const observed = observeFilters(p);
  p.render();
  const items = [...p.window.document.querySelectorAll('ul[role="menu"] li:not(.divider)')];
  items.forEach(item => item.click());
  assert.deepEqual(observed.map(event => event.node), items);
  assert.deepEqual(observed.map(event => event.filter), [
    { idx: 1 },
    { idx: 3, value: 'overdue' },
    { idx: 3, value: 'due' },
    { idx: 4, value: 'due<2days' },
    { idx: 5, value: 'due<7days' },
    { idx: 6, value: 'due<28days' },
    { idx: 8, value: '!deferred' },
    { idx: 9, value: 'deferred' }
  ]);
  assert.deepEqual(p.searches, [undefined, 'overdue', 'due', 'due<2days', 'due<7days', 'due<28days', '!deferred', 'deferred']);
  assert.deepEqual(p.errors, []);
});

for (const enabled of [false, true]) {
  test('work action options respect roles and feature settings: enabled=' + enabled, t => {
    const p = page(t, 'work');
    p.ractive.set('tenant', {
      show: { optional: enabled },
      workActions: [
        { name: 'Always', ref: 'always' },
        { name: 'Allowed', role: 'allowed', feature: 'optional' },
        { name: 'Denied', role: 'denied' },
        {}
      ]
    });
    p.render();
    const menus = p.window.document.querySelectorAll('ul[role="menu"]');
    assert.equal(menus.length, 2);
    const actions = [...menus[1].querySelectorAll('li:not(.divider)')].map(item => item.textContent.trim());
    assert.deepEqual(actions, enabled ? ['Always', 'Allowed'] : ['Always']);
    assert.equal(menus[1].querySelectorAll('li.divider').length, 1);
    assert.deepEqual(p.errors, []);
  });
}

for (const [kind, controls] of [
  ['stock', [['#stockItemsTableToggle', 'toggleResults'], ['.glyphicon-plus', 'add'], ['.glyphicon-refresh', 'fetch'], ['.glyphicon-cloud-upload', 'showUpload']]],
  ['work', [['#tasksTableToggle', 'toggleResults'], ['.kp-icon-envelope', 'newMessage'], ['.kp-icon-refresh', 'fetch']]]
]) {
  test(kind + ' navbar no-argument controls call instance methods', t => {
    const p = page(t, kind);
    p.ractive.set('tenant', { strings: {}, features: {}, show: {} });
    const calls = [];
    for (const [, method] of controls) p.ractive[method] = (...args) => calls.push({ method, args });
    p.render();
    for (const [selector] of controls) p.window.document.querySelector(selector).click();
    assert.deepEqual(calls, controls.map(([, method]) => ({ method, args: [] })));
    assert.deepEqual(p.errors, []);
  });
}