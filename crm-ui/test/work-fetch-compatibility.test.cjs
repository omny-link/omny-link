const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const root = path.join(__dirname, '../src');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('work fetch renders and opens a single matching task, then allows refresh', t => {
  const taskId = '131422b8-6ec3-11f0-8b6f-86ef92e797a4';
  const dom = new JSDOM(read('work.html'), {
    url: 'https://cloud.example/work.html?q=' + taskId, runScripts: 'outside-only'
  });
  t.after(() => dom.window.close());
  const { window } = dom;
  const errors = [];
  window.console = { log() {}, info() {}, debug() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) };
  window.addEventListener('error', event => {
    errors.push(event.error || event.message);
    event.preventDefault();
  });

  window.$ = selector => {
    // The test DOM has no layout, so treat its rendered rows as visible.
    const nodes = typeof selector === 'string'
      ? [...window.document.querySelectorAll(selector.replace(/:visible/g, ''))]
      : [];
    const collection = { length: nodes.length, data: key => nodes[0]?.getAttribute('data-' + key) };
    const chain = new Proxy(collection, { get: (target, key) => key in target ? target[key] : () => chain });
    return chain;
  };
  window.$.each = (items, callback) => {
    if (items) Object.keys(items).forEach(key => callback(key, items[key]));
  };
  const requests = [];
  window.$.ajax = options => { requests.push(options); };
  window.$env = { server: 'https://api.example' };
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval(read('js/string-functions.js'));
  window.eval(read('js/base.js'));
  window.eval(read('workmgmt/js/workmgmt.js'));
  const ractive = window.ractive;
  t.after(() => ractive.teardown());
  assert.equal(window.Ractive.VERSION, '0.10.14');
  assert.equal(typeof ractive.merge, 'undefined');
  ractive.getBpmServer = () => 'https://bpm.example';
  ractive.getBpmAuth = () => 'Bearer test';
  ractive.hasRole = () => false;
  ractive.showMessage = () => {};
  ractive.initiatorIcon = () => {};
  ractive.set('profile', { username: 'test-user' });
  ractive.set('searchTerm', new URL(window.location.href).searchParams.get('q'));
  ractive.resetPartial('navbar', '');
  ractive.resetPartial('workListTable', read('partials/task-list-table.html'));
  ractive.resetPartial('workListSect', read('partials/work-list-sect.html'));

  ractive.fetch();
  assert.equal(ractive.get('fetch'), true);
  assert.equal(requests[0].url, 'https://bpm.example/flowable-rest/service/query/tasks');
  assert.equal(JSON.parse(requests[0].data).candidateOrAssigned, 'test-user');
  requests[0].success({ data: [
    { id: taskId, name: 'Follow up', taskDefinitionKey: 'followUp', variables: [{ name: 'messageName', value: 'notice' }] },
    { id: 'another-task', name: 'Other', taskDefinitionKey: 'other', variables: [] }
  ] }, 'success', { status: 200 });

  const rows = window.document.querySelectorAll('#tasksTable tbody tr');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].getAttribute('data-href'), taskId);
  assert.match(rows[0].textContent, /Follow up/);
  assert.equal(ractive.get('tasks.0.msg'), 'notice');
  assert.equal(ractive.get('xTasks'), ractive.get('tasks'));
  assert.equal(ractive.get('fetch'), false);
  assert.equal(ractive.get('saveObserver'), true);
  assert.equal(requests[1].url, 'https://bpm.example/flowable-rest/service/runtime/tasks/' + taskId);

  requests[1].success({ id: taskId, name: 'Follow up' }, 'success', { status: 200 });
  assert.equal(ractive.get('current.id'), taskId);
  assert.equal(requests.length, 5); // task details, global and local variables, and form

  ractive.fetch();
  requests[5].success({ data: [] }, 'success', { status: 200 });
  assert.equal(window.document.querySelectorAll('#tasksTable tbody tr').length, 0);
  assert.equal(ractive.get('fetch'), false);
  assert.deepEqual(errors, []);
});

test('application sources do not call the removed Ractive merge API', () => {
  const sources = [
    'workmgmt/js/workmgmt.js', 'workmgmt/js/processes.js', 'catalog/js/orders.js',
    'catalog/js/stock-category.js', 'catalog/js/stock-item.js', 'custmgmt/js/memo.js',
    'custmgmt/js/memo-distribution.js', 'js/funnel.js', 'js/support.js'
  ];
  for (const source of sources) {
    assert.doesNotMatch(read(source), /\bractive\s*\.\s*merge\s*\(/, source);
  }
});