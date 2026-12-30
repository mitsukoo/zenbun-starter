// node deploy/cloudflare/pack.mjs /private/path/to/packs [publication-dir] [release.json]
// Only the *.bin objects go into a private bucket. Never serve them as assets.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync} from 'node:fs'
import {join, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const project = fileURLToPath(new URL('../../', import.meta.url))
const maxBytes = 8 * 1024 * 1024
const hash = (data, name='sha256') => createHash(name).update(data).digest('hex')
const json = path => JSON.parse(readFileSync(path, 'utf8'))

// Dense public paths let the edge find one slice without storing text or a
// 255k-path dictionary in code. Each endpoint is a uint32 LE from byte 0.
export function* keys({articles, version}) {
  assert.match(version, /^p2-[a-f0-9]{16}$/)
  assert(Number.isSafeInteger(articles) && articles > 0 && articles < 1e6)
  for (let i = 1; i <= articles; i++) {
    const id = String(i).padStart(6,'0')
    yield 'texts/' + id.slice(0,3) + '/' + id + '.html'
  }
  const root = 'ngram/' + version + '/'
  yield root + 'filters/author.ngz'
  for (const [kind, count, width] of [
    ['uni',1024,3], ['bi',32768,4], ['joins',65536,4], ['routes',4096,3]
  ]) for (let i = 0; i < count; i++) {
    yield root + kind + '/' + i.toString(16).padStart(width,'0') + '.ngz'
  }
}

export function encode(chunks) {
  const table = Buffer.alloc((chunks.length + 1) * 4)
  let offset = table.length
  assert(chunks.length)
  table.writeUInt32LE(offset)
  for (let i = 0; i < chunks.length; i++) {
    assert(chunks[i].length > 0)
    offset += chunks[i].length
    assert(offset <= maxBytes)
    table.writeUInt32LE(offset, (i+1)*4)
  }
  return Buffer.concat([table,...chunks],offset)
}

export function* slices(buf, count) {
  assert(Number.isInteger(count) && count > 0)
  assert(buf.length <= maxBytes)
  let start = buf.readUInt32LE(0)
  assert.equal(start,(count+1)*4)
  for (let i = 1; i <= count; i++) {
    const end = buf.readUInt32LE(i*4)
    assert(start < end && end <= buf.length)
    yield buf.subarray(start,end)
    start = end
  }
  assert.equal(start,buf.length)
}

function* sortedTree(root, prefix='') {
  for (const entry of readdirSync(join(root,prefix),{withFileTypes:true})
    .sort((a,b) => a.name < b.name ? -1 : 1)) {
    const key = prefix + entry.name
    if (entry.isDirectory()) yield* sortedTree(root,key+'/')
    else {
      assert(entry.isFile(),key)
      yield key
    }
  }
}

// Recompute the signed-off publication digest in scripts/publication.ts order.
// Use the extracted bytes from every packed file, and the originals of only
// the small set of unpacked static files that will go straight to Pages.
export function verify(dir, manifest, source, release) {
  assert.equal(manifest.format,1)
  assert.equal(manifest.version,release.version)
  assert.equal(manifest.articles,release.articles)
  const names = keys(manifest)
  const extracted = new Map()
  let sum = 0
  for (const pack of manifest.packs) {
    assert.equal(pack.first,extracted.size)
    assert.match(pack.key,/^[0-9a-f]{64}\.bin$/)
    const buf = readFileSync(join(dir,pack.key))
    assert.equal(buf.length,pack.bytes)
    assert.equal(hash(buf)+'.bin',pack.key)
    assert.equal(hash(buf),pack.sha256)
    assert.equal(hash(buf,'md5'),pack.md5)
    for (const slice of slices(buf,pack.count)) {
      const {done,value} = names.next()
      assert(!done)
      extracted.set(value,createHash('sha256').update(slice).digest())
      sum += slice.length
    }
  }
  assert(names.next().done)
  assert.equal(extracted.size,manifest.files)
  assert.equal(sum,manifest.bytes)
  const digest = createHash('sha256')
  let count = 0
  for (const key of sortedTree(source)) {
    digest.update(key+'\0')
    if (extracted.has(key)) {
      digest.update(extracted.get(key))
      extracted.delete(key)
    } else {
      assert(!key.startsWith('texts/') && (!key.startsWith('ngram/') || key === 'ngram/engine.js'),key)
      const data = readFileSync(join(source,key))
      sum += data.length
      digest.update(createHash('sha256').update(data).digest())
    }
    count++
  }
  assert.equal(extracted.size,0)
  assert.equal(count,release.files)
  assert.equal(sum,release.bytes)
  assert.equal(digest.digest('hex'),release.sha256)
}

export function build(dir, source=join(project,'data/sites/publication'),
    releaseFile=join(project,'deploy/public/release.json')) {
  assert(!resolve(dir).startsWith(resolve(source)+sep) && resolve(dir) !== resolve(source))
  const release = json(releaseFile)
  const {articles,version} = release
  mkdirSync(dir,{recursive:true,mode:0o700})
  const manifest = {format:1,version,articles,files:0,bytes:0,packs:[]}
  let chunks = [], size = 4
  const flush = () => {
    const data = encode(chunks)
    const sha256 = hash(data)
    const key = sha256+'.bin'
    const item = {first:manifest.files,count:chunks.length,key,bytes:data.length,
      sha256,md5:hash(data,'md5')}
    writeFileSync(join(dir,key),data,{mode:0o600})
    manifest.packs.push(item)
    manifest.files += chunks.length
    chunks = []
    size = 4
  }
  for (const key of keys(manifest)) {
    const data = readFileSync(join(source,key))
    assert(data.length && data.length + 8 <= maxBytes,key)
    if (size + data.length + 4 > maxBytes) flush()
    chunks.push(data)
    size += data.length + 4
    manifest.bytes += data.length
  }
  if (chunks.length) flush()
  verify(dir,manifest,source,release)
  const path = join(dir,'manifest.json')
  writeFileSync(path+'.tmp',JSON.stringify(manifest,null,2)+'\n',{mode:0o600})
  renameSync(path+'.tmp',path)
  console.log(JSON.stringify({verified:release.sha256,files:manifest.files,bytes:manifest.bytes,
    objects:manifest.packs.length,packedBytes:manifest.packs.reduce((s,p)=>s+p.bytes,0)}))
  return manifest
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert(process.argv[2],'Usage: node deploy/cloudflare/pack.mjs OUTPUT [SOURCE] [RELEASE]')
  build(...process.argv.slice(2))
}
