/**
 * Track adapters created by a test file so their warm native processes and
 * loopback bridges are disposed before the runner exits.
 */
export function trackAdapters(create) {
  const created = [];
  return {
    factory(options) {
      const adapter = create(options);
      created.push(adapter);
      return adapter;
    },
    async disposeAll() {
      for (const adapter of created) await adapter.dispose?.();
    },
  };
}
