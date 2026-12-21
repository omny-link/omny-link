const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { JSDOM } = require('jsdom');

const partialDir = path.join(__dirname, '../src/partials');
const read = name => fs.readFileSync(path.join(partialDir, name + '.html'), 'utf8');
const names = [
  ...fs.readdirSync(partialDir).filter(name => /^proc-.*\.html$/.test(name)).map(name => name.slice(0, -5)),
  'instance-list-sect', 'task-list-sect', 'task-list-table',
  'work-current-sect', 'work-list-sect', 'work-navbar'
];

function fixture(t, template, data = {}, partials = {}) {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://example.test/work.html', runScripts: 'outside-only' });
  t.after(() => dom.window.close());
  const { window } = dom;
  const errors = [];
  window.addEventListener('error', event => {
    errors.push(event.error || event.message);
    event.preventDefault();
  });
  window.console = { log() {}, info() {}, debug() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) };
  window.eval(fs.readFileSync(require.resolve('ractive/ractive.js'), 'utf8'));
  window.eval('String.prototype.toLabel = function() { return String(this); }; Array.findBy = function(k, v, a) { return a.find(x => x[k] === v); };');
  const calls = [];
  const ractive = new window.Ractive({ el: '#app', template, data, partials });
  t.after(() => ractive.teardown());
  function spy(...methods) {
    methods.forEach(method => { ractive[method] = (...args) => calls.push({ method, args }); });
  }
  function click(selector) {
    const node = window.document.querySelector(selector);
    assert.ok(node, 'missing ' + selector);
    node.click();
    return node;
  }
  function dispatch(node, type) {
    node.dispatchEvent(new window.Event(type, { bubbles: true }));
  }
  return { window, ractive, calls, errors, spy, click, dispatch };
}

const emptyPartials = { navbar: '', profileArea: '', designerSect: '', userForm: '', workListTable: '', taskListTable: '', instanceListSect: '' };
const sort = array => array || [];

test('all scoped partials parse using Ractive 0.10.14', t => {
  const p = fixture(t, '');
  assert.equal(p.window.Ractive.VERSION, '0.10.14');
  for (const name of names) assert.doesNotThrow(() => p.window.Ractive.parse(read(name)), name);
});

test('process list dispatches selection, both delete branches, upload and sort proxy', t => {
  const definitions = [
    { id: 'one', key: 'first', name: 'First', deploymentId: 'bundle', version: 1 },
    { id: 'two', key: 'second', name: 'Second', version: 2 }
  ];
  const p = fixture(t, read('proc-list-sect'), {
    tenant: { id: 'tenant' }, definitions, sort, sortColumn: 'name', sortAsc: true,
    sorted: () => '', matchSearch: () => true, searchMatched: 2, bpmnUrl: 'https://example.test/model'
  }, emptyPartials);
  p.spy('select', 'delete', 'upload', 'uploadFromUrl', 'addStarterDeploymentResource');
  const sortEvents = [];
  p.ractive.on('sort', (context, column) => sortEvents.push({ node: context.node, column }));
  const rows = p.window.document.querySelectorAll('#definitionsTable tbody tr');
  rows[0].querySelector('td').click();
  rows[0].querySelector('.kp-icon-remove').click();
  rows[1].querySelector('.kp-icon-remove').click();
  p.click('#bpmnModelMenu li:nth-child(2)');
  const upload = p.window.document.querySelector('#resourceFile');
  p.dispatch(upload, 'change');
  const url = p.window.document.querySelector('#resourceUrl');
  p.dispatch(url, 'change');
  const heading = p.click('#definitionsTable th:nth-child(3)');
  assert.deepEqual(p.calls, [
    { method: 'select', args: [definitions[0]] },
    { method: 'delete', args: ['bundle'] },
    { method: 'delete', args: ['two'] },
    { method: 'addStarterDeploymentResource', args: ['starter-process-in-pool'] },
    { method: 'upload', args: ['uploadForm'] },
    { method: 'uploadFromUrl', args: ['https://example.test/model'] }
  ]);
  assert.equal(sortEvents.length, 1);
  assert.equal(sortEvents[0].node, heading);
  assert.equal(sortEvents[0].column, 'name');
  assert.deepEqual(p.errors, []);
});

test('process navigation and designer call instance methods with original arguments', t => {
  const proc = { processText: 'BPMN' };
  const p = fixture(t, read('proc-navbar') + read('proc-designer-sect'), { tenant: { id: 'demo' }, proc });
  p.spy('toggleResults', 'addProcess', 'fetch', 'search', 'define', 'collapseDesigner', 'deployForm');
  p.click('#definitionsTableToggle');
  p.click('.kp-icon-plus');
  p.click('.kp-icon-refresh');
  p.click('#filterMenu li:nth-child(2)');
  p.dispatch(p.window.document.querySelector('#curprocProcessText'), 'blur');
  p.click('#designer button.btn-primary');
  assert.deepEqual(p.calls, [
    { method: 'toggleResults', args: [] }, { method: 'addProcess', args: [] },
    { method: 'fetch', args: [] }, { method: 'search', args: ['version:latest'] },
    { method: 'define', args: [proc] }, { method: 'deployForm', args: ['procForm'] }
  ]);
  assert.deepEqual(p.errors, []);
});

