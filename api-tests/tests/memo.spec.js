const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');

test('server health is up', async ({ request }) => {
  const response = await request.get('/actuator/health');
  expect(response.status()).toBe(200);
  expect((await response.json()).status).toBe('UP');
});

test('memo lifecycle: create, list, update, clone and delete', async ({ request }) => {
  const tenant = `playwright-${randomUUID()}`;
  const collection = `/${tenant}/memos/`;
  const created = [];
  const memo = {
    owner: 'playwright@example.invalid',
    status: 'Draft',
    name: 'PlaywrightMemo',
    title: 'A test memo',
    requiredVars: '',
    richContent: '<p>API test</p>',
  };

  function rememberLocation(response) {
    const location = response.headers().location;
    expect(location).toBeTruthy();
    const pathname = new URL(location, process.env.CRM_API_BASE_URL).pathname;
    expect(pathname.startsWith(collection)).toBe(true);
    expect(pathname.slice(collection.length)).toMatch(/^\d+$/);
    created.push(pathname);
    return pathname;
  }

  try {
    const baseline = await request.get(collection);
    expect(baseline.status()).toBe(200);
    expect(await baseline.json()).toEqual([]);

    const create = await request.post(collection, { data: memo });
    expect(create.status()).toBe(201);
    const memoPath = rememberLocation(create);

    const list = await request.get(collection);
    expect(list.status()).toBe(200);
    expect(await list.json()).toEqual([expect.objectContaining({
      name: memo.name,
      title: memo.title,
      status: memo.status,
      tenantId: tenant,
    })]);

    const updated = { ...memo, title: 'Updated memo', status: 'Published' };
    expect((await request.put(memoPath, { data: updated })).status()).toBe(204);
    const read = await request.get(memoPath);
    expect(read.status()).toBe(200);
    expect(await read.json()).toEqual(expect.objectContaining(updated));

    const clone = await request.post(`${memoPath}/clone`);
    expect(clone.status()).toBe(201);
    const clonePath = rememberLocation(clone);
    const cloneRead = await request.get(clonePath);
    expect(cloneRead.status()).toBe(200);
    expect(await cloneRead.json()).toEqual(expect.objectContaining({
      name: `${memo.name}Copy`,
      title: updated.title,
      status: 'Draft',
    }));

    for (const path of [...created]) {
      expect((await request.delete(path)).status()).toBe(204);
      created.splice(created.indexOf(path), 1);
    }
    const finalList = await request.get(collection);
    expect(finalList.status()).toBe(200);
    expect(await finalList.json()).toEqual([]);
  } finally {
    for (const path of created) {
      await request.delete(path);
    }
  }
});