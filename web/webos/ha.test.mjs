import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HAConnection, haURL, haReading, haCalls, haLightCapabilities } from '../src/webos-ha.js';

class FakeSocket {
  static last;
  constructor(url) {
    this.url = url; this.readyState = 1; this.sent = [];
    FakeSocket.last = this;
    queueMicrotask(() => this.emit({ type: 'auth_required' }));
  }
  emit(message) { this.onmessage?.({ data: JSON.stringify(message) }); }
  send(text) {
    const msg = JSON.parse(text);
    this.sent.push(msg);
    if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
    else if (msg.type === 'get_states') queueMicrotask(() => this.emit({
      id: msg.id, type: 'result', success: true, result: [
        { entity_id: 'light.kitchen', state: 'on', attributes: { brightness: 128 } },
        { entity_id: 'switch.plug', state: 'off', attributes: {} },
      ],
    }));
    else if (msg.type === 'subscribe_events') queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: null }));
    else if (msg.type === 'call_service') queueMicrotask(() => this.emit({ id: msg.id, type: 'result', success: true, result: null }));
  }
  close() { this.readyState = 3; this.onclose?.(); }
}

test('only local HTTP and arbitrary HTTPS URLs are allowed', () => {
  assert.equal(haURL('192.168.0.20'), 'http://192.168.0.20:8123');
  assert.equal(haURL('http://homeassistant.local:8123'), 'http://homeassistant.local:8123');
  assert.equal(haURL('https://example.com'), 'https://example.com');
  assert.throws(() => haURL('http://example.com'), /Plain HTTP/);
  assert.throws(() => haURL('https://example.com/redirect'), /server address/);
  assert.throws(() => haURL('https://user:pass@example.com'), /server address/);
});

test('reads linked light states and maps HA service calls', () => {
  const reading = haReading({ entity_id: 'light.kitchen', state: 'on', attributes: { brightness: 128, color_mode: 'rgb', rgb_color: [20, 80, 255] } });
  assert.equal(reading.light.on, true);
  assert.equal(reading.light.color, '#1450ff');
  assert.ok(reading.light.brightness > .5);
  assert.deepEqual(haCalls('light.kitchen', { on: false }, {}), [['light','turn_off',{}]]);
  assert.deepEqual(haCalls('light.kitchen', { on: true, brightness: .45 }, {}), [['light','turn_on',{ brightness_pct: 45 }]]);
  assert.deepEqual(haCalls('climate.room', { target: 23 }, { mode: 'cool' }), [['climate', 'set_temperature', { temperature: 23 }]]);
  assert.throws(() => haCalls('sensor.temperature', { on: true }, {}), /Unsupported/);
});

test('derives light capabilities from supported color modes and temperature attributes', () => {
  const defaults = { brightness: false, temp: false, color: false, minTemp: 2200, maxTemp: 6500 };
  const entity = (modes, attributes = {}) => ({
    entity_id: 'light.test', state: 'on', attributes: { supported_color_modes: modes, ...attributes },
  });

  assert.deepEqual(haLightCapabilities(entity(['onoff'])), defaults);
  assert.deepEqual(haLightCapabilities(entity(['brightness'])), { ...defaults, brightness: true });
  assert.deepEqual(haLightCapabilities(entity(['color_temp'], {
    min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6535,
    max_mireds: 500, min_mireds: 153,
  })), { brightness: true, temp: true, color: false, minTemp: 2000, maxTemp: 6535 });
  assert.deepEqual(haLightCapabilities(entity(['color_temp'], { max_mireds: 500, min_mireds: 153 })), {
    brightness: true, temp: true, color: false, minTemp: 2000, maxTemp: 6536,
  });

  for (const mode of ['rgb', 'xy', 'hs']) {
    assert.deepEqual(haLightCapabilities(entity([mode])), { ...defaults, brightness: true, color: true });
  }
  assert.deepEqual(haLightCapabilities(entity(['color_temp', 'xy'])), {
    brightness: true, temp: true, color: true, minTemp: 2200, maxTemp: 6500,
  });
  assert.deepEqual(haLightCapabilities({ entity_id: 'switch.test', state: 'off', attributes: {} }), defaults);

  const off = { entity_id: 'light.off', state: 'off', attributes: {
    supported_color_modes: ['color_temp', 'xy'], min_color_temp_kelvin: 2000, max_color_temp_kelvin: 6535,
  } };
  assert.deepEqual(haLightCapabilities(off), {
    brightness: true, temp: true, color: true, minTemp: 2000, maxTemp: 6535,
  });
  assert.deepEqual(haReading(off).light.capabilities, haLightCapabilities(off));
});

