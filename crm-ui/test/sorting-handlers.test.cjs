const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const partials = path.join(__dirname, '../src/partials');
const sourceRoot = path.join(__dirname, '../src');
const ractiveSource = fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8');

function fixture(t, template) {
  const dom = new JSDOM('<div id="app"></div>', { runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  dom.window.console = { log() {}, info() {}, debug() {}, warn() {}, error() {} };
  dom.window.eval(ractiveSource);
  assert.equal(dom.window.Ractive.VERSION, '0.10.14');
  const ractive = new dom.window.Ractive({
    el: '#app', template,
    data: {
      tenant: { strings: {}, features: {} }, active: 'processes.html',
      sorted: () => '', sortedContact: () => '', sortedInstance: () => ''
    }
  });
  return { window: dom.window, ractive };
}

function registerProductionListener(window, ractive, eventName) {
  const file = eventName === 'sortContact' ? 'custmgmt/js/acct-mgmt.js'
    : eventName === 'sortInstances' ? 'workmgmt/js/processes.js' : 'js/base.js';
  const source = fs.readFileSync(path.join(sourceRoot, file), 'utf8');
  // Isolate the actual listener from unrelated page initialization and network calls.
  const pattern = new RegExp("ractive\\.on\\(\\s*'" + eventName + "'\\s*,\\s*function\\s*\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\s*\\}\\);");
  const listener = source.match(pattern);
  assert.ok(listener, `production listener ${eventName} must exist`);
  window.ractive = ractive;
  window.eval(listener[0]);
}

test('Ractive treats the old colon form as a literal event name', t => {
  const { window, ractive } = fixture(t,
    '<button on-click="sort:name">old</button><button on-click="[\'sort\',\'name\']">new</button>');
  const received = [];
  for (const name of ['sort', 'sort:name']) {
    ractive.on(name, (event, ...args) => received.push({ name, node: event.node, args }));
  }
  const [oldButton, newButton] = window.document.querySelectorAll('button');
  oldButton.click();
  newButton.click();
  assert.deepEqual(received, [
    { name: 'sort:name', node: oldButton, args: [] },
    { name: 'sort', node: newButton, args: ['name'] }
  ]);
});

// Render the actual sortable header markup from each partial, without unrelated
// page dependencies or conditional sections surrounding those headers.
const cases = [
  ['account-list-table', 'sort', ['orgCode', 'name', 'stage', 'accountType', 'owner', 'firstContact', 'lastUpdated']],
  ['order-list-table', 'sort', ['id', 'ref', 'name', 'contactName', 'date', 'dueDate', 'stage', 'stockItemName', 'price', 'invoiceRef', 'created', 'lastUpdated']],
  ['account-current-sect', 'sortContact', ['fullName', 'jobTitle', 'email', 'emailOptIn', 'phone1']],
  ['instance-list-sect', 'sortInstances', ['businessKey', 'id', 'startTime', 'endTime', 'activityId']],
  ['memo-dist-list-sect', 'sort', ['name', 'owner', 'status', 'created', 'lastUpdated']],
  ['memo-list-sect', 'sort', ['name', 'status', 'owner', 'created', 'lastUpdated']],
  ['proc-list-sect', 'sort', ['Key', 'name', 'category', 'instanceCount', 'deploymentId', 'version']],
  ['stock-category-list-sect', 'sort', ['name', 'status', 'created', 'lastUpdated']],
  ['stock-item-list-sect', 'sort', ['name', 'stockCategoryName', 'tags', 'status', 'unitPrice', 'created', 'lastUpdated']],
  ['task-list-table', 'sort', ['businessKey', 'name', 'createTime', 'dueDate', 'assignee']]
];

for (const [file, eventName, columns] of cases) {
  test(`${file} headers dispatch ${eventName} with their column and toggle on repeat`, t => {
    const source = fs.readFileSync(path.join(partials, file + '.html'), 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '');
    const headers = source.match(/<th\b[^>]*on-click="\['sort(?:Contact|Instances)?','[^']+'\]"[^>]*>[\s\S]*?<\/th>/g) || [];
    assert.equal(headers.length, columns.length);
    const { window, ractive } = fixture(t, '<table><thead><tr>' + headers.join('') + '</tr></thead></table>');
    const nodes = [...window.document.querySelectorAll('th')];
    assert.equal(nodes.length, columns.length);
    const received = [];
    const columnKey = eventName === 'sortContact' ? 'sortContactColumn'
      : eventName === 'sortInstances' ? 'sortInstanceColumn' : 'sortColumn';
    const directionKey = eventName === 'sortContact' ? 'sortContactAsc'
      : eventName === 'sortInstances' ? 'sortInstanceAsc' : 'sortAsc';
    ractive.set({ [columnKey]: 'initial', [directionKey]: false });
    registerProductionListener(window, ractive, eventName);
    ractive.on(eventName, (event, column) => {
      received.push({ node: event.node, column });
    });
    nodes.forEach((node, index) => {
      node.click();
      assert.equal(received.length, index + 1);
      assert.equal(received[index].node, node);
      assert.equal(received[index].column, columns[index]);
      assert.equal(ractive.get(columnKey), columns[index]);
      assert.equal(ractive.get(directionKey), false);
    });
    nodes.at(-1).click();
    assert.equal(received.length, columns.length + 1);
    assert.equal(received.at(-1).column, columns.at(-1));
    assert.equal(ractive.get(directionKey), true);
    nodes.at(-1).click();
    assert.equal(ractive.get(directionKey), false);
  });
}