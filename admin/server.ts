/** Same-origin only. Never serve project directories, raw inputs or database files. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Library } from './store.ts'
import { AdminError, type Draft, type Hit } from './types.ts'
import { historyRoute } from './history-routes.ts'
import { BuildManager } from './build-manager.ts'
import { latestProgram } from './publish/program.ts'
import { Publisher, type Execute } from './publish/manager.ts'

const ip = '127.0.0.1'
const maxBytes = 25 * 1024 * 1024
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}
const missing = () => new AdminError(404, 'ページが見つかりません。')
const forbidden = () => new AdminError(403, 'このPCの管理画面から操作してください。')
const invalid = (message: string) => new AdminError(400, message)
const oversized = () => new AdminError(413, '送信するデータは25MB以内にしてください。')

function send(res: ServerResponse, data: unknown, status = 200) {
  const bytes = Buffer.from(JSON.stringify(data))
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length })
  res.end(bytes)
}

async function asset(path: string, res: ServerResponse) {
  const ui = 'data/local-admin/ui'
  let file: string, mime: string
  if (path === '/' || path === '/index.html') {
    file = resolve(ui, 'index.html')
    mime = 'text/html; charset=utf-8'
  } else if (/^\/assets\/[\w-][\w.-]*\.(?:js|css)$/.test(path)) {
    file = resolve(ui, '.' + path)
    mime = path.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8'
  } else if (/^\/(?:mark\.svg|(?:valley|tono|kokoro|kappa|koya)\.webp)$/.test(path)) {
    file = resolve('public', '.' + path)
    mime = path.endsWith('.svg') ? 'image/svg+xml' : 'image/webp'
  } else throw missing()

  if (await realpath(file).catch(() => '') !== file) throw missing()
  const bytes = await readFile(file)
  res.writeHead(200, { 'Content-Type': mime, 'Content-Length': bytes.length })
  res.end(bytes)
}

type Payload = Record<string, unknown>
async function payload(req: IncomingMessage): Promise<Payload> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new AdminError(415, 'JSON形式で送信してください。')
  }
  if (Number(req.headers['content-length']) > maxBytes) throw oversized()
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBytes) throw oversized()
    chunks.push(chunk)
  }
  try {
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch { /* Invalid UTF-8 or JSON */ }
  throw invalid('送信内容の形式が正しくありません。')
}

function text(value: unknown, name: string, max: number, raw = false) {
  if (typeof value !== 'string' || !value.trim()) throw invalid(name + 'を入力してください。')
  const out = raw ? value : value.trim()
  if (/[\0\uD800-\uDFFF]/u.test(out) || (!raw && /[\r\n]/.test(out))) {
    throw invalid(name + 'に使用できない文字があります。')
  }
  if (out.length > max && (out.length > max * 2 || Array.from(out).length > max)) {
    throw invalid(name + 'は' + max.toLocaleString('ja-JP') + '文字以内にしてください。')
  }
  return out
}

function draft(data: Payload): Draft {
  const title = text(data.title, '作品名', 300)
  const author = text(data.author, '著者名', 300)
  const body = text(data.body, '本文', 4_000_000, true)
  let sourceUrl = ''
  if (data.sourceUrl !== undefined && data.sourceUrl !== '') {
    sourceUrl = text(data.sourceUrl, '出典URL', 2048)
    const u = URL.parse(sourceUrl)
    if (!u || !/^https?:\/\//i.test(sourceUrl) || /[\\\s]/.test(sourceUrl) || u.username || u.password) {
      throw invalid('出典URLは認証情報を含まない http または https のURLにしてください。')
    }
  }
  return { title, author, body, sourceUrl }
}

function version(data: Payload) {
  const n = data.version
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw invalid('版番号を確認してください。')
  return n
}

// Local editing preview searches the saved text, never the pinned public index.
// SQLite instr and substr count characters, so the excerpt cannot split a surrogate pair.
function search(library: Library, q: string): Hit[] {
  if (!q.trim()) return []
  const terms = q.trim().split(/\s+/u)
  if (terms.length > 8 || terms.some(t => t.includes('\0') || Array.from(t).length > 150)) {
    throw invalid('検索語は8語以内、1語につき150文字以内にしてください。')
  }
  const filters = terms.map(() => 'instr(body, ?) > 0').join(' AND ')
  const rows = library.db.prepare(
    'SELECT id, substr(body, max(1, instr(body, ?) - 36), max(108, length(?) + 72)) AS excerpt ' +
    'FROM works WHERE deleted = 0 AND ' + filters + ' ORDER BY rowid'
  ).all(terms[0], terms[0], ...terms)
  return rows.map(row => ({ id: String(row.id), excerpt: String(row.excerpt) }))
}