test('authenticates, reads states, listens for updates and calls services', async () => {
  const received = [];
  const client = new HAConnection(FakeSocket);
  await client.connect('http://192.168.0.20:8123', 'a'.repeat(40), state => received.push(state));
  assert.equal(client.connected, true);
  assert.equal(received.length, 2);
  assert.equal(FakeSocket.last.url, 'ws://192.168.0.20:8123/api/websocket');
  FakeSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    event_type: 'state_changed', data: { entity_id: 'light.kitchen', new_state: {
      entity_id: 'light.kitchen', state: 'off', attributes: {},
    } },
  } });
  assert.equal(received.at(-1).state, 'off');
  await client.call('light', 'turn_on', 'light.kitchen', { brightness_pct: 50 });
  assert.equal(FakeSocket.last.sent.at(-1).service, 'turn_on');
  assert.deepEqual(FakeSocket.last.sent.at(-1).service_data, { brightness_pct: 50, entity_id: 'light.kitchen' });
  client.close();
  assert.equal(client.connected, false);
});

test('buffers updates during get_states and uses the newest timestamp', async () => {
  class RacingSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      this.sent.push(msg);
      if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
      else if (msg.type === 'subscribe_events') queueMicrotask(() => this.emit({
        id: msg.id, type: 'result', success: true, result: null,
      }));
      else if (msg.type === 'get_states') queueMicrotask(() => {
        const id = this.sent.find(x => x.type === 'subscribe_events').id;
        this.emit({ type: 'event', id, event: { data: {
          entity_id: 'light.kitchen',
          new_state: { entity_id: 'light.kitchen', state: 'off', last_updated: '2026-11-22T18:03:00Z' },
        } } });
        this.emit({ id: msg.id, type: 'result', success: true, result: [
          { entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:02:00Z' },
        ] });
      });
    }
  }
  const seen = [];
  const client = new HAConnection(RacingSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), state => seen.push(state));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].state, 'off');
  RacingSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    data: { entity_id: 'light.kitchen', new_state: null },
  } });
  assert.equal(seen.at(-1).state, 'unavailable');
  client.close();
});

test('keeps newer authoritative events over older events and snapshots', async () => {
  class OrderedSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      this.sent.push(msg);
      if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
      else if (msg.type === 'subscribe_events') queueMicrotask(() => this.emit({
        id: msg.id, type: 'result', success: true, result: null,
      }));
      else if (msg.type === 'get_states') queueMicrotask(() => this.emit({
        id: msg.id, type: 'result', success: true, result: [
          { entity_id: 'light.kitchen', state: 'off', last_updated: '2026-11-22T18:00:00Z' },
        ],
      }));
    }
  }
  const seen = [];
  const client = new HAConnection(OrderedSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), state => seen.push(state));
  OrderedSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    data: { entity_id: 'light.kitchen', new_state: {
      entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:00:02Z',
    } } },
  });
  OrderedSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    data: { entity_id: 'light.kitchen', new_state: {
      entity_id: 'light.kitchen', state: 'off', last_updated: '2026-11-22T18:00:01Z',
    } } },
  });
  assert.equal(seen.at(-1).state, 'on');
  await client.snapshot();
  assert.equal(seen.at(-1).state, 'on');
  client.close();
});

test('rejects commands when the socket closes', async () => {
  const client = new HAConnection(FakeSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), () => {});
  FakeSocket.last.close();
  await assert.rejects(client.call('light', 'turn_on', 'light.kitchen'), /not connected/);
  assert.equal(client.connected, false);
});

test('batches snapshots through onSnapshot while keeping live events on onState', async () => {
  const events = [], snapshots = [];
  const client = new HAConnection(FakeSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), s => events.push(s), () => {}, m => snapshots.push(new Map(m)));
  assert.equal(snapshots.length, 1);
  assert.equal(events.length, 0);
  assert.equal(snapshots[0].size, 2);

  await client.snapshot();
  assert.equal(snapshots.length, 2);
  assert.equal(events.length, 0);

  FakeSocket.last.emit({
    type: 'event', id: client.subscriptionId,
    event: { data: { entity_id: 'switch.plug', new_state: { entity_id: 'switch.plug', state: 'on', attributes: {} } } },
  });
  assert.equal(events.length, 1);
  assert.equal(events[0].entity_id, 'switch.plug');
  client.close();
});

test('pipelines get_states before subscribe_events resolves and reconciles racing events', async () => {
  let subId, subscribed = false, pipelined = false;
  class PipelinedSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      this.sent.push(msg);
      if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
      else if (msg.type === 'subscribe_events') subId = msg.id;
      else if (msg.type === 'get_states') {
        pipelined = !subscribed;
        queueMicrotask(() => {
          this.emit({ type: 'event', id: subId, event: { data: {
            entity_id: 'light.kitchen',
            new_state: { entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:05:00Z' },
          } } });
          this.emit({ id: msg.id, type: 'result', success: true, result: [
            { entity_id: 'light.kitchen', state: 'off', last_updated: '2026-11-22T18:04:00Z' },
          ] });
          queueMicrotask(() => {
            subscribed = true;
            this.emit({ id: subId, type: 'result', success: true, result: null });
          });
        });
      }
    }
  }
  const seen = [];
  const client = new HAConnection(PipelinedSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), state => seen.push(state));
  assert.equal(pipelined, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].state, 'on');
  client.close();
});

