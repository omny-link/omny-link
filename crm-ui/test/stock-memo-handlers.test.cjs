const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const pages = {
  stock: ['stock-items.html', 'catalog/js/stock-item.js'],
  category: ['stock-categories.html', 'catalog/js/stock-category.js'],
  memo: ['memo.html', 'custmgmt/js/memo.js'],
  distribution: ['memo-distribution.html', 'custmgmt/js/memo-distribution.js']
};
const partials = [
  'memo-current-sect', 'memo-dist-current-sect', 'memo-dist-list-sect',
  'memo-list-sect', 'stock-category-list-sect', 'stock-item-current-sect',
  'stock-item-list-sect'
];

function page(t, kind) {
  const [html, controller] = pages[kind];
  const dom = new JSDOM(read(html), { url: 'https://cloud.example/', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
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
    // The category controller loads standard partials during construction.
    if (window.ractive && items) Object.keys(items).forEach(key => callback(key, items[key]));
  };
  window.$env = { server: 'https://api.example' };
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval(read('js/base.js'));
  window.eval(read(controller));
  const ractive = window.ractive;
  ractive.set('tenant', { id: 'test', strings: { stockItem: 'Stock item' }, features: {}, stockItemFields: [], partials: [] });
  ractive.set({ chars: value => (value || '').length, hash: value => value || '' });
  return {
    window, ractive, errors,
    load(name) {
      const partial = ractive.get('stdPartials').find(item => item.name === name);
      assert.ok(partial, name + ' must be a registered standard partial');
      ractive.resetPartial(name, read(partial.url.substring(1)));
    }
  };
}

test('all scoped partials parse with Ractive 0.10.14', t => {
  const p = page(t, 'memo');
  assert.equal(p.window.Ractive.VERSION, '0.10.14');
  for (const partial of partials) {
    assert.doesNotThrow(() => p.window.Ractive.parse(read('partials/' + partial + '.html')), partial);
  }
  assert.deepEqual(p.errors, []);
});

for (const [kind, collection, partial, table] of [
  ['stock', 'stockItems', 'stockItemListSect', '#stockItemsTable'],
  ['category', 'stockCategories', 'stockCategoryListSect', '#stockCategoriesTable']
]) {
  test(kind + ' rows pass their selected object to edit and delete, and preserve sort proxies', t => {
    const p = page(t, kind);
    p.ractive.set('tenant.features', { stockCategory: true, stockPricing: true });
    p.ractive.set('stockTypes', [{ name: 'type' }]);
    const items = [
      { id: '1', name: 'First', status: 'Ready', price: 2, tags: 'one', stockCategoryName: 'Category' },
      { id: '2', name: 'Second', status: 'Draft', price: 0, tags: 'two', stockCategoryName: 'Other' }
    ];
    p.ractive.set(collection, items);
    const edits = [];
    const deletes = [];
    p.ractive.edit = (...args) => edits.push(args);
    p.ractive.delete = (...args) => deletes.push(args);
    let sortEvent, sortColumn;
    p.ractive.on('sort', (event, column) => { sortEvent = event; sortColumn = column; });
    p.load(partial);
    const row = p.window.document.querySelector(table + ' tr[data-href="2"]');
    assert.ok(row);
    row.querySelectorAll('td:not(.col-actions)').forEach(cell => cell.click());
    row.querySelector('.glyphicon-pencil').click();
    row.querySelector('.glyphicon-remove').click();
    [...p.window.document.querySelectorAll(table + ' th')].find(th => th.textContent.includes('Name')).click();
    assert.equal(edits.length, row.querySelectorAll('td:not(.col-actions)').length + 1);
    edits.forEach(args => assert.deepEqual(args, [items[1]]));
    assert.deepEqual(deletes, [[items[1]]]);
    assert.equal(sortEvent.node.tagName, 'TH');
    assert.equal(sortColumn, 'name');
    assert.deepEqual(p.errors, []);
  });
}

test('stock item detail focus, blur, delete and upload buttons call instance methods', t => {
  const p = page(t, 'stock');
  const current = { id: 'item', name: 'Item' };
  p.ractive.set('current', current);
  const calls = [];
  for (const method of ['editField', 'updateField', 'delete', 'hideUpload', 'upload']) {
    p.ractive[method] = (...args) => calls.push([method, ...args]);
  }
  p.load('currentStockItemSect');
  p.load('stockItemListSect');
  const name = p.window.document.querySelector('#curName2');
  name.dispatchEvent(new p.window.FocusEvent('focus'));
  name.dispatchEvent(new p.window.FocusEvent('blur'));
  p.window.document.querySelector('#currentSect .glyphicon-remove').click();
  const buttons = p.window.document.querySelectorAll('#upload button');
  buttons[1].click();
  buttons[2].click();
  assert.deepEqual(calls, [
    ['editField', '#curName2', 'current.name'], ['updateField', '#curName2', 'current.name'],
    ['delete', current], ['hideUpload'], ['upload', 'uploadForm']
  ]);
  assert.deepEqual(p.errors, []);
});

test('memo rows pass the sorted index and memo to edit, clone and delete', t => {
  const p = page(t, 'memo');
  const items = [
    { id: '1', name: 'Zulu', owner: 'first@example.com' },
    { id: '2', name: 'Alpha', owner: 'second@example.com' }
  ];
  p.ractive.set('memos', items);
  const calls = [];
  for (const method of ['edit', 'clone', 'delete']) p.ractive[method] = (...args) => calls.push([method, ...args]);
  let sortEvent, sortColumn;
  p.ractive.on('sort', (event, column) => { sortEvent = event; sortColumn = column; });
  p.load('memoListSect');
  const row = p.window.document.querySelector('#memosTable tr[data-href="2"]');
  assert.ok(row);
  row.querySelectorAll('td:not(.col-actions)').forEach(cell => cell.click());
  row.querySelector('.glyphicon-pencil').click();
  row.querySelector('.glyphicon-duplicate').click();
  row.querySelector('.glyphicon-remove').click();
  [...p.window.document.querySelectorAll('#memosTable th')].find(th => th.textContent.includes('Name')).click();
  assert.deepEqual(calls, [
    ...Array(7).fill(['edit', 0, items[1]]), ['clone', items[1]], ['delete', items[1]]
  ]);
  assert.equal(sortEvent.node.tagName, 'TH');
  assert.equal(sortColumn, 'name');
  assert.deepEqual(p.errors, []);
});

test('memo distribution row actions and sorting retain context and indexes', t => {
  const p = page(t, 'distribution');
  const items = [
    { name: 'Zulu', links: [{ rel: 'self', href: '/1' }] },
    { name: 'Alpha', links: [{ rel: 'self', href: '/2' }] }
  ];
  p.ractive.set('memoDistributions', items);
  const calls = [];
  p.ractive.edit = (...args) => calls.push(['edit', ...args]);
  p.ractive.clone = (...args) => { calls.push(['clone', ...args]); return false; };
  p.ractive.delete = (...args) => { calls.push(['delete', ...args]); return false; };
  let sortEvent, sortColumn;
  p.ractive.on('sort', (event, column) => { sortEvent = event; sortColumn = column; });
  p.load('memoDistListSect');
  const row = [...p.window.document.querySelectorAll('#memoDistributionsTable tbody tr')]
    .find(element => element.textContent.includes('Alpha'));
  assert.ok(row);
  row.querySelector('td').click();
  row.querySelector('.glyphicon-copy').click();
  row.querySelector('.glyphicon-remove').click();
  [...p.window.document.querySelectorAll('#memoDistributionsTable th')].find(th => th.textContent.includes('Name')).click();
  assert.deepEqual(calls, [['edit', 0, items[1]], ['clone', items[1]], ['delete', items[1]]]);
  assert.equal(sortEvent.node.tagName, 'TH');
  assert.equal(sortColumn, 'name');
  assert.deepEqual(p.errors, []);
});

test('real edit methods receive the selected record from rendered rows', t => {
  for (const [kind, collection, partial, selector] of [
    ['stock', 'stockItems', 'stockItemListSect', '#stockItemsTable'],
    ['memo', 'memos', 'memoListSect', '#memosTable'],
    ['distribution', 'memoDistributions', 'memoDistListSect', '#memoDistributionsTable']
  ]) {
    const p = page(t, kind);
    const item = { id: 'item', name: 'Selected', links: [{ rel: 'self', href: '/item' }] };
    p.ractive.set(collection, [item]);
    const selections = [];
    p.ractive.select = (...args) => selections.push(args);
    p.load(partial);
    p.window.document.querySelector(selector + ' tbody tr td').click();
    assert.deepEqual(selections, [kind === 'stock' ? [item] : [0, item]]);
    assert.equal(p.ractive.get('currentIdx'), kind === 'stock' ? 0 : undefined);
    assert.deepEqual(p.errors, []);
  }
});

test('distribution clone retains existing row bubbling, while delete stops it', t => {
  const p = page(t, 'distribution');
  const item = { name: 'Distribution', links: [{ rel: 'self', href: '/item' }] };
  p.ractive.set('memoDistributions', [item]);
  const calls = [];
  p.ractive.edit = (...args) => calls.push(['edit', ...args]);
  p.ractive.clone = (...args) => { calls.push(['clone', ...args]); };
  p.ractive.delete = (...args) => { calls.push(['delete', ...args]); return false; };
  p.load('memoDistListSect');
  const row = p.window.document.querySelector('#memoDistributionsTable tbody tr');
  row.querySelector('.glyphicon-copy').click();
  row.querySelector('.glyphicon-remove').click();
  assert.deepEqual(calls, [['clone', item], ['edit', 0, item], ['delete', item]]);
  assert.deepEqual(p.errors, []);
});

test('distribution provider status renders its first data entry', t => {
  const p = page(t, 'distribution');
  const status = { State: 'Delivered' };
  let observed;
  p.ractive.set('formatObj', value => { observed = value; return 'Provider status'; });
  p.ractive.set('current', { status: 'Sent', providerRef: 'ref', providerStatus: { Data: [status] } });
  p.load('currentMemoDistSect');
  assert.equal(observed, status);
  assert.match(p.window.document.querySelector('#providerStatusSect').textContent, /Provider status/);
  assert.deepEqual(p.errors, []);
});

test('memo and distribution detail handlers preserve current and root arguments', t => {
  for (const [kind, partial] of [['memo', 'currentMemoSect'], ['distribution', 'currentMemoDistSect']]) {
    const p = page(t, kind);
    const current = { id: 'current', name: 'Current', status: 'Draft', shortContent: 'text' };
    p.ractive.set('current', current);
    const calls = [];
    for (const method of ['delete', 'clone', 'startDistribution']) p.ractive[method] = (...args) => calls.push([method, ...args]);
    p.load(partial);
    const section = p.window.document.querySelector('#currentSect');
    if (kind === 'distribution') {
      section.querySelector('.glyphicon-copy').click();
      section.querySelector('.glyphicon-send').click();
    }
    section.querySelector('.glyphicon-remove').click();
    if (kind === 'distribution') {
      assert.equal(calls[0][0], 'clone');
      assert.deepEqual(calls[0][1], p.ractive.get());
      assert.equal(calls[1][0], 'startDistribution');
      assert.deepEqual(calls[1][1], p.ractive.get());
      assert.deepEqual(calls[2], ['delete', current]);
    } else {
      assert.deepEqual(calls, [['delete', current]]);
    }
    assert.deepEqual(p.errors, []);
  }
});