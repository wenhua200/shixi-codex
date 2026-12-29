// createApp() builds an http.Server around one request handler. The Android runtime calls
// that exact handler directly and never opens a socket or listens on a port.
class HandlerServer {
  constructor(handler) { this.handler = handler; this.store = null; this._closeListeners = []; }
  on(event, fn) { if (event === 'close') this._closeListeners.push(fn); return this; }
  once(event, fn) { return this.on(event, fn); }
  off(event, fn) { if (event === 'close') this._closeListeners = this._closeListeners.filter(item => item !== fn); return this; }
  emit() {}
  close(callback) { for (const fn of this._closeListeners.splice(0)) { try { fn(); } catch (_error) { /* ignore */ } } if (callback) callback(); }
  address() { return { port: 8787, address: '127.0.0.1' }; }
}

export function createServer(handler) { return new HandlerServer(handler); }
export default { createServer };
