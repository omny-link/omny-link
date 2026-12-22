const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function ordersPage(t) {
  const dom = new JSDOM(read('orders.html'), {
    url: 'https://cloud.example/orders.html', runScripts: 'outside-only'
  });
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
    if (items) Object.keys(items).forEach(key => callback(key, items[key]));
  };
  window.$env = { server: 'https://api.example' };
  window.CustMgmtClient = function() {};
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval(read('js/string-functions.js'));
  window.eval(read('js/base.js'));
  window.eval(read('catalog/js/orders.js'));
  const ractive = window.ractive;
  ractive.hasRole = () => true;
  ractive.set('tenant', {
    id: 'test', features: {}, strings: { order: 'Order' }, orderFields: [],
    purchaseOrderFields: [], orderItemFields: [], partials: []
  });
  return {
    window, ractive, errors,
    load(name) {
      const partial = ractive.get('stdPartials').find(item => item.name === name);
      assert.ok(partial, name + ' must be a registered standard partial');
      ractive.resetPartial(name, read(partial.url.substring(1)));
    }
  };
}

test('order row cells and actions call instance methods with the selected order', t => {
  const page = ordersPage(t);
  const { ractive, window, errors } = page;
  ractive.set('tenant.features', {
    orderName: true, catalog: true, stockPricing: true, orderInvoiceRef: true
  });
  const order = { id: '42', ref: 'R42', name: 'First', stage: 'New', price: 10 };
  ractive.set('orders', [order, { id: '43', ref: 'R43', name: 'Second' }]);
  const edits = [];
  const deletes = [];
  ractive.edit = (...args) => edits.push(args);
  ractive.delete = value => deletes.push(value);
  page.load('orderListSect');
  page.load('orderListTable');
  const row = window.document.querySelector('#ordersTable tr[data-href="42"]');
  assert.ok(row);
  row.querySelectorAll('td:not(.col-actions)').forEach(cell => cell.click());
  row.querySelector('.glyphicon-pencil').click();
  row.querySelector('.glyphicon-remove').click();
  assert.deepEqual(errors, []);
  assert.equal(edits.length, row.querySelectorAll('td:not(.col-actions)').length + 1);
  edits.forEach(args => assert.equal(args[0], order));
  assert.equal(edits.at(-1)[1], 'po');
  assert.deepEqual(deletes, [order]);
});

test('clicking an order invokes the real edit method and selects it', t => {
  const page = ordersPage(t);
  const { ractive, window, errors } = page;
  const orders = [{ id: '1', name: 'First' }, { id: '2', name: 'Second' }];
  ractive.set('orders', orders);
  let selected;
  ractive.select = order => { selected = order; };
  page.load('orderListSect');
  page.load('orderListTable');
  window.document.querySelector('#ordersTable tr[data-href="2"] td').click();
  assert.deepEqual(errors, []);
  assert.equal(selected, orders[1]);
  assert.equal(ractive.get('currentIdx'), 1);
});

test('embedded purchase order rows pass the child order to edit', t => {
  const page = ordersPage(t);
  const { ractive, window, errors } = page;
  ractive.set('tenant.features.purchaseOrders', true);
  const child = { id: 'child-1', name: 'Purchase order' };
  ractive.set('current', { id: 'parent', orderItems: [], childOrders: [child] });
  let edited;
  ractive.edit = order => { edited = order; };
  page.load('orderListTable');
  page.load('currentOrderSect');
  const row = window.document.querySelector('#purchaseOrderSect tr[data-href="child-1"]');
  assert.ok(row);
  row.querySelector('td').click();
  assert.deepEqual(errors, []);
  assert.equal(edited, child);
});

