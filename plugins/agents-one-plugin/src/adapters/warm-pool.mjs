/**
 * Keep native CLI processes warm between Runs.
 *
 * A cold turn pays process spawn plus the vendor handshake (roughly 0.4-2.8s on
 * the WinPC Host). A warm entry reuses the same process and native session, so
 * a continuation only pays for the prompt itself.
 *
 * Safety rules:
 * - The key must cover everything that changes how the process was started
 *   (mode, workspace, tool set, native session). A different key never reuses.
 * - An entry is discarded, never repaired, when its process died or a turn
 *   failed; the next Run cold-starts instead.
 * - Idle entries are disposed after `idleMs` so a Host does not hold processes
 *   forever.
 */
export function createWarmPool({ idleMs = 10 * 60_000, maxEntries = 8 } = {}) {
  const entries = new Map();

  function disposeHandle(handle) {
    return Promise.resolve()
      .then(() => handle?.dispose?.())
      .catch(() => undefined);
  }

  function dispose(key) {
    const entry = entries.get(key);
    if (!entry) return;
    entries.delete(key);
    clearTimeout(entry.timer);
    void disposeHandle(entry.handle);
  }

  return {
    /** Take a live entry for this key, or undefined when a cold start is needed. */
    acquire(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      clearTimeout(entry.timer);
      if (entry.handle.alive?.() === false) {
        void disposeHandle(entry.handle);
        return undefined;
      }
      return entry.handle;
    },
    /** Keep a handle for the next Run with the same key. */
    release(key, handle) {
      if (!handle || handle.alive?.() === false) {
        void disposeHandle(handle);
        return;
      }
      dispose(key);
      while (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        dispose(oldest);
      }
      const timer = setTimeout(() => dispose(key), idleMs);
      timer.unref?.();
      entries.set(key, { handle, timer });
    },
    discard(key) {
      dispose(key);
    },
    size() {
      return entries.size;
    },
    /** Awaitable teardown so a Host shutdown does not leak child processes. */
    async disposeAll() {
      const pending = [...entries.keys()].map((key) => {
        const entry = entries.get(key);
        entries.delete(key);
        clearTimeout(entry.timer);
        return disposeHandle(entry.handle);
      });
      await Promise.allSettled(pending);
    },
  };
}
