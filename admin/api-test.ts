// Exercise the real HTTP handler with an empty in-memory SQLite DB. No editor data is touched.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { start } from './server.ts'
import { Library } from './store.ts'
import type { Detail, Hit, Work } from './types.ts'

const draft = { title: '山の本', author: '作者', body: 'あ'.repeat(500) + '🌲森の中\n水辺の鳥。', sourceUrl: 'https://example.org/' }

async function run(fn: (url: string) => Promise<void>) {
  const server = await start(0, new Library(':memory:'))
  try { await fn(server.url) } finally { await server.close() }
}

function write(url: string, method: string, data: unknown, path = '', headers: Record<string,string> = {}) {
  return fetch(url + '/api/works' + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Local-Admin': '1', Origin: url, ...headers },
    body: JSON.stringify(data),
  })
}

test('CRUD, conflicts, preview search and recoverable deletion', () => run(async url => {
  const list = async (): Promise<Work[]> => (await fetch(url + '/api/works')).json()
  const hits = async (q: string): Promise<Hit[]> => (await fetch(url + '/api/search?q=' + encodeURIComponent(q))).json()
  assert.deepEqual(await list(), [])
  const created = await write(url, 'POST', draft)
  assert.equal(created.status, 201)
  const first: Detail = await created.json()
  assert.equal(first.body, draft.body)
  assert.equal(first.chars, Array.from(draft.body).length)
  assert.equal(first.chars, first.lengths.reduce((a,b)=>a+b))
  const path = '/' + first.id
  assert.deepEqual(await (await fetch(url + '/api/works' + path)).json(), first)
  assert(!('body' in (await list())[0]))
  assert.deepEqual(await hits('森 はずれ'), [])
  assert.deepEqual(await hits(' '), [])
  const results = await hits('🌲森　水辺')
  assert.equal(results.length, 1)
  assert.equal(results[0].id, first.id)
  assert(results[0].excerpt.includes('🌲森'))
  assert(results[0].excerpt.length < first.body.length)
  const next = { ...draft, body: '新しい本文「赤とんぼ」', version: first.version }
  const result = await write(url, 'PUT', next, path)
  assert.equal(result.status, 200)
  const second: Detail = await result.json()
  assert(second.version > first.version)
  assert.deepEqual(await hits('森'), [])
  assert.equal((await hits('赤とんぼ'))[0].id, first.id)
  assert.equal((await write(url, 'PUT', next, path)).status, 409)
  const remove = async (version:number, deleted:boolean) => write(url, 'PATCH', { version, deleted }, path)
  assert.equal((await remove(first.version, true)).status, 409)
  const deleted: Work = await (await remove(second.version, true)).json()
  assert.equal((await list())[0].deleted, true)
  assert.equal((await write(url, 'PUT', { ...next, version: deleted.version }, path)).status, 409)
  assert.deepEqual(await hits('赤とんぼ'), [])
  assert.equal((await remove(deleted.version, false)).status, 200)
  assert.equal((await hits('赤とんぼ'))[0].id, first.id)
}))

test('restricted local origin, asset allow-list and invalid input', () => run(async url => {
  const hostStatus = await new Promise<number|undefined>((ok, fail) => {
    request(url + '/api/works', { headers: { Host: 'not-the-editor.invalid' } }, res => {
      res.resume()
      ok(res.statusCode)
    }).on('error', fail).end()
  })
  assert.equal(hostStatus, 403)
  const logo = await fetch(url + '/mark.svg')
  assert.equal(logo.status, 200)
  assert.equal(logo.headers.get('cache-control'), 'no-store')
  assert.equal(logo.headers.get('access-control-allow-origin'), null)
  for (const path of ['/data/local-admin/library.sqlite', '/assets/library.sqlite', '/api/works/missing', '/articles.ndjson']) {
    assert.equal((await fetch(url + path)).status, 404)
  }
  const invalidHeaders: Record<string,string>[] = [{ Origin: 'https://example.org' }, { Origin: '' }, { 'X-Local-Admin': '' }]
  for (const headers of invalidHeaders) {
    assert.equal((await write(url, 'POST', draft, '', headers)).status, 403)
  }
  assert.equal((await write(url, 'POST', draft, '', { 'Content-Type': 'text/plain' })).status, 415)
  for (const input of [{ author: '' }, { title: '𠮷'.repeat(301) }, { body: '\0' }, { body: '  ' },
                        { sourceUrl: 'https://alice:test@example.org/' }, { sourceUrl: 'javascript:alert(1)' }]) {
    const result = await write(url, 'POST', { ...draft, ...input })
    assert.equal(result.status, 400)
    assert((await result.json()).error)
  }
  for (const q of ['a '.repeat(9), 'あ'.repeat(151)]) {
    assert.equal((await fetch(url + '/api/search?q=' + encodeURIComponent(q))).status, 400)
  }
  assert.deepEqual(await (await fetch(url + '/api/works')).json(), [])
}))
