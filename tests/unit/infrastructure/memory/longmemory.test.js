'use strict';

const {
  DEFAULT_TIMEOUT_MS,
  createMemoryClient,
  isEnabled,
} = require('../../../../src/infrastructure/memory/longmemory');

function createFakeLongMemory(overrides = {}) {
  const calls = { createMemory: [], ingest: [], recall: [], close: 0 };

  const memory = {
    ingest: jest.fn(async (payload) => {
      calls.ingest.push(payload);
      return { ok: true };
    }),
    recall: jest.fn(async (query) => {
      calls.recall.push(query);
      return { results: ['stub'] };
    }),
    close: jest.fn(async () => {
      calls.close += 1;
    }),
    ...overrides.memory,
  };

  const loadModule = jest.fn(async () => ({
    createMemory: async (options) => {
      calls.createMemory.push(options);
      return memory;
    },
  }));

  return { calls, memory, loadModule };
}

describe('LongMemory adapter', () => {
  describe('isEnabled', () => {
    it('is disabled by default', () => {
      expect(isEnabled({})).toBe(false);
      expect(isEnabled({ ENABLE_LONGMEMORY: 'false' })).toBe(false);
      expect(isEnabled({ ENABLE_LONGMEMORY: '1' })).toBe(false);
    });

    it('is enabled only by the explicit opt-in flag', () => {
      expect(isEnabled({ ENABLE_LONGMEMORY: 'true' })).toBe(true);
    });
  });

  describe('createMemoryClient', () => {
    it('requires a user id', async () => {
      await expect(createMemoryClient({ loadModule: jest.fn() })).rejects.toMatchObject({
        code: 'LONGMEMORY_INVALID_OPTIONS',
      });
      await expect(
        createMemoryClient({ userId: '   ', loadModule: jest.fn() })
      ).rejects.toMatchObject({ code: 'LONGMEMORY_INVALID_OPTIONS' });
    });

    it('rejects unsupported stores and a missing sqlite path', async () => {
      await expect(
        createMemoryClient({ userId: 'alice', store: 'postgres', loadModule: jest.fn() })
      ).rejects.toMatchObject({ code: 'LONGMEMORY_INVALID_OPTIONS' });
      await expect(
        createMemoryClient({ userId: 'alice', store: 'sqlite', loadModule: jest.fn() })
      ).rejects.toMatchObject({ code: 'LONGMEMORY_INVALID_OPTIONS' });
    });

    it('reports a clear error when the optional package is absent', async () => {
      const loadModule = jest.fn(async () => {
        throw new Error("Cannot find module 'longmemory'");
      });

      await expect(createMemoryClient({ userId: 'alice', loadModule })).rejects.toMatchObject({
        code: 'LONGMEMORY_UNAVAILABLE',
      });
    });

    it('uses the in-memory store with only the user id by default', async () => {
      const { calls, loadModule } = createFakeLongMemory();

      const client = await createMemoryClient({ userId: 'alice', loadModule });

      expect(calls.createMemory).toEqual([{ user_id: 'alice' }]);
      expect(client.userId).toBe('alice');
      expect(client.tenantId).toBeNull();
      await client.close();
    });

    it('maps the tenant and sqlite options to the verified option keys', async () => {
      const { calls, loadModule } = createFakeLongMemory();

      const client = await createMemoryClient({
        userId: 'alice',
        tenantId: 'acme',
        store: 'sqlite',
        dbPath: './longmemory.db',
        loadModule,
      });

      expect(calls.createMemory).toEqual([
        { user_id: 'alice', tenant_id: 'acme', store: 'sqlite', db_path: './longmemory.db' },
      ]);
      expect(client.tenantId).toBe('acme');
      await client.close();
    });

    it('binds every write to the owning user', async () => {
      const { calls, memory, loadModule } = createFakeLongMemory();
      const client = await createMemoryClient({ userId: 'alice', loadModule });

      await expect(client.ingest({ text: 'I prefer TypeScript' })).resolves.toEqual({ ok: true });

      expect(memory.ingest).toHaveBeenCalledWith({
        user_id: 'alice',
        text: 'I prefer TypeScript',
      });
      expect(calls.ingest).toHaveLength(1);
      await client.close();
    });

    it('recalls with the requested mode', async () => {
      const { memory, loadModule } = createFakeLongMemory();
      const client = await createMemoryClient({ userId: 'alice', loadModule });

      await expect(client.recall({ text: 'What language?', mode: 'strict' })).resolves.toEqual({
        results: ['stub'],
      });

      expect(memory.recall).toHaveBeenCalledWith({ text: 'What language?', mode: 'strict' });
      await client.close();
    });

    it('validates ingest and recall text', async () => {
      const { loadModule } = createFakeLongMemory();
      const client = await createMemoryClient({ userId: 'alice', loadModule });

      await expect(client.ingest({})).rejects.toMatchObject({ code: 'LONGMEMORY_INVALID_OPTIONS' });
      await expect(client.recall({})).rejects.toMatchObject({ code: 'LONGMEMORY_INVALID_OPTIONS' });
      await client.close();
    });

    it('propagates ingest failures', async () => {
      const failure = new Error('disk full');
      const { loadModule } = createFakeLongMemory({
        memory: { ingest: jest.fn(async () => Promise.reject(failure)) },
      });
      const client = await createMemoryClient({ userId: 'alice', loadModule });

      await expect(client.ingest({ text: 'note' })).rejects.toBe(failure);
      await client.close();
    });

    it('times out slow operations', async () => {
      const { loadModule } = createFakeLongMemory({
        memory: { ingest: jest.fn(() => new Promise(() => {})) },
      });
      const client = await createMemoryClient({ userId: 'alice', timeoutMs: 20, loadModule });

      await expect(client.ingest({ text: 'note' })).rejects.toMatchObject({
        code: 'LONGMEMORY_TIMEOUT',
      });
    });

    it('closes once and tolerates repeated calls', async () => {
      const { memory, loadModule } = createFakeLongMemory();
      const client = await createMemoryClient({ userId: 'alice', loadModule });

      await client.close();
      await client.close();

      expect(memory.close).toHaveBeenCalledTimes(1);
    });

    it('exposes a non-zero default timeout', () => {
      expect(DEFAULT_TIMEOUT_MS).toBeGreaterThan(0);
    });
  });
});
