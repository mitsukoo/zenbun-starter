// In-memory form of grams → privacy-sets → scale-repack → scale-routes.
// The published reader consumes the same non-positional format. Neither temporary
// occurrence lists nor the old positional compression format leave the process.
import {gzipSync} from 'node:zlib'
import {biBuckets, biShard, pathFor, radix, stride, uniBuckets, uniShard} from '../src/gram-codec.ts'
import {verificationLimit} from '../src/privacy-codec.ts'
import {fileFor, slot, splitLimit} from '../src/scale-codec.ts'

type Emit = (key:string,data:Uint8Array)=>void
type Row = {body:string;author:string}
const routeDF = 48
const pairBuckets = 32768, joinBuckets = 65536
const empty = Buffer.alloc(0)
class Bytes {
  data = empty
  n = 0
  ensure(count:number) {
    if(this.n+count <= this.data.length)return
    const next=Buffer.allocUnsafe(Math.max(64,this.data.length*2,this.n+count))
    this.data.copy(next,0,0,this.n)
    this.data=next
  }
  put(n:number) {
    this.ensure(5)
    while(n>=128){this.data[this.n++]=n|128;n>>>=7}
    this.data[this.n++]=n
  }
  append(src:Buffer,from:number,n:number) {
    this.ensure(n)
    src.copy(this.data,this.n,from,from+n)
    this.n+=n
  }
  raw() { return this.data.subarray(0,this.n) }
}

function flush(buffers:Bytes[], kind:'bi'|'joins'|'routes', emit:Emit) {
  const level=kind==='routes'?6:5
  const blank=gzipSync(empty,{level})
  for(let i=0;i<buffers.length;i++){
    const path=kind==='routes' ? 'routes/'+i.toString(16).padStart(3,'0')+'.ngz' : fileFor(kind,i)
    const buf=buffers[i]
    emit(path,buf.n?gzipSync(buf.raw(),{level}):blank)
    buf.data=empty
  }
}

type Chain={first:number;last:number}
type Group={id:number;ids:number[];first:number;anchor:number;inherit:number}

export function authorColumn(rows:Row[]){
  const authors=new Map<string,number>()
  const codes=Buffer.alloc(rows.length)
  for(let i=0;i<rows.length;i++){
    const r=rows[i]
    if(!authors.has(r.author))authors.set(r.author,authors.size)
    if(authors.size>256)throw Error('公開版の著者フィルターは256名までです。')
    codes[i]=authors.get(r.author)!
  }
  const names=Buffer.from(JSON.stringify([...authors.keys()])+'\n')
  return gzipSync(Buffer.concat([names,codes]),{level:6})
}

