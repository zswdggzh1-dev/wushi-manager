/* Persist uncertain writes and reuse their identity; share in-flight requests. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.createReliableWrites = factory;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (storage, makeKey) {
  let pending;
  try { pending = storage.load() || {}; } catch (_) { pending = {}; }
  const active = new Map();
  function persist() { try { storage.save(pending); } catch (_) {} }
  return {
    run(scope, body, send) {
      const fingerprint = JSON.stringify([scope, body]);
      if (active.has(fingerprint)) return active.get(fingerprint);
      const key = pending[fingerprint] || makeKey();
      pending[fingerprint] = key; persist();
      const promise = Promise.resolve().then(() => send(key)).then(result => {
        // A dropped response or a server failure may follow a committed write.
        if (result.status > 0 && result.status < 500) { delete pending[fingerprint]; persist(); }
        return result;
      }).finally(() => active.delete(fingerprint));
      active.set(fingerprint, promise);
      return promise;
    },
    reset() { pending = {}; persist(); },
  };
});