test('does not invoke onState if subscribe_events rejects after get_states succeeds', async () => {
  let subId;
  class FailingSubscribeSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
      else if (msg.type === 'subscribe_events') subId = msg.id;
      else if (msg.type === 'get_states') queueMicrotask(() => {
        this.emit({ id: msg.id, type: 'result', success: true, result: [
          { entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:04:00Z' },
        ] });
        this.emit({ id: subId, type: 'result', success: false, error: { message: 'Subscription denied.' } });
      });
    }
  }
  const seen = [];
  const client = new HAConnection(FailingSubscribeSocket);
  await assert.rejects(client.connect('192.168.0.20', 'a'.repeat(40), state => seen.push(state)), /Subscription denied/);
  assert.equal(seen.length, 0);
  assert.equal(client.connected, false);
});

test('applies null-timestamp events in arrival order during staging', async () => {
  class NullTimestampStagingSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      this.sent.push(msg);
      if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
      else if (msg.type === 'subscribe_events') queueMicrotask(() => this.emit({
        id: msg.id, type: 'result', success: true, result: null,
      }));
      else if (msg.type === 'get_states') queueMicrotask(() => {
        const id = this.sent.find(x => x.type === 'subscribe_events').id;
        // Timestamped event followed by a null-timestamp deletion: arrival order wins.
        this.emit({ type: 'event', id, event: { data: {
          entity_id: 'light.kitchen',
          new_state: { entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:05:00Z' },
        } } });
        this.emit({ type: 'event', id, event: { data: {
          entity_id: 'light.kitchen', new_state: null,
        } } });
        // Null-timestamp event followed by a timestamped event: arrival order wins.
        this.emit({ type: 'event', id, event: { data: {
          entity_id: 'switch.plug', new_state: null,
        } } });
        this.emit({ type: 'event', id, event: { data: {
          entity_id: 'switch.plug',
          new_state: { entity_id: 'switch.plug', state: 'on', last_updated: '2026-11-22T18:04:00Z' },
        } } });
        this.emit({ id: msg.id, type: 'result', success: true, result: [
          { entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:04:00Z' },
          { entity_id: 'switch.plug', state: 'off', last_updated: '2026-11-22T18:03:00Z' },
        ] });
      });
    }
  }
  const seen = new Map();
  const client = new HAConnection(NullTimestampStagingSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), state => seen.set(state.entity_id, state));
  assert.equal(seen.get('light.kitchen').state, 'unavailable');
  assert.equal(seen.get('switch.plug').state, 'on');
  client.close();
});

test('rejects stale events after deletion but accepts a newer live state', async () => {
  class TimestampedSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      this.sent.push(msg);
      if (msg.type === 'auth') queueMicrotask(() => this.emit({ type: 'auth_ok' }));
      else if (msg.type === 'subscribe_events') queueMicrotask(() => this.emit({
        id: msg.id, type: 'result', success: true, result: null,
      }));
      else if (msg.type === 'get_states') queueMicrotask(() => this.emit({
        id: msg.id, type: 'result', success: true, result: [
          { entity_id: 'light.kitchen', state: 'on', last_updated: '2026-11-22T18:05:00Z' },
        ],
      }));
    }
  }
  const seen = [];
  const client = new HAConnection(TimestampedSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), state => seen.push(state));
  TimestampedSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    data: { entity_id: 'light.kitchen', new_state: null },
  } });
  assert.equal(seen.at(-1).state, 'unavailable');
  TimestampedSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    data: { entity_id: 'light.kitchen', new_state: {
      entity_id: 'light.kitchen', state: 'off', last_updated: '2026-11-22T18:04:00Z',
    } },
  } });
  assert.equal(seen.at(-1).state, 'unavailable');
  TimestampedSocket.last.emit({ type: 'event', id: client.subscriptionId, event: {
    data: { entity_id: 'light.kitchen', new_state: {
      entity_id: 'light.kitchen', state: 'off', last_updated: '2026-11-22T18:06:00Z',
    } },
  } });
  assert.equal(seen.at(-1).state, 'off');
  client.close();
});

test('rejects pending requests on both socket.onclose and close()', async () => {
  class HangingCallSocket extends FakeSocket {
    send(text) {
      const msg = JSON.parse(text);
      if (msg.type === 'call_service') { this.sent.push(msg); return; }
      super.send(text);
    }
  }
  const client = new HAConnection(HangingCallSocket);
  await client.connect('192.168.0.20', 'a'.repeat(40), () => {});
  const onClosePending = client.call('light', 'turn_on', 'light.kitchen');
  HangingCallSocket.last.close();
  await assert.rejects(onClosePending, /Home Assistant disconnected\./);
  assert.equal(client.pending.size, 0);

  await client.connect('192.168.0.20', 'a'.repeat(40), () => {});
  const closePending = client.call('light', 'turn_on', 'light.kitchen');
  client.close();
  await assert.rejects(closePending, /Home Assistant disconnected\./);
  assert.equal(client.pending.size, 0);
});