export function buildIndex(rows:Row[],emit:Emit,stage:(s:string)=>void):void {
  stage('著者と1文字・2文字の索引を作成')
  // UTF-16 code units are an upper bound for the code point positions below.
  const capacity=rows.reduce((n,r)=>n+r.body.length,0)
  if(capacity>=0xffffffff)throw Error('索引の文字位置の上限を超えました。')
  emit('filters/author.ngz',authorColumn(rows))

  // Position zero terminates a chain. A chain is sorted by article, then offset.
  // Each starting position belongs to at most one sequence at a given length.
  const article=new Uint32Array(capacity+2), next=new Uint32Array(capacity+2)
  const singles=Array.from({length:uniBuckets},()=>new Map<number,{last:number;body:Bytes}>())
  const pairs=Array.from({length:biBuckets},()=>new Map<number,Chain>())
  let pos=0
  for(let i=0;i<rows.length;i++){
    const doc=i+1, start=pos
    let prev=-1
    for(const ch of rows[i].body){
      const cp=ch.codePointAt(0)!
      const single=singles[uniShard(cp)]
      let record=single.get(cp)
      if(!record){record={last:0,body:new Bytes()};single.set(cp,record)}
      if(record.last!==doc){record.body.put(doc-record.last);record.last=doc}
      if(prev>=0){
        const shard=pairs[biShard(prev,cp)], key=prev*radix+cp
        const chain=shard.get(key)
        if(chain){next[chain.last]=pos;chain.last=pos}
        else shard.set(key,{first:pos,last:pos})
      }
      article[++pos]=doc
      prev=cp
    }
    if(pos===start||pos-start>=stride)throw Error('1節の文字数が規格外です。節 '+doc)
  }
  for(const [shard,map] of singles.entries()){
    const block=new Bytes()
    for(const [cp,{body}] of map){
      block.put(cp);block.put(body.n);block.append(body.data,0,body.n)
    }
    emit(pathFor('uni',shard),gzipSync(block.raw(),{level:6}))
    map.clear()
  }
  const routes=Array.from({length:biBuckets},()=>new Bytes())
  const bi=Array.from({length:pairBuckets},()=>new Bytes())
  const joins=Array.from({length:biBuckets},()=>new Bytes())
  const payload=new Bytes()
  let token=0
  function add(a:number,b:number,first:number,layer:Group[],left?:Group){
    const ids:number[]=[]
    let prev=0
    for(let p=first;p;p=next[p]){
      const doc=article[p]
      if(doc!==prev){ids.push(doc);prev=doc}
    }
    const t=ids.length>verificationLimit ? ++token : 0
    payload.n=0
    payload.put(t)
    prev=0
    for(const doc of ids){payload.put(doc-prev);prev=doc}
    const short=payload.n<=splitLimit
    const target=left ? (left.inherit>=0 ? left.inherit : slot(a,b,'joins')) : slot(a,b,'bi')
    const anchor=left ? left.anchor : biShard(a,b)
    if(t){
      layer.push({id:t,ids,first,anchor,inherit:left&&short?target:-1})
      if(ids.length>=routeDF){
        const route=routes[anchor]
        route.put(a);route.put(b);route.put(t*4+(left?0:2)+Number(short))
      }
    }
    // Retain the old join shard order for byte-for-byte compatible repacking.
    // The 6-byte sorting prefix is internal only and stripped before compression.
    const out=left?joins[biShard(a,b)]:bi[target]
    const head=out.n
    if(left){out.ensure(6);out.n+=6}
    out.put(a);out.put(b);out.put(payload.n);out.append(payload.data,0,payload.n)
    if(left){
      out.data.writeUInt16LE(target,head)
      out.data.writeUInt32LE(out.n-head-6,head+2)
    }
  }
  let groups:Group[]=[]
  for(const map of pairs){
    for(const [key,chain] of map)add(Math.floor(key/radix),key%radix,chain.first,groups)
    map.clear()
  }
  stage('2文字の索引を圧縮')
  flush(bi,'bi',emit)

  const degree=new Uint32Array(pos+2)
  const seen=new Uint32Array(rows.length+1)
  for(let width=3;groups.length;width++){
    if(width<=7||width%10===0)stage('長い検索語の照合用索引を作成（'+width+'文字）')
    const layer:Group[]=[]
    const base=groups[0].id
    for(const g of groups)for(let p=g.first;p;p=next[p])degree[p]=g.id
    for(const left of groups){
      const children=new Map<number,Chain>()
      // Split the old chain in place by the next overlapping sequence.
      // Article ends have no pair, so extensions cannot cross an article boundary.
      for(let p=left.first;p;){
        const following=next[p], right=degree[p+1]
        if(right>=base){ // older layers' token numbers are always below base
          const child=children.get(right)
          if(child){next[child.last]=p;child.last=p}
          else children.set(right,{first:p,last:p})
          next[p]=0
        }
        p=following
      }
      for(const doc of left.ids)seen[doc]=left.id
      for(const [right,chain] of children){
        const rhs=groups[right-base]
        let overlap=0
        for(const doc of rhs.ids)if(seen[doc]===left.id && ++overlap>verificationLimit)break
        if(overlap>verificationLimit)add(left.id,right,chain.first,layer,left)
      }
    }
    groups=layer
  }
  stage('長い検索語の索引と経路表を圧縮')
  const packed=Array.from({length:joinBuckets},()=>new Bytes())
  for(const src of joins){
    for(let i=0;i<src.n;){
      const target=src.data.readUInt16LE(i), n=src.data.readUInt32LE(i+2)
      packed[target].append(src.data,i+6,n)
      i+=6+n
    }
    src.data=empty
  }
  flush(packed,'joins',emit)
  flush(routes,'routes',emit)
}