test('process editor blur reads the edited node rather than a data event', t => {
  const bpmn = { marker: 'definitions' };
  const p = fixture(t, read('proc-current-sect'), {
    current: { key: 'process-key', name: 'Old name', bpmn }, bpmnUndoStack: [],
    hasRole: () => true, event: { node: { innerText: 'wrong node' } }
  }, emptyPartials);
  p.spy('updateBpmnObject');
  const title = p.window.document.querySelector('#currentSect h2 > span[contenteditable]');
  title.innerText = 'New process name';
  p.dispatch(title, 'blur');
  const category = p.window.document.querySelector('td[contenteditable]');
  category.innerText = 'urn:new-category';
  p.dispatch(category, 'blur');
  assert.deepEqual(p.calls, [
    { method: 'updateBpmnObject', args: ['process-key', 'name', 'New process name'] },
    { method: 'updateBpmnObject', args: [bpmn, 'targetNamespace', 'urn:new-category'] }
  ]);
  assert.deepEqual(p.errors, []);
});

test('process editor toolbar and property controls invoke instance methods', t => {
  const p = fixture(t, read('proc-current-sect') + read('proc-property-sect'), {
    current: { key: 'key', name: 'Process', dataObjects: [{ id: 'object-1', name: 'Object' }] },
    bpmnUndoStack: [], hasRole: () => true, showDetails: true
  }, emptyPartials);
  p.spy('toggleDebug', 'toggleDetails', 'addProcessObject', 'showPropertySect', 'hidePropertySect');
  p.click('.kp-icon-bug');
  p.click('#currentSect h2 .kp-icon-eye-blocked');
  p.click('#currentSect th .kp-icon-plus');
  p.click('#propertySectMin');
  p.click('#propertySect .close');
  assert.deepEqual(p.calls, [
    { method: 'toggleDebug', args: [] }, { method: 'toggleDetails', args: [] },
    { method: 'addProcessObject', args: ['dataObject'] },
    { method: 'showPropertySect', args: [] }, { method: 'hidePropertySect', args: [] }
  ]);
  assert.deepEqual(p.errors, []);
});

test('process editor change and blur directives read the live event node', t => {
  const source = read('proc-current-sect');
  function directive(pattern) {
    const match = source.match(pattern);
    assert.ok(match, 'missing editor directive ' + pattern);
    return match[0];
  }
  // Use the actual directives on minimal elements so all conditional editor branches are reachable.
  const subType = directive(/on-change="@this\.updateBpmnObject\(selectedBpmnObject\.element, 'subType', @context\.node\.value, @context\.node\.getAttribute\('data-throw'\)\)"/);
  const conditional = directive(/on-change="@this\.setConditional\(selectedBpmnObject\.element, @context\.node\.checked\)"/);
  const condition = directive(/on-blur="@this\.updateCondition\(selectedBpmnObject\.element, @context\.node\.innerHTML\)"/);
  const element = { id: 'flow' };
  const p = fixture(t, `<select id="subtype" data-throw="true" ${subType}><option value="signal">Signal</option></select>
    <input id="conditional" type="checkbox" ${conditional}><pre id="condition" contenteditable ${condition}></pre>`, {
    selectedBpmnObject: { element }, event: { node: { value: 'wrong', checked: false, innerHTML: 'wrong' } }
  });
  p.spy('updateBpmnObject', 'setConditional', 'updateCondition');
  p.dispatch(p.window.document.querySelector('#subtype'), 'change');
  p.click('#conditional');
  const editor = p.window.document.querySelector('#condition');
  editor.innerHTML = '<b>approved</b>';
  p.dispatch(editor, 'blur');
  assert.deepEqual(p.calls, [
    { method: 'updateBpmnObject', args: [element, 'subType', 'signal', 'true'] },
    { method: 'setConditional', args: [element, true] },
    { method: 'updateCondition', args: [element, '<b>approved</b>'] }
  ]);
  assert.deepEqual(p.errors, []);
});

test('instance actions retain row identity and index, and sorting uses the proxy context', t => {
  const instance = { id: 'instance-1', businessKey: 'Case', auditTrail: [], processVariableNames: [] };
  const p = fixture(t, read('instance-list-sect'), {
    active: 'processes.html', current: { id: 'definition', instances: [instance] },
    definitions: [{ id: 'definition', instanceCount: 1 }], sort, sortInstanceColumn: 'startTime',
    sorted: () => '', sortedInstance: () => '', hasRole: () => false, formatDateTime: () => '', tenant: { strings: {} }
  });
  p.spy('deleteSelectedInstances', 'toggleAuditTrail', 'deleteInstance');
  const events = [];
  p.ractive.on('sortInstances', (context, column) => events.push({ node: context.node, column }));
  p.click('[title="Delete selected instances"]');
  p.click('#instancesTable .kp-icon-eye-blocked');
  p.click('#instancesTable tbody .kp-icon-remove');
  const heading = p.click('#instancesTable th');
  assert.deepEqual(p.calls, [
    { method: 'deleteSelectedInstances', args: [] },
    { method: 'toggleAuditTrail', args: [instance, 0] },
    { method: 'deleteInstance', args: [instance, 0] }
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].node, heading);
  assert.equal(events[0].column, 'businessKey');
  assert.deepEqual(p.errors, []);
});