for (const stage of [false, true]) {
  for (const catalog of [false, true]) {
    test(`order navbar filters dispatch correct context and values with stage=${stage}, catalog=${catalog}`, t => {
      const page = ordersPage(t);
      const { ractive, window, errors } = page;
      ractive.set('tenant.features', { stage, catalog });
      ractive.set('orderStages', [{ name: 'New Lead' }, { name: 'In Progress' }]);
      ractive.set('stockItems', [{ name: "Customer's item" }, { name: 'Second item' }]);
      const filters = [];
      // The base ready handler registers this listener in the application.
      ractive.on('filter', (event, filter) => {
        assert.equal(event.node.tagName, 'LI');
        filters.push({ idx: filter.idx, value: filter.value });
        ractive.filter(filter);
      });
      const searched = [];
      ractive.search = value => searched.push(value);
      page.load('orderListSect');
      page.load('navbar');
      const menu = window.document.querySelector('#filterMenu');
      assert.ok(menu);
      menu.querySelectorAll('li:not(.divider)').forEach(item => item.click());
      const date = ractive.get('daysAgo')(7);
      const expected = [
        { idx: 1, value: '' }, { idx: 2, value: 'active' }, { idx: 3, value: '!active' },
        { idx: 5, value: 'created>' + date }, { idx: 5, value: 'updated>' + date },
        { idx: 6, value: 'date>' + date }
      ];
      if (stage) expected.push({ idx: 9, value: 'stage:new_lead' }, { idx: 10, value: 'stage:in_progress' });
      if (catalog) expected.push({ idx: 9, value: "Customer's item" }, { idx: 10, value: 'Second item' });
      assert.deepEqual(errors, []);
      assert.deepEqual(filters, expected);
      assert.deepEqual(searched, expected.map(filter => filter.value));
    });
  }
}

test('navbar controls call instance methods and the sort proxy delivers its column', t => {
  const page = ordersPage(t);
  const { ractive, window, errors } = page;
  ractive.set('tenant.features.orderName', true);
  ractive.set('orders', [{ id: '1', name: 'Order' }]);
  const calls = [];
  for (const name of ['toggleResults', 'add', 'fetch']) ractive[name] = () => calls.push(name);
  let sortEvent, sortColumn;
  ractive.on('sort', (event, column) => { sortEvent = event; sortColumn = column; });
  page.load('orderListSect');
  page.load('navbar');
  page.load('orderListTable');
  const navbar = window.document.querySelector('#ordersSect .navbar-top');
  navbar.querySelector('#ordersTableToggle').click();
  navbar.querySelector('.glyphicon-plus').click();
  navbar.querySelector('.glyphicon-refresh').click();
  [...window.document.querySelectorAll('#ordersTable th')].find(th => th.textContent.includes('Name')).click();
  assert.deepEqual(errors, []);
  assert.deepEqual(calls, ['toggleResults', 'add', 'fetch']);
  assert.equal(sortEvent.node.tagName, 'TH');
  assert.equal(sortColumn, 'name');
});

test('current order and order item actions receive the right objects and indexes', t => {
  const page = ordersPage(t);
  const { ractive, window, errors } = page;
  ractive.set('tenant.features', { catalog: true, orderItems: true });
  ractive.set('tenant.orderActions', [{ ref: 'action', name: 'Start action', url: '/action' }]);
  ractive.set('tenant.orderItemFields', [{ name: 'size', type: 'text', label: 'Size', summary: true }]);
  const items = [
    { id: 'a', stockItem: { name: 'First stock' }, customFields: { size: 'small' } },
    { id: 'b', stockItem: { name: 'Second stock' }, customFields: { size: 'large' } }
  ];
  const current = { id: '42', orderItems: items };
  ractive.set('current', current);
  const deleted = [];
  const toggled = [];
  const deletedItems = [];
  const actions = [];
  ractive.delete = order => deleted.push(order);
  ractive.toggleEditOrderItem = (...args) => toggled.push(args);
  ractive.deleteOrderItem = (...args) => deletedItems.push(args);
  ractive.startCustomAction = (...args) => actions.push(args);
  ractive.resetPartial('currentOrderItemSect', '');
  page.load('currentOrderItemListSect');
  page.load('currentOrderSect');
  window.document.querySelector('#currentSect h2 > span.pull-right > .glyphicon-remove').click();
  [...window.document.querySelectorAll('#customActionMenu li')].find(li => li.textContent === 'Start action').click();
  const row = window.document.querySelectorAll('#orderItemsSect tbody tr')[2];
  row.querySelectorAll('td:not(.col-actions)').forEach(cell => {
    if (cell.textContent.trim() !== 'b') cell.click();
  });
  row.querySelector('.glyphicon-pencil').click();
  row.querySelector('.glyphicon-remove').click();
  assert.deepEqual(errors, []);
  assert.deepEqual(deleted, [current]);
  assert.equal(actions.length, 1);
  assert.deepEqual(actions[0], ['action', 'Start action', current, '/action']);
  assert.equal(toggled.length, 3);
  toggled.forEach(args => assert.deepEqual(args, [items[1], 1]));
  assert.deepEqual(deletedItems, [[items[1], 1]]);
});