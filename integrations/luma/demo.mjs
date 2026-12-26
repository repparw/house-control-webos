import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { isIPv4 } from 'node:net'
import preview from './preview.json' with { type: 'json' }

const plans = new Map(['00', '01', '10', '11'].map(key =>
  [key, readFileSync(new URL(`./plan-${key}.png`, import.meta.url))]))
const commands = new Map()
for (const { id } of preview.lights) {
  for (const value of ['on', 'off']) {
    commands.set(`/${id}/${value}`, { name: `demo_${id}_${value}`, id, on: value === 'on' })
  }
}

export function bindings(base) {
  const endpoint = path => ({ url: base + path, lan: true })
  return {
    feeds: { demo: endpoint('/state') },
    images: { plan: endpoint('/plan.png') },
    actions: Object.fromEntries(Array.from(commands, ([path, { name }]) =>
      [name, { ...endpoint(path), method: 'POST' }])),
  }
}

// The only writable state is a fresh copy of the two fictional lights.
export function demoServer() {
  const data = structuredClone(preview)
  return createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    if (req.method === 'GET' && req.url === '/state') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ ...data, updatedAtMs: Date.now() }))
    }
    if (req.method === 'GET' && req.url === '/plan.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      const key = ['living_room', 'kitchen'].map(id =>
        Number(data.lights.find(light => light.id === id).on)).join('')
      return res.end(plans.get(key))
    }
    const command = commands.get(req.url)
    if (req.method !== 'POST' || !command) return res.writeHead(404).end()
    if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) {
      return res.writeHead(400).end()
    }
    data.lights.find(light => light.id === command.id).on = command.on
    console.log(command.name)
    res.writeHead(204).end()
  })
}

if (import.meta.main) {
  const host = process.argv[2] ?? '127.0.0.1'
  if (!isIPv4(host) || !/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
    throw new Error('Use loopback or a private IPv4 address on an isolated demo network')
  }
  demoServer().listen(8787, host, () => {
    const base = `http://${host}:8787`
    console.log(host === '127.0.0.1' ? `Local test only at ${base}/state` : JSON.stringify(bindings(base), null, 2))
  })
}
