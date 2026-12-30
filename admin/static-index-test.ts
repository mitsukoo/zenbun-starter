// Run from the project root: node --import tsx --test admin/static-index-test.ts
// Set FULL_INDEX_TEST=1 to additionally compare the untouched 50M corpus.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync,readdirSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {uniShard,pathFor,biShard,Cursor} from '../src/gram-codec.ts'
import {lookup,slot,fileFor} from '../src/scale-codec.ts'
import {buildIndex} from './static-index.ts'

test('publication builder: exact Unicode postings, overlapping joins, inherited slots and route records',()=>{
  const rows=Array.from({length:85},(_,i)=>({
    body:i<52?'漢字の🌲。漢字':i<63?'漢字🌲の':i<70?'の🌲。':i<81?'字の山':'漢字',
    author:i%2?'乙':'甲'
  }))
  const shards=new Map<string,Uint8Array>()
  buildIndex(rows,(k,v)=>shards.set(k,v),()=>{})
  assert.equal(shards.size,103425)
  const raw=(path:string)=>gunzipSync(shards.get(path)!)
  const col=raw('filters/author.ngz'),lf=col.indexOf(10)
  assert.deepEqual(JSON.parse(col.toString('utf8',0,lf)),['甲','乙'])
  assert.deepEqual([...col.subarray(lf+1)],rows.map((_,i)=>i%2))
  const expected=(term:string)=>rows.flatMap((r,i)=>r.body.includes(term)?[i+1]:[])
  const term='漢字の🌲。'
  const chars=Array.from(term)
  const cps=chars.map(x=>x.codePointAt(0)!)
  for(const [i,cp] of cps.entries()){
    const one=lookup(raw(pathFor('uni',uniShard(cp))),rows.length,cp)
    assert.deepEqual(Array.from(one.ids),expected(chars[i]))
  }
  const anchor=biShard(cps[0],cps[1])
  const routes=new Cursor(raw('routes/'+anchor.toString(16).padStart(3,'0')+'.ngz'))
  const tokens=new Set<number>()
  while(routes.at<routes.bytes.length){routes.next();routes.next();tokens.add(routes.next()>>>2)}
  let layer=cps.map(token=>({token,inherit:-1}))
  for(let width=2;layer.length>1;width++){
    const kind=width===2?'bi':'joins'
    layer=layer.slice(1).map((right,i)=>{
      const left=layer[i]
      const target=left.inherit<0?slot(left.token,right.token,kind):left.inherit
      const record=lookup(raw(fileFor(kind,target)),rows.length,left.token,right.token,kind==='joins'?target:-1)
      assert.deepEqual(Array.from(record.ids),expected(chars.slice(i,i+width).join('')))
      if(i===0)assert(tokens.has(record.token))
      return record
    })
  }
})

test('publication builder: byte comparison against every original protected shard',
  {skip:process.env.FULL_INDEX_TEST!=='1'},()=>{
    const raw=readFileSync('data/corpora/release/data/articles.ndjson'), rows=[]
    for(let offset=0;offset<raw.length;){
      const lf=raw.indexOf(10,offset)
      const {body,author}=JSON.parse(raw.toString('utf8',offset,lf<0?raw.length:lf))
      rows.push({body,author})
      offset=lf<0?raw.length:lf+1
    }
    const versions=readdirSync('data/sites/publication/ngram').filter(f=>/^p2-[a-f0-9]{16}$/.test(f))
    assert.equal(versions.length,1)
    const [version]=versions
    let files=0
    buildIndex(rows,(key,data)=>{
      const original=readFileSync('data/sites/publication/ngram/'+version+'/'+key)
      // zlib output may vary by runtime; the decompressed bytes must be identical.
      assert(original.equals(data)||gunzipSync(original).equals(gunzipSync(data)),key)
      files++
    },console.log)
    assert.equal(files,103425)
  })
