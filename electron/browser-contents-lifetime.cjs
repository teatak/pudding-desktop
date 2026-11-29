// One destruction subscription per guest. Each module owns only its listeners
// and cleanup callbacks; Electron's and other consumers' listeners stay intact.
const lifetimes = new WeakMap();

function browserContentsLifetime(contents) {
  if (lifetimes.has(contents)) return lifetimes.get(contents);
  const cleanups = new Set();
  const lifetime = {
    closed: false,
    add(cleanup) {
      if (this.closed) throw new Error('browser contents lifetime has ended');
      cleanups.add(cleanup);
      return () => cleanups.delete(cleanup);
    },
    on(emitter, event, listener) {
      const remove = this.add(() => emitter.off(event, listener));
      emitter.on(event, listener);
      return () => {remove();emitter.off(event, listener);};
    },
  };
  const dispose = () => {
    if (lifetime.closed) return;
    lifetime.closed = true;
    contents.off('destroyed', dispose);
    const errors = [];
    for (const cleanup of cleanups) {
      try {cleanup();} catch (error) {errors.push(error);}
    }
    cleanups.clear();
    // Finish releasing the other modules even if one cleanup fails, but never
    // turn a failed cleanup into a successful close.
    if (errors.length) throw new AggregateError(errors, 'browser resource cleanup failed');
  };
  lifetimes.set(contents, lifetime);
  contents.once('destroyed', dispose);
  return lifetime;
}

module.exports = {browserContentsLifetime};
