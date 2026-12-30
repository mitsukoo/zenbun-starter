import { DatabaseSync, type SQLOutputValue } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { existsSync, linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AdminError, type Detail, type Draft, type Work, type HistoryAction, type Revision } from './types.ts'
import { sectionLengths } from './sections.ts'
import { digits, urlFor, type Article } from '../scripts/common.ts'

const data = fileURLToPath(new URL('../data/', import.meta.url))
export const libraryPath = data + 'local-admin/library.sqlite'
const columns = 'id,title,author,chars,parts,version,updatedAt,deleted,original'
const all = columns + ',sourceUrl,lengths,body'
const applicationId = 0x5a424e31
const schemaVersion = 1

// Put the large fields last, so the catalogue does not need to read the text pages.
function schema(db: DatabaseSync) {
  db.exec(`
    PRAGMA application_id=${applicationId};
    PRAGMA user_version=${schemaVersion};
    CREATE TABLE works (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL,
      chars INTEGER NOT NULL CHECK(chars>0), parts INTEGER NOT NULL CHECK(parts>0),
      version INTEGER NOT NULL DEFAULT 1, updatedAt TEXT NOT NULL DEFAULT '',
      deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
      original INTEGER NOT NULL CHECK(original IN (0,1)),
      sourceUrl TEXT NOT NULL, lengths TEXT NOT NULL, body TEXT NOT NULL,
      CHECK(length(body)=chars), CHECK(json_array_length(lengths)=parts)
    ) STRICT;
  `)
}

// The visitor edition has neither synthetic metadata nor the complete text in its
// index. Read its matching, pinned source articles, preserving the original cuts.
function importRelease(db: DatabaseSync) {
  const release = data + 'corpora/release/data/'
  const publication = data + 'sites/publication/'
  if (!existsSync(release+'dataset.json')) throw new Error('先に npm run admin:init で文庫を作成してください。')
  const dataset = JSON.parse(readFileSync(release + 'dataset.json','utf8'))
  const books = JSON.parse(readFileSync(publication + 'books.json','utf8'))
  const catalogue = JSON.parse(readFileSync(publication + 'catalog.json','utf8'))
  const bytes = readFileSync(release + 'articles.ndjson')
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (!dataset.release || digest !== dataset.dataHash ||
      dataset.works !== 2119 || dataset.articles !== 152372 || dataset.total !== 50002553 ||
      dataset.total !== catalogue.total || dataset.works !== catalogue.works ||
      dataset.articles !== catalogue.articles || dataset.works !== books.length) {
    throw new Error('5,000万文字版のデータと公開版の目録が一致しません。')
  }
  const insert = db.prepare(`INSERT INTO works
    (id,title,author,chars,parts,original,sourceUrl,lengths,body) VALUES (?,?,?,?,?,1,?,?,?)`)
  let work: Article | undefined
  let n = 0, parts = 0, chars = 0, count = 0
  let lengths: number[] = [], texts: string[] = []
  function flush() {
    if (!work) return
    insert.run(work.workId, work.originalWork, work.author, count, lengths.length,
      work.sourceUrl, JSON.stringify(lengths), texts.join(''))
    chars += count
    n++
    lengths = []
    texts = []
    count = 0
  }
  // Parse one line at a time, avoiding a second 200 MB string or array of articles.
  let offset = 0
  while (offset < bytes.length) {
    const lf = bytes.indexOf(10,offset)
    const a: Article = JSON.parse(bytes.toString('utf8',offset,lf === -1 ? bytes.length : lf))
    offset = lf === -1 ? bytes.length : lf + 1
    if (work?.workId !== a.workId) {
      flush()
      work = a
      const book = books[n]
      if (!book || book.title !== a.originalWork || book.author !== a.author ||
          book.url !== urlFor(a.id) || catalogue.series[n][0] !== parts+1) {
        throw new Error('公開版の作品順と一致しません。節 ' + a.id)
      }
    }
    if (a.id !== digits(++parts) || a.part !== lengths.length+1 || a.author !== work.author ||
        a.originalWork !== work.originalWork || a.sourceUrl !== work.sourceUrl ||
        a.chars !== Array.from(a.body).length) {
      throw new Error('節データの並びや文字数が一致しません。節 ' + a.id)
    }
    lengths.push(a.chars)
    texts.push(a.body)
    count += a.chars
  }
  flush()
  if (n !== dataset.works || parts !== dataset.articles || chars !== dataset.total) {
    throw new Error('取り込み結果の件数が一致しません。')
  }
}

