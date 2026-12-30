# Optional LongMemory integration

Noria ships with LongMemory support **disabled**. Nothing is imported, installed or
started unless you explicitly opt in.

## Requirements

- Node.js **>= 20** (the `longmemory` package is ESM-only and declares that engine)
- The optional dependency `longmemory` (verified against `longmemory@2.1.6`, Apache-2.0)

```bash
npm install longmemory
```

That is the whole setup: `longmemory` runs **in-process**. There is no server to
start, no port to open and Noria never installs packages or launches services on
your behalf.

## Enable it

```bash
ENABLE_LONGMEMORY=true
```

Leave the flag unset (the default) and `isEnabled()` returns `false`, so the module
is never loaded and existing providers behave exactly as before.

## Usage

```js
const { createMemoryClient } = require('./src/infrastructure/memory/longmemory');

const memory = await createMemoryClient({ userId: 'alice' });
await memory.ingest({ text: 'I prefer TypeScript' });
const result = await memory.recall({ text: 'What language?', mode: 'strict' });
await memory.close();
```

The default call creates an in-memory store. For persistence pass a tenant and a
SQLite path:

```js
const memory = await createMemoryClient({
  userId: 'alice',
  tenantId: 'acme',
  store: 'sqlite',
  dbPath: './longmemory.db',
});
```

## Behaviour and limits

- **Tenant isolation / binding** — every `ingest()` is tagged with the client's
  `user_id`; the tenant is fixed for the client's lifetime. Create one client per
  user rather than sharing a client across users.
- **Timeouts** — `timeoutMs` (default `10000`) bounds `createMemory`, `ingest`,
  `recall` and `close`. Failures reject with `code: 'LONGMEMORY_TIMEOUT'`.
- **Missing package** — if `longmemory` is not installed, client creation rejects
  with `code: 'LONGMEMORY_UNAVAILABLE'` instead of crashing the runtime.
- **Invalid options** — missing `userId`, unsupported `store`, or missing `dbPath`
  for SQLite reject with `code: 'LONGMEMORY_INVALID_OPTIONS'`.
- **`close()` is idempotent** — repeated calls only close the underlying store once.

Only the verified public API is used: `createMemory({ user_id, tenant_id, store,
 db_path })`, `ingest({ user_id, text })`, `recall({ text, mode })` and `close()`.