async function respond(req: IncomingMessage, res: ServerResponse, library: Library, builds: BuildManager, publisher: Publisher) {
  const host = ip + ':' + req.socket.localPort
  const origin = 'http://' + host
  if (req.headers.host !== host || (req.headers.origin !== undefined && req.headers.origin !== origin)) {
    throw forbidden()
  }
  const raw = req.url ?? ''
  const path = raw.split('?', 1)[0]
  const method = req.method
  const work = /^\/api\/works\/([a-zA-Z0-9_-]{1,100})$/.exec(path)
  if (method === 'GET' || method === 'HEAD') {
    if (path === '/api/publish') return send(res,publisher.status())
    if (path === '/api/static') return send(res,builds.status())
    if (path === '/static-preview') {
      if(!builds.url)throw new AdminError(404,'静的プレビューを生成してください。')
      res.writeHead(302,{Location:builds.url+'/'}).end()
      return
    }
    if(path.startsWith('/api/history/')){
      const value=historyRoute(library,method,path)
      if(value===undefined)throw missing()
      return send(res,value)
    }
    if (path === '/api/works') return send(res, library.list())
    if (work) return send(res, library.get(work[1]))
    if (path === '/api/search') {
      const q = new URLSearchParams(raw.slice(path.length)).get('q') ?? ''
      return send(res, search(library, q))
    }
    return asset(path, res)
  }
  if (req.headers.origin !== origin || req.headers['x-local-admin'] !== '1') throw forbidden()
  if(method==='POST'&&path==='/api/program/latest'){
    await payload(req)
    return send(res,await latestProgram())
  }
  if(method==='POST'&&path==='/api/publish')return send(res,publisher.begin(await payload(req)),202)
  if (method==='POST'&&path==='/api/static') {
    await payload(req)
    return send(res,builds.begin(),202)
  }
  if (method==='POST'&&path.startsWith('/api/history/')){
    const value=historyRoute(library,method,path,await payload(req))
    if(value===undefined)throw missing()
    return send(res,value)
  }
  if (method === 'POST' && path === '/api/works') {
    return send(res, library.save(draft(await payload(req))), 201)
  }
  if (work && (method === 'PUT' || method === 'PATCH')) {
    const data = await payload(req)
    if (method === 'PUT') return send(res, library.save(draft(data), work[1], version(data)))
    if (typeof data.deleted !== 'boolean') throw invalid('削除または復元を指定してください。')
    return send(res, library.trash(work[1], version(data), data.deleted))
  }
  throw new AdminError(405, 'この操作には対応していません。')
}

export async function start(port = Number(process.env.ADMIN_PORT ?? 4317), library = new Library(), execute?: Execute) {
  const builds=new BuildManager(library,library.db.location()??'')
  if(library.db.location())await builds.load()
  const publisher=new Publisher(library,builds,execute)
  const server = createServer(async (req, res) => {
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
    try {
      await respond(req, res, library, builds,publisher)
    } catch (err) {
      if (!req.complete) req.resume()
      if (res.destroyed || res.headersSent) return
      if (err instanceof AdminError) send(res, { error: err.message }, err.status)
      else {
        console.error('管理画面の処理に失敗しました。', err)
        send(res, { error: '処理できませんでした。PCの空き容量と管理画面を確認してください。' }, 500)
      }
    }
  })
  try {
    await new Promise<void>((ok, fail) => {
      server.once('error', fail)
      server.listen(port, ip, () => { server.off('error', fail); ok() })
    })
  } catch (err) {
    builds.close()
    library.close()
    throw err
  }
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('管理画面に接続できません。')
  const close = () => new Promise<void>(ok => {
    builds.close()
    server.close(() => { library.close(); ok() })
    server.closeAllConnections()
  })
  return { url: 'http://' + ip + ':' + address.port, close }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = await start()
  console.log('文庫管理システム  ' + app.url + '/')
  process.once('SIGINT', () => void app.close())
  process.once('SIGTERM', () => void app.close())
}