// A failed or concurrent import must never replace an existing library.
function initialise(path: string) {
  mkdirSync(dirname(path), {recursive:true,mode:0o700})
  const stage = path + '.' + randomUUID() + '.tmp'
  writeFileSync(stage, '', {flag:'wx',mode:0o600})
  try {
    const temp = new DatabaseSync(stage)
    try {
      temp.exec('BEGIN')
      schema(temp)
      importRelease(temp)
      temp.exec('COMMIT')
    } finally { temp.close() }
    try { linkSync(stage,path) }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e }
  } finally { unlinkSync(stage) }
}

type Row = Record<string,SQLOutputValue>
function summary(row: Row): Work {
  return {
    id: String(row.id), title: String(row.title), author: String(row.author),
    chars: Number(row.chars), parts: Number(row.parts), version: Number(row.version),
    updatedAt: String(row.updatedAt), deleted: Boolean(row.deleted), original: Boolean(row.original)
  }
}
function detail(row: Row): Detail {
  return { ...summary(row), body: String(row.body), sourceUrl: String(row.sourceUrl),
    lengths: JSON.parse(String(row.lengths)) }
}
function conflict(): never {
  throw new AdminError(409, 'ほかの操作で作品が変更されました。再読み込みしてからお試しください。')
}

export class Library {
  readonly db: DatabaseSync

