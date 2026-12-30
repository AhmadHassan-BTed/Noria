'use strict';

/**
 * Infrastructure — Optional LongMemory adapter
 *
 * LongMemory (https://www.npmjs.com/package/longmemory) is an opt-in, in-process
 * memory store. It is loaded lazily so the default Noria runtime never requires
 * the package and never starts a service. Enable it with ENABLE_LONGMEMORY=true
 * on Node.js >= 20 and `npm install longmemory`.
 *
 * Only the verified npm API is used: createMemory({ user_id, tenant_id, store,
 * db_path }), ingest({ user_id, text }), recall({ text, mode }) and close().
 */

const DEFAULT_TIMEOUT_MS = 10000;

function createError(code, message, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) {
    error.cause = cause;
  }
  return error;
}

function assertNonEmptyString(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw createError(
      'LONGMEMORY_INVALID_OPTIONS',
      `LongMemory adapter requires a non-empty '${field}' string`
    );
  }
}

/**
 * LongMemory is opt-in: without an explicit flag the adapter stays dormant.
 *
 * @param {object} [env] - Environment source (defaults to process.env)
 * @returns {boolean}
 */
function isEnabled(env = process.env) {
  return env.ENABLE_LONGMEMORY === 'true';
}

function withTimeout(promise, timeoutMs, operation) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(
        createError('LONGMEMORY_TIMEOUT', `LongMemory ${operation} timed out after ${timeoutMs}ms`)
      );
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Create a LongMemory client bound to a single user (and optionally a tenant).
 *
 * @param {object} options
 * @param {string} options.userId - Owner of the memories (maps to `user_id`)
 * @param {string} [options.tenantId] - Tenant scope (maps to `tenant_id`)
 * @param {'sqlite'} [options.store] - Omit for the in-memory store
 * @param {string} [options.dbPath] - Required by `store: 'sqlite'` (`db_path`)
 * @param {number} [options.timeoutMs] - Per-call timeout (default 10000)
 * @param {Function} [options.loadModule] - Injectable module loader for tests
 * @returns {Promise<{ userId: string, tenantId: string|null, ingest: Function, recall: Function, close: Function }>}
 */
async function createMemoryClient({
  userId,
  tenantId,
  store,
  dbPath,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  loadModule = () => import('longmemory'),
} = {}) {
  assertNonEmptyString(userId, 'userId');
  if (tenantId !== undefined) {
    assertNonEmptyString(tenantId, 'tenantId');
  }
  if (store !== undefined && store !== 'sqlite') {
    throw createError(
      'LONGMEMORY_INVALID_OPTIONS',
      `LongMemory adapter supports only store: 'sqlite' (got '${store}')`
    );
  }
  if (store === 'sqlite' && (typeof dbPath !== 'string' || dbPath.trim() === '')) {
    throw createError(
      'LONGMEMORY_INVALID_OPTIONS',
      "LongMemory adapter requires a non-empty 'dbPath' when store is 'sqlite'"
    );
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw createError(
      'LONGMEMORY_INVALID_OPTIONS',
      "LongMemory adapter requires a positive integer 'timeoutMs'"
    );
  }

  let longmemory;
  try {
    longmemory = await loadModule();
  } catch (cause) {
    throw createError(
      'LONGMEMORY_UNAVAILABLE',
      "LongMemory is not installed. Run 'npm install longmemory' (Node.js >= 20).",
      cause
    );
  }

  if (!longmemory || typeof longmemory.createMemory !== 'function') {
    throw createError(
      'LONGMEMORY_UNAVAILABLE',
      "The installed 'longmemory' package does not export createMemory()."
    );
  }

  const createOptions = { user_id: userId };
  if (tenantId !== undefined) {
    createOptions.tenant_id = tenantId;
  }
  if (store !== undefined) {
    createOptions.store = store;
    createOptions.db_path = dbPath;
  }

  const memory = await withTimeout(
    longmemory.createMemory(createOptions),
    timeoutMs,
    'createMemory'
  );

  let closed = false;

  async function close() {
    if (closed) {
      return;
    }
    closed = true;
    await withTimeout(memory.close(), timeoutMs, 'close');
  }

  return {
    userId,
    tenantId: tenantId ?? null,

    async ingest({ text } = {}) {
      assertNonEmptyString(text, 'text');
      return withTimeout(memory.ingest({ user_id: userId, text }), timeoutMs, 'ingest');
    },

    async recall({ text, mode } = {}) {
      assertNonEmptyString(text, 'text');
      const request = { text };
      if (mode !== undefined) {
        request.mode = mode;
      }
      return withTimeout(memory.recall(request), timeoutMs, 'recall');
    },

    close,
  };
}

module.exports = { DEFAULT_TIMEOUT_MS, createMemoryClient, isEnabled };
