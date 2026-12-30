const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');

test('accounts and contacts can be created, updated, linked and deleted', async ({ request }) => {
  const tenant = `pw-${randomUUID().replaceAll('-', '').slice(0, 20)}`;
  const accountCollection = `/${tenant}/accounts/`;
  const contactCollection = `/${tenant}/contacts/`;
  const created = [];

  function rememberLocation(response, collection) {
    const location = response.headers().location;
    expect(location).toBeTruthy();
    const pathname = new URL(location, process.env.CRM_API_BASE_URL).pathname;
    expect(pathname.startsWith(collection)).toBe(true);
    expect(pathname.slice(collection.length)).toMatch(/^\d+$/);
    created.unshift(pathname);
    return pathname;
  }

  try {
    const account = {
      name: 'Playwright Account', email: 'account@example.invalid', companyNumber: '12345678',
    };
    const createAccount = await request.post(accountCollection, { data: account });
    expect(createAccount.status()).toBe(201);
    const accountPath = rememberLocation(createAccount, accountCollection);
    const accountId = Number(accountPath.slice(accountCollection.length));

    const contact = {
      firstName: 'Playwright', lastName: 'Contact',
      email: 'contact@example.invalid',
    };
    const createContact = await request.post(contactCollection, { data: contact });
    expect(createContact.status()).toBe(201);
    const contactPath = rememberLocation(createContact, contactCollection);
    expect((await request.put(`${contactPath}/account`, {
      headers: { 'Content-Type': 'text/uri-list' }, data: accountPath,
    })).status()).toBe(204);

    const accounts = await request.get(accountCollection, { headers: { Accept: 'application/json' } });
    expect(accounts.status()).toBe(200);
    const accountSummaries = await accounts.json();
    expect(accountSummaries).toEqual([expect.objectContaining({ name: account.name, email: account.email })]);
    expect(accountSummaries[0]).not.toHaveProperty('companyNumber');
    const contacts = await request.get(`${contactCollection}findByAccountId`, { params: { accountId } });
    expect(contacts.status()).toBe(200);
    expect(await contacts.json()).toEqual([expect.objectContaining({
      firstName: contact.firstName, lastName: contact.lastName, email: contact.email,
    })]);

    expect((await request.put(accountPath, { data: { ...account, phone1: '+441234567890' } })).status()).toBe(204);
    const updatedAccount = await request.get(accountPath);
    expect(updatedAccount.status()).toBe(200);
    expect(await updatedAccount.json()).toEqual(expect.objectContaining({ phone1: '+441234567890' }));

    expect((await request.put(contactPath, { data: { ...contact, phone1: '+441234567891' } })).status()).toBe(204);
    const updatedContact = await request.get(contactPath);
    expect(updatedContact.status()).toBe(200);
    expect(await updatedContact.json()).toEqual(expect.objectContaining({ phone1: '+441234567891' }));

    for (const path of [...created]) {
      expect((await request.delete(path)).status()).toBe(204);
      created.splice(created.indexOf(path), 1);
    }
    expect(await (await request.get(accountCollection, { headers: { Accept: 'application/json' } })).json()).toEqual([]);
    expect(await (await request.get(contactCollection, { headers: { Accept: 'application/json' } })).json()).toEqual([]);
  } finally {
    for (const path of created) {
      await request.delete(path);
    }
  }
});