  constructor(path = libraryPath) {
    if (path !== ':memory:' && !existsSync(path)) initialise(path)
    this.db = new DatabaseSync(path)
    if (path === ':memory:') schema(this.db)
    this.db.exec('PRAGMA busy_timeout=3000')
    if (this.db.prepare('PRAGMA application_id').get()?.application_id !== applicationId ||
        this.db.prepare('PRAGMA user_version').get()?.user_version !== schemaVersion) {
      this.close()
      throw new Error('既存の管理データの形式が異なります。上書きせず停止しました。')
    }
    // The current revision lives in works. Untouched books need no additional rows.
    // Duplicated archive texts, e.g. for a metadata change or trash, share one blob.
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS history_text (
        digest TEXT PRIMARY KEY, compressed BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS history (
        id TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL, chars INTEGER NOT NULL,
        parts INTEGER NOT NULL, version INTEGER NOT NULL, updatedAt TEXT NOT NULL,
        deleted INTEGER NOT NULL, original INTEGER NOT NULL, sourceUrl TEXT NOT NULL,
        lengths TEXT NOT NULL, digest TEXT NOT NULL REFERENCES history_text(digest),
        nextAction TEXT NOT NULL, nextSource INTEGER,
        PRIMARY KEY(id,version)
      ) STRICT;
    `)
  }

  list(): Work[] {
    return this.db.prepare('SELECT ' + columns + ' FROM works ORDER BY rowid').all().map(summary)
  }

  get(id: string): Detail {
    const row = this.db.prepare('SELECT ' + all + ' FROM works WHERE id=?').get(id)
    if (!row) throw new AdminError(404, '作品が見つかりません。')
    return detail(row)
  }

  history(id: string): Revision[] {
    const rows = this.db.prepare(`
      SELECT r.*,h.nextAction,h.nextSource FROM (
        SELECT ${columns} FROM works WHERE id=?
        UNION ALL SELECT ${columns} FROM history WHERE id=?
      ) r LEFT JOIN history h ON h.id=r.id AND h.version=r.version-1
      ORDER BY r.version DESC`).all(id,id)
    if (!rows.length) throw new AdminError(404,'作品が見つかりません。')
    return rows.map(row=>{
      const w=summary(row)
      // Existing versions pre-dating this feature may have no earlier snapshot.
      const initial = w.version!==1 ? 'baseline' : w.original ? 'import' : 'add'
      return {...w,action:(row.nextAction??initial) as HistoryAction,
        restoredFrom:row.nextSource===null?null:Number(row.nextSource)}
    })
  }

  revision(id: string, version: number): Detail {
    const row = this.db.prepare(`SELECT ${all} FROM works WHERE id=? AND version=?`).get(id,version)
    if (row) return detail(row)
    const archived=this.db.prepare(`
      SELECT h.*, t.compressed FROM history h JOIN history_text t ON t.digest=h.digest
      WHERE h.id=? AND h.version=?`).get(id,version)
    if (!archived) throw new AdminError(404,'指定された版が見つかりません。')
    const bytes=gunzipSync(archived.compressed as Uint8Array,{maxOutputLength:16_000_000})
    if (createHash('sha256').update(bytes).digest('hex')!==archived.digest) {
      throw new AdminError(500,'保存した本文を確認できませんでした。')
    }
    return detail({...archived,body:bytes.toString('utf8')})
  }

  // Store the outgoing revision and change the current row as a single transaction.
  private change<T>(id:string,expected:number|undefined,action:HistoryAction,source:number|null,
                    update:(previous:Detail)=>T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const previous=this.get(id)
      if(previous.version!==expected)conflict()
      const digest=createHash('sha256').update(previous.body).digest('hex')
      if(!this.db.prepare('SELECT 1 FROM history_text WHERE digest=?').get(digest)){
        this.db.prepare('INSERT INTO history_text VALUES(?,?)').run(digest,gzipSync(previous.body))
      }
      this.db.prepare(`INSERT INTO history (${columns},sourceUrl,lengths,digest,nextAction,nextSource)
        SELECT ${columns},sourceUrl,lengths,?,?,? FROM works WHERE id=?`).run(digest,action,source,id)
      const result=update(previous)
      this.db.exec('COMMIT')
      return result
    } catch(error){
      if(this.db.isTransaction)this.db.exec('ROLLBACK')
      throw error
    }
  }

  restore(id:string,version:number,target:number): Detail {
    if(!Number.isSafeInteger(target)||target<1||target>=version){
      throw new AdminError(400,'復元する過去の版を指定してください。')
    }
    return this.change(id,version,'restore',target,()=>{
      const old=this.revision(id,target)
      // A restored revision becomes active, even if the source was in trash.
      const row=this.db.prepare(`UPDATE works SET title=?,author=?,sourceUrl=?,body=?,chars=?,parts=?,
        lengths=?,deleted=0,updatedAt=?,version=version+1 WHERE id=? AND version=? RETURNING ${all}`)
        .get(old.title,old.author,old.sourceUrl,old.body,old.chars,old.parts,JSON.stringify(old.lengths),
          new Date().toISOString(),id,version)
      if(!row)conflict()
      return detail(row)
    })
  }

  save(input: Draft, id?: string, version?: number): Detail {
    const {title,author,body,sourceUrl} = input
    if (!title.trim() || !author.trim() || !body.trim() || [title,author,body,sourceUrl].some(v=>v.includes('\0'))) {
      throw new AdminError(400, '作品名、著者、本文を確認してください。')
    }
    if(id===undefined)return this.write(input,null)
    return this.change(id,version,'edit',null,previous=>{
      if(previous.deleted)conflict()
      return this.write(input,previous)
    })
  }

  private write({title,author,body,sourceUrl}:Draft,previous:Detail|null): Detail {
    const lengths = previous?.body === body ? previous.lengths : sectionLengths(body)
    const args = [title,author,sourceUrl,JSON.stringify(lengths),lengths.reduce((a,b)=>a+b,0),
      lengths.length,body,new Date().toISOString()]
    const row = previous
      ? this.db.prepare(`UPDATE works SET title=?,author=?,sourceUrl=?,lengths=?,chars=?,parts=?,
          body=?,updatedAt=?,version=version+1 WHERE id=? AND version=? AND deleted=0
          RETURNING ${all}`).get(...args,previous.id,previous.version)
      : this.db.prepare(`INSERT INTO works
          (title,author,sourceUrl,lengths,chars,parts,body,updatedAt,id,original)
          VALUES (?,?,?,?,?,?,?,?,?,0) RETURNING ${all}`).get(...args,'L'+randomUUID())
    if (!row) conflict()
    return detail(row)
  }

  trash(id: string, version: number, deleted: boolean): Work {
    return this.change(id,version,deleted?'trash':'undelete',null,()=>{
      const row = this.db.prepare(`UPDATE works SET deleted=?,updatedAt=?,version=version+1
        WHERE id=? AND version=? AND deleted=? RETURNING ${columns}`)
        .get(Number(deleted),new Date().toISOString(),id,version,Number(!deleted))
      if(!row)conflict()
      return summary(row)
    })
  }

  close() { this.db.close() }
}
