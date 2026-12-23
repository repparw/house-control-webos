import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// LG's Keymanager3 rejects unknown parameters, so the fake accepts exactly the keys each
// method takes on hardware. `mac_length` on generateKey broke real TVs (b8fbe50).
const ALLOWED = {
  generateKey: { top: ['name', 'params'], params: ['type', 'mode', 'padding', 'size', 'purpose'], required: ['type', 'mode', 'padding', 'size', 'purpose'] },
  begin: { top: ['name', 'params'], params: ['type', 'mode', 'padding', 'purpose', 'mac_length', 'iv'], required: ['type', 'mode', 'padding', 'purpose', 'mac_length'] },
  finish: { top: ['handle', 'data'] },
  abort: { top: ['handle'] },
  removeKey: { top: ['name'] },
};

const HANDLE = '18446744073709551615';

function assertExactKeys(label, value, allowed, required = allowed) {
  for (const key of Object.keys(value)) assert.ok(allowed.includes(key), `${label} must not send ${key}; Keymanager3 accepts only ${allowed.join(', ')}`);
  for (const key of required) assert.ok(Object.hasOwn(value, key), `${label} must send ${key}`);
}

function assertParameters(method, parameters) {
  const rule = ALLOWED[method];
  assert.ok(rule, `Keymanager3 method ${method} is not used by the credential store; add it to ALLOWED only after checking LG's API`);
  assertExactKeys(method, parameters, rule.top);
  if (rule.params) assertExactKeys(`${method}.params`, parameters.params, rule.params, rule.required);
}

// Keymanager3 double with real AES-256-GCM and strict LG parameter validation.
export function createFakeKeymanager() {
  let key;
  let operation;
  let failMethod;
  let failError;
  const methods = [];

  const keymanager = {
    methods,
    failRemoveKey: false,
    hasKey: () => Boolean(key),
    fail(method, error = new Error(`${method} failed`)) {
      failMethod = method;
      failError = error;
    },
    async request(method, parameters) {
      const { params, data, handle } = parameters;
      methods.push(method);
      assertParameters(method, parameters);
      if (method === failMethod) throw failError;
      if (method === 'generateKey') {
        if (key) throw Object.assign(new Error(), { code: -10002 });
        assert.equal(params.size, 256);
        assert.equal(params.mac_length, undefined);
        key = randomBytes(32);
      } else if (method === 'begin') {
        assert.deepEqual(params.mode, ['GCM']);
        assert.equal(params.mac_length, '128');
        assert.ok(key);
        const iv = params.iv ? Buffer.from(params.iv, 'base64') : randomBytes(12);
        operation = { iv, purpose: params.purpose[0] };
        return { returnValue: true, handle: HANDLE, iv: iv.toString('base64') };
      } else if (method === 'finish') {
        assert.equal(handle, HANDLE);
        const input = Buffer.from(data, 'base64');
        const { iv, purpose } = operation;
        if (purpose === 'encrypt') {
          const cipher = createCipheriv('aes-256-gcm', key, iv);
          return { returnValue: true, output: Buffer.concat([cipher.update(input), cipher.final(), cipher.getAuthTag()]).toString('base64') };
        }
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(input.subarray(-16));
        return { returnValue: true, output: Buffer.concat([decipher.update(input.subarray(0, -16)), decipher.final()]).toString('base64') };
      } else if (method === 'abort') {
        operation = undefined;
      } else if (method === 'removeKey') {
        if (keymanager.failRemoveKey) throw Object.assign(new Error('LG internal error'), { code: -1 });
        if (!key) throw Object.assign(new Error(), { code: -10001 });
        key = undefined;
      } else {
        assert.fail(method);
      }
      return { returnValue: true };
    },
  };

  return keymanager;
}