test('task rows call edit with task data and retain sort event proxies', t => {
  const task = { id: 'task-1', name: 'Follow up', businessKey: 'Case', variables: {} };
  const p = fixture(t, read('task-list-table'), {
    xTasks: [task], sort, sorted: () => '', matchPage: () => true, matchSearch: () => true,
    renderPriority: () => '', formatDate: () => '', searchMatched: 1
  });
  p.spy('edit');
  const events = [];
  p.ractive.on('sort', (context, column) => events.push({ node: context.node, column }));
  p.click('#tasksTable tbody td');
  p.click('#tasksTable .kp-icon-pencil');
  const heading = p.click('#tasksTable th:nth-child(3)');
  assert.deepEqual(p.calls, [{ method: 'edit', args: [task] }, { method: 'edit', args: [task] }]);
  assert.equal(events[0].node, heading);
  assert.equal(events[0].column, 'name');
  assert.deepEqual(p.errors, []);
});

for (const contact of [true, false]) {
  test('task refresh preserves the data localId helper for ' + (contact ? 'contact' : 'account'), t => {
    const current = { id: 'entity' };
    const p = fixture(t, read('task-list-sect'), {
      current, alerts: {}, matchPage: () => contact, localId: value => 'local-' + value.id
    }, emptyPartials);
    p.spy('fetchTasks');
    p.click('[title="Refresh task list"]');
    assert.deepEqual(p.calls, [{ method: 'fetchTasks', args: [contact ? 'contactId' : 'accountId', 'local-entity'] }]);
    assert.deepEqual(p.errors, []);
  });
}

test('work actions retain arguments and navbar filters retain clicked context', t => {
  const profile = { email: 'user@example.test' };
  const p = fixture(t, read('work-navbar') + read('work-list-sect'), {
    tenant: { id: 'tenant', workActions: [{ ref: 'ref', name: 'Start', url: '/form' }] },
    profile, message: {}, matchRole: () => true, featureEnabled: () => true
  }, emptyPartials);
  p.spy('startCustomAction', 'collapseSendMessage', 'sendMessage');
  const filters = [];
  p.ractive.on('filter', (context, filter) => filters.push({ node: context.node, value: filter.value }));
  const filter = p.click('ul[role="menu"] li:nth-child(3)');
  p.click('span[title="Start Process"] li');
  p.click('#cancel');
  p.click('#sendMessage button.btn-primary');
  assert.equal(filters[0].node, filter);
  assert.equal(filters[0].value, 'overdue');
  assert.deepEqual(p.calls, [
    { method: 'startCustomAction', args: ['ref', 'Start', profile, '/form'] },
    { method: 'collapseSendMessage', args: [] }, { method: 'sendMessage', args: [] }
  ]);
  assert.deepEqual(p.errors, []);
});

for (const processInstanceId of ['instance-1', null]) {
  test('work detail dispatches actions for ' + (processInstanceId === null ? 'standalone' : 'process') + ' tasks', t => {
    const p = fixture(t, read('work-current-sect'), {
      current: { id: 'task-1', processInstanceId, name: 'Task', variables: { initiator: 'me' } },
      profile: { email: 'me' }, formatDate: () => ''
    }, emptyPartials);
    p.spy('save', 'showResults', 'deferTask', 'submitCompleteTask', 'endInstance', 'endTask');
    p.click('#currentSect > button');
    p.dispatch(p.window.document.querySelector('#curDueDate'), 'change');
    if (processInstanceId === null) {
      p.click('#currentSect .btn-success');
      p.click('#currentSect .btn-danger');
      assert.deepEqual(p.calls, [
        { method: 'showResults', args: [] }, { method: 'save', args: [] },
        { method: 'endTask', args: ['task-1'] }, { method: 'endTask', args: ['task-1'] }
      ]);
    } else {
      p.click('#currentSect .dropdown-menu li');
      p.dispatch(p.window.document.querySelector('#currentSect input[type="date"][min]'), 'change');
      p.click('#currentSect .btn-success');
      p.click('#currentSect .btn-danger');
      assert.deepEqual(p.calls, [
        { method: 'showResults', args: [] }, { method: 'save', args: [] },
        { method: 'deferTask', args: ['P1D'] }, { method: 'deferTask', args: [] },
        { method: 'submitCompleteTask', args: [] }, { method: 'endInstance', args: ['instance-1'] }
      ]);
    }
    assert.deepEqual(p.errors, []);
  });
}