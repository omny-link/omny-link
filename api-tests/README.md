# CRM API tests

These Playwright tests make HTTP requests only; no browser installation is
needed. They are the beginning of the Jasmine migration, not full replacement
coverage. Run them only against an isolated, disposable server and database:
the tests create and delete records. Use the same suite against the JVM server
or the native image by setting its URL.

Install dependencies with `npm ci` in this directory. Set `CRM_API_BASE_URL` to
the isolated server's base URL and explicitly set `CRM_API_DISPOSABLE=true`,
then run `npm test`. The suite exits nonzero for failures or no tests and writes
JUnit output to `test-results/results.xml`.

The caller is responsible for starting, isolating, and stopping the server and
database. Future CI work will provision PostgreSQL and exercise both runtime
types. Legacy Jasmine scenarios must remain until replacement coverage is in
place and passing.