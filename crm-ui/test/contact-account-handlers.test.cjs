const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function page(t, kind) {
  const dom = new JSDOM(read(kind === 'account' ? 'accounts.html' : 'contacts.html'), {
    url: 'https://cloud.example/', runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  window.document.querySelector('#template').textContent = '{{>testTarget}}';
  const errors = [];
  const requests = [];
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
  window.$.ajax = options => requests.push(options);
  window.$.get = () => { throw new Error('Unexpected network request'); };
  window.$env = { server: 'https://api.example' };
  window.CustMgmtClient = function() {};
  window.i18n = { getAgeString: () => 'now' };
  const runtime = kind === 'account' ? 'ractive' : 'ractive-contacts';
  assert.equal(require(runtime + '/package.json').version, kind === 'account' ? '0.10.14' : '1.0.0-build-9');
  window.eval(fs.readFileSync(require.resolve(runtime), 'utf8'));
  // The published build-9 bundle identifies itself as 1.0.0-edge.
  assert.equal(window.Ractive.VERSION, kind === 'account' ? '0.10.14' : '1.0.0-edge');
  window.eval(read('js/string-functions.js'));
  window.eval(read('js/base.js'));
  window.eval(read(kind === 'account' ? 'custmgmt/js/acct-mgmt.js' : 'custmgmt/js/contacts.js'));
  window.eval(read('js/support.js'));
  const ractive = window.ractive;
  ractive.hasRole = () => false;
  ractive.hash = () => 'avatar';
  ractive.showMessage = () => {};
  ractive.toggleSection = () => {};
  // Build-9 walks constructors when resolving references, so fixture data must
  // belong to the same realm as the browser bundle rather than Node's realm.
  const data = value => window.JSON.parse(JSON.stringify(value));
  ractive.set('tenant', data({ id: 'tenant', features: {}, strings: {}, partials: [], typeaheadControls: [] }));
  ractive.set('profile.username', 'test-user');
  return {
    window, ractive, errors, requests, data,
    render(name) { ractive.resetPartial('testTarget', read('partials/' + name + '.html')); }
  };
}

test('scoped templates parse with Ractive 0.10.14', t => {
  const p = page(t, 'account');
  assert.equal(p.window.Ractive.VERSION, '0.10.14');
  for (const name of [
    'account-current-sect', 'account-list-table', 'contact-list-table', 'contact-current-sect',
    'contact-navbar', 'contact-current-account-sect', 'contact-current-order-list-sect',
    'current-document-list-sect', 'social-modal'
  ]) assert.doesNotThrow(() => p.window.Ractive.parse(read('partials/' + name + '.html')), name);
});

test('contact templates parse with Ractive 1.0.0-build-9', t => {
  const p = page(t, 'contact');
  for (const name of [
    'contact-list-table', 'contact-current-sect', 'contact-navbar',
    'contact-current-account-sect', 'contact-current-order-list-sect',
    'current-document-list-sect', 'social-modal'
  ]) assert.doesNotThrow(() => p.window.Ractive.parse(read('partials/' + name + '.html')), name);
});

for (const kind of ['account', 'contact']) {
  test(kind + ' embedded order headers send literal sort columns', t => {
    const p = page(t, kind);
    p.ractive.set('current', p.data({ id: '42' }));
    p.ractive.set('orders', p.data([]));
    p.ractive.set('tenant.features', p.data({ orderName: true, orderDueDate: true, orderInvoiceRef: true }));
    const columns = [];
    p.ractive.on('sortOrder', (event, column) => columns.push(column));
    p.render('contact-current-order-list-sect');
    const headers = [...p.window.document.querySelectorAll('#orderSect thead th')];
    for (const label of ['Ref.', 'Name', 'Order Date', 'Due Date', 'Stage', 'Invoice Ref']) {
      const header = headers.find(th => th.textContent.trim() === label);
      assert.ok(header, label);
      header.click();
    }
    assert.deepEqual(columns, ['orderId', 'name', 'date', 'dueDate', 'stage', 'invoiceRef']);
    assert.deepEqual(p.errors, []);
  });

  test(kind + ' document add, blur save and cancel use the real support methods', t => {
    const p = page(t, kind);
    const { window, ractive, requests } = p;
    ractive.set('current', p.data({ id: '42', documents: [] }));
    p.render('current-document-list-sect');
    const add = window.document.querySelector('#documentSect .glyphicon-plus');
    // jsdom's outside-only mode does not compile inline HTML handlers automatically.
    add.onclick = new window.Function(add.getAttribute('onclick'));
    add.click();
    const name = window.document.querySelector('#docName');
    const url = window.document.querySelector('#doc');
    assert.ok(name && url);
    name.value = 'Specification';
    name.dispatchEvent(new window.Event('change', { bubbles: true }));
    url.value = 'https://example.com/spec';
    url.dispatchEvent(new window.Event('change', { bubbles: true }));
    url.focus();
    url.blur();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://api.example/tenant/' + (kind === 'account' ? 'accounts' : 'contacts') + '/42/documents');
    assert.equal(requests[0].type, 'POST');
    assert.equal(requests[0].contentType, 'application/json');
    const body = JSON.parse(requests[0].data);
    assert.equal(body.name, 'Specification');
    assert.equal(body.url, 'https://example.com/spec');
    assert.equal(body.author, 'test-user');
    assert.equal(body.entityName, 'https://api.example/' + (kind === 'account' ? 'accounts' : 'contacts') + '/42');
    requests[0].success(p.data({ created: '2026-12-21T00:00:00Z' }));
    assert.equal(ractive.get('current.documents.0.created'), '2026-12-21T00:00:00Z');
    assert.match(window.document.querySelector('#docsTable').textContent, /Specification/);
    add.click();
    assert.equal(ractive.get('current.documents').length, 2);
    const blankUrl = window.document.querySelector('#doc');
    blankUrl.focus();
    blankUrl.blur();
    assert.equal(requests.length, 1, 'blank documents must not be posted');
    window.document.querySelector('#docsTable a:not([href])').click();
    assert.equal(ractive.get('current.documents').length, 1);
    assert.equal(requests.length, 1);
    assert.deepEqual(p.errors, []);
  });

  test(kind + ' list actions pass the selected record and preserve sort proxies', t => {
    const p = page(t, kind);
    const { window, ractive } = p;
    ractive.set('tenant.features', p.data({ account: true, merge: true, stage: true, enquiryType: true }));
    const record = p.data({ id: '2', name: 'Account', fullName: 'Contact', owner: 'user', stage: 'Active' });
    ractive.set(kind === 'account' ? 'accounts' : 'contacts', window.Array.of(record));
    const calls = [];
    for (const method of ['edit', 'selectMultiple', 'mergeContacts', kind === 'account' ? 'deleteAccount' : 'delete']) {
      ractive[method] = (...args) => calls.push([method, ...args]);
    }
    ractive.hasRole = () => true;
    let sort;
    ractive.on('sort', (event, column) => { sort = [event.node.tagName, column]; });
    p.render(kind + '-list-table');
    const row = window.document.querySelector('tbody tr[data-href="2"]');
    assert.ok(row);
    const cells = [...row.querySelectorAll('td:not(.col-actions)')].filter(cell => !cell.querySelector('input'));
    cells.forEach(cell => cell.click());
    row.querySelector('input[type="checkbox"]').dispatchEvent(new window.Event('change', { bubbles: true }));
    row.querySelector('.glyphicon-transfer').click();
    row.querySelector('.glyphicon-remove').click();
    row.querySelector('.glyphicon-pencil').click();
    window.document.querySelector('thead th:nth-child(3)').click();
    assert.deepEqual(calls, [
      ...Array(cells.length).fill(['edit', record]), ['selectMultiple', record],
      ['mergeContacts', record], [kind === 'account' ? 'deleteAccount' : 'delete', record], ['edit', record]
    ]);
    assert.deepEqual(sort, ['TH', kind === 'account' ? 'name' : 'fullName']);
    assert.deepEqual(p.errors, []);
  });

  test(kind + ' row click invokes the real edit method with the selected record', t => {
    const p = page(t, kind);
    const collection = kind === 'account' ? 'accounts' : 'contacts';
    const records = p.data([
      { id: '1', name: 'First', fullName: 'First' },
      { id: '2', name: 'Second', fullName: 'Second' }
    ]);
    p.ractive.set(collection, records);
    const selections = [];
    p.ractive.select = item => selections.push(item);
    p.render(kind + '-list-table');
    p.window.document.querySelector('tr[data-href="2"] td').click();
    assert.equal(p.ractive.get('currentIdx'), 1);
    assert.equal(selections[0], records[1]);
    assert.deepEqual(p.errors, []);
  });
}

test('contact navbar dispatches instance methods and retains filter proxies', t => {
  const p = page(t, 'contact');
  const calls = [];
  for (const method of ['toggleResults', 'addContact', 'fetch']) p.ractive[method] = (...args) => calls.push([method, ...args]);
  let filter;
  p.ractive.on('filter', (event, value) => { filter = [event.node.textContent, value.idx, value.value]; });
  p.render('contact-navbar');
  const doc = p.window.document;
  doc.querySelector('#contactsTableToggle').click();
  doc.querySelector('.glyphicon-plus').click();
  doc.querySelector('.glyphicon-refresh').click();
  doc.querySelector('#filterMenu li').click();
  assert.deepEqual(calls, [['toggleResults'], ['addContact'], ['fetch']]);
  assert.deepEqual(filter, ['Show All', 1, '']);
  assert.deepEqual(p.errors, []);
});

test('contact filter proxies pass DOM event context and dynamic payload to the real listener', t => {
  const p = page(t, 'contact');
  const { window, ractive } = p;
  ractive.set('tenant.features', p.data({ stage: true, enquiryType: true }));
  ractive.set('contactStages', p.data([{ id: 'In Progress', name: 'In Progress' }]));
  ractive.set('enquiryTypes', p.data([{ id: 'New Lead', name: 'New Lead' }]));
  ractive.set('accountTypes', p.data([{ id: 'Key Account', name: 'Key Account' }]));
  ractive.daysAgo = () => '2026-12-14';
  const searches = [];
  ractive.search = value => searches.push(value);
  const events = [];
  ractive.on('filter', (event, payload) => {
    events.push({ event, payload, context: event.get() });
  });
  // The actual list embeds the same navbar twice, inside different sections.
  ractive.resetPartial('navbar', read('partials/contact-navbar.html'));
  p.render('contact-list-sect');
  assert.equal(events.length, 0, 'render must not fire a filter event');
  assert.equal(searches.length, 0, 'render must not search');
  const menus = [...window.document.querySelectorAll('[id="filterMenu"]')];
  assert.equal(menus.length, 2);
  const cases = [
    ['Show All', 1, '', null],
    ['Show Active', 2, 'active', null],
    ['Show Mine', 3, 'active owner:test-user', null],
    ['Show Mine (inactive)', 4, '!active owner:test-user', null],
    ['Recently updated', 6, 'updated>2026-12-14', null],
    ['In Progress', 8, 'stage:In_Progress', 'contactStages.0'],
    ['New Lead', 10, 'enquiry:New_Lead', 'enquiryTypes.0'],
    ['Key Account', 12, 'type:Key_Account', 'accountTypes.0']
  ];
  let clicks = 0;
  for (const menu of menus) {
    for (const [label, idx, value, contextPath] of cases) {
      const node = [...menu.querySelectorAll('li')].find(item => item.textContent.trim() === label);
      assert.ok(node, label);
      const original = new window.MouseEvent('click', { bubbles: true });
      node.dispatchEvent(original);
      const received = events.at(-1);
      assert.equal(events.length, searches.length, label + ': real listener must invoke search');
      assert.equal(events.length, ++clicks, label + ': event must fire once');
      assert.equal(received.event.node, node, label);
      assert.equal(received.event.original, original, label);
      assert.equal(received.event.event, original, label);
      // The proxy event is named "filter"; its original DOM event is the click.
      assert.equal(received.event.name, 'filter', label);
      assert.equal(received.event.original.type, 'click', label);
      assert.equal(received.event.ractive, ractive, label);
      if (contextPath) {
        assert.equal(received.context, ractive.get(contextPath), label);
      } else {
        // Build-9 materializes a fresh root object for each get().
        assert.deepEqual(received.context, ractive.get(), label);
      }
      assert.equal(received.payload.idx, idx, label);
      assert.equal(received.payload.value, value, label);
      assert.equal(searches.at(-1), value, label);
    }
  }
  assert.deepEqual(p.errors, []);
});

test('contact detail and associated account dispatch focus, blur and social methods', t => {
  const p = page(t, 'contact');
  const { window, ractive } = p;
  ractive.set('current', p.data({ id: '42', firstName: 'Jane', lastName: 'Doe', account: { name: 'Acme' } }));
  ractive.set('tenant.features', p.data({ account: true, contact: true, stage: true, socialContact: true, socialAccount: true }));
  const calls = [];
  for (const method of ['editField', 'updateField', 'initAutoComplete', 'showSocial']) {
    ractive[method] = (...args) => calls.push([method, ...args]);
  }
  ractive.resetPartial('currentContactAccountSect', read('partials/contact-current-account-sect.html'));
  p.render('contact-current-sect');
  const firstName = window.document.querySelector('#curFirstName2');
  firstName.dispatchEvent(new window.FocusEvent('focus'));
  firstName.dispatchEvent(new window.FocusEvent('blur'));
  window.document.querySelector('#curStage').dispatchEvent(new window.FocusEvent('blur'));
  const socialButtons = [...window.document.querySelectorAll('#currentSect .btn-group .glyphicon-pencil')];
  assert.equal(socialButtons.length, 6);
  socialButtons.forEach(button => button.click());
  assert.deepEqual(calls, [
    ['editField', '#curFirstName2', 'current.firstName'], ['updateField', '#curFirstName2', 'current.firstName'],
    ['initAutoComplete'],
    ...['twitter', 'linkedIn', 'facebook'].map(name => ['showSocial', name, 'current.' + name]),
    ...['twitter', 'linkedIn', 'facebook'].map(name => ['showSocial', name, 'current.account.' + name])
  ]);
  assert.deepEqual(p.errors, []);
});

test('account detail contact controls and social modal preserve arguments', t => {
  const p = page(t, 'account');
  const { window, ractive } = p;
  const current = p.data({ id: 'account-1', name: 'Acme', contacts: [{ id: 'contact-1', fullName: 'Jane Doe' }], network: { name: 'twitter', value: 'jane' } });
  const contact = current.contacts[0];
  const network = current.network;
  ractive.set('current', current);
  const calls = [];
  for (const method of ['editField', 'updateField', 'setMainContact', 'showContactSocial', 'toggleEditContact', 'deleteContact', 'submitSocial']) {
    ractive[method] = (...args) => calls.push([method, ...args]);
  }
  ractive.hasRole = () => true;
  ractive.resetPartial('socialModal', read('partials/social-modal.html'));
  p.render('account-current-sect');
  const name = window.document.querySelector('#curName2');
  name.dispatchEvent(new window.FocusEvent('focus'));
  name.dispatchEvent(new window.FocusEvent('blur'));
  const row = window.document.querySelector('#accountContactsSect tbody tr');
  row.querySelector('input[type="radio"]').dispatchEvent(new window.Event('change', { bubbles: true }));
  row.querySelector('.btn-group-social .glyphicon-pencil').click();
  row.querySelector('a[title="Edit this record"]').click();
  row.querySelector('a[title="Delete this record"]').click();
  window.document.querySelector('#submitSocialForm').click();
  assert.deepEqual(calls, [
    ['editField', '#curName2', 'current.Name'], ['updateField', '#curName2', 'current.name'],
    ['setMainContact', contact.id], ['showContactSocial', contact, 'twitter', 'currentContact.twitter'],
    ['toggleEditContact', contact], ['deleteContact', contact], ['submitSocial', network]
  ]);
  assert.deepEqual(p.errors, []);
});

test('account order action handlers receive order data and IDs', t => {
  const p = page(t, 'account');
  const { window, ractive } = p;
  const order = p.data({ id: 'order-1', localId: '1', name: 'First', orderItems: [{ id: 'item' }] });
  ractive.set('current', p.data({ id: 'account-1' }));
  ractive.set('orders', window.Array.of(order));
  ractive.set('tenant.features', p.data({ orderItems: true, feedback: true }));
  ractive.hasRole = () => true;
  const calls = [];
  for (const method of ['cloneOrder', 'deleteOrder', 'toggleOrderSubEntity', 'addOrderItems']) {
    ractive[method] = (...args) => calls.push([method, ...args]);
  }
  p.render('contact-current-order-list-sect');
  const row = window.document.querySelector('#currentOrders tbody tr');
  row.querySelector('.glyphicon-duplicate').click();
  row.querySelector('.glyphicon-th-list').click();
  row.querySelector('.glyphicon-comment').click();
  row.querySelector('.glyphicon-remove').click();
  assert.deepEqual(calls, [
    ['cloneOrder', order], ['toggleOrderSubEntity', order, 'orderItems'],
    ['toggleOrderSubEntity', order, 'feedback'], ['deleteOrder', order]
  ]);
  ractive.set('orders', p.data([{ id: 'order-2', localId: '2' }]));
  window.document.querySelector('#currentOrders tbody tr .glyphicon-th-list').click();
  assert.deepEqual(calls.at(-1), ['addOrderItems', 'order-2', true]);
  assert.deepEqual(p.errors, []);
});