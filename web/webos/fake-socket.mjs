// In-memory Home Assistant WebSocket double shared by web/webos/*.test.mjs.
export class FakeSocket {
  static instances = [];
  static states = [];
  static failEntities = new Set();
  static mode = 'ok'; // ok | reject | down | hang

  static get last() { return FakeSocket.instances.at(-1); }
  static open() { return FakeSocket.instances.filter(socket => socket.readyState === 1); }

  static reset({ states = [], failEntities = [], mode = 'ok' } = {}) {
    FakeSocket.instances = [];
    FakeSocket.states = structuredClone(states);
    FakeSocket.failEntities = new Set(failEntities);
    FakeSocket.mode = mode;
  }

  constructor(url) {
    this.url = url;
    this.readyState = 1;
    this.sent = [];
    this.subscriptionId = null;
    this.mode = FakeSocket.mode;
    FakeSocket.instances.push(this);
    if (this.mode === 'down') queueMicrotask(() => { this.onerror?.(); this.close(); });
    else if (this.mode !== 'hang') queueMicrotask(() => this.emit({ type: 'auth_required' }));
  }

  emit(message) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(message) });
  }

  send(raw) {
    const message = JSON.parse(raw);
    this.sent.push(message);
    if (message.type === 'auth') {
      queueMicrotask(() => this.emit({ type: this.mode === 'reject' ? 'auth_invalid' : 'auth_ok' }));
    } else if (message.type === 'subscribe_events') {
      this.subscriptionId = message.id;
      queueMicrotask(() => this.emit({ id: message.id, type: 'result', success: true, result: null }));
    } else if (message.type === 'get_states') {
      queueMicrotask(() => this.emit({ id: message.id, type: 'result', success: true, result: structuredClone(FakeSocket.states) }));
    } else if (message.type === 'call_service') {
      const entityId = message.service_data?.entity_id;
      queueMicrotask(() => this.emit(entityId && FakeSocket.failEntities.has(entityId)
        ? { id: message.id, type: 'result', success: false, error: { message: 'The entity rejected the command.' } }
        : { id: message.id, type: 'result', success: true, result: null }));
    }
  }

  emitState(entityId, state, { timestamp = new Date().toISOString(), attributes } = {}) {
    const current = FakeSocket.states.find(item => item.entity_id === entityId);
    const resolvedAttributes = structuredClone(attributes ?? current?.attributes ?? {});
    this.emit({
      type: 'event',
      id: this.subscriptionId,
      event: {
        event_type: 'state_changed',
        data: { entity_id: entityId, new_state: { entity_id: entityId, state, attributes: resolvedAttributes, last_updated: timestamp } },
      },
    });
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}
