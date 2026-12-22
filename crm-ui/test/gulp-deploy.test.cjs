const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../gulpfile.js'), 'utf8');
const config = require('../config.example.js');

for (const env of ['stage', 'prod']) {
  test(env + ' deployment passes the configured SSH username to rsync', () => {
    const tasks = new Map();
    let options;
    const stream = { pipe() { return this; }, on() { return this; } };
    const noop = () => {};
    const modules = {
      'fancy-log': { warn: noop, error: noop },
      gulp: {
        task: (name, task) => tasks.set(name, task),
        series: noop,
        src: () => stream
      },
      'browser-sync': { create: () => ({}) },
      minimist: () => ({ env }),
      './config.js': config,
      'gulp-rsync': value => { options = value; return stream; }
    };
    vm.runInNewContext(source, {
      require: name => modules[name] || noop,
      process: { argv: [] },
      console
    });
    tasks.get('_deploy')();
    assert.equal(options.hostname, config[env].server.host);
    assert.equal(options.username, config[env].server.usr);
    assert.equal(options.destination, config[env].server.dir);
  });
}