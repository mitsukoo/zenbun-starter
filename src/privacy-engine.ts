import {eligible,previewPath} from './preview-format.ts'
import {articleText,highlight} from './gram-excerpt.ts'
import {gunzipSync} from 'fflate'
import {parseTerms,postings,uniShard,biShard,pathFor,intersect} from './gram-codec.ts'
import type {Detail,Filters,Key} from './search.ts'

import {readSet,verificationLimit,joinPath,type Match} from './privacy-codec.ts'
declare const __PREVIEW_DF__:number
declare const __GRAM_ROOT__:string
declare const __ARTICLE_COUNT__:number

const budget=4*1024*1024
const shards=new Map<string,Uint8Array>()
const pending=new Map<string,Promise<Uint8Array>>()
let used=0
const masks=new Map<string,number>()
const decoder=new TextDecoder()
async function load(path:string){
  const cached=shards.get(path)
  if(cached){shards.delete(path);shards.set(path,cached);return cached}
  const request=pending.get(path)
  if(request)return request
  const run=fetch(__GRAM_ROOT__+path).then(async response=>{
    if(!response.ok)throw Error('索引の読み込み失敗 '+path)
    let bytes=gunzipSync(new Uint8Array(await response.arrayBuffer()))
    if(__PREVIEW_DF__>0&&(path.startsWith('uni/')||path.startsWith('bi/'))){
      const end=bytes.indexOf(10)
      if(end<0)throw Error('抜粋マスクの破損')
      const header:Record<string,number>=JSON.parse(decoder.decode(bytes.subarray(0,end)))
      for(const [key,mask] of Object.entries(header))masks.set(key,mask)
      bytes=bytes.slice(end+1)
    }
    shards.set(path,bytes);used+=bytes.byteLength
    while(used>budget){
      const key=shards.keys().next().value!
      used-=shards.get(key)!.byteLength
      shards.delete(key)
    }
    return bytes
  }).finally(()=>pending.delete(path))
  pending.set(path,run)
  return run
}
const keys=['author','prefecture','category'] as const

type Column={names:string[],codes:Uint8Array}
type Table=Record<Key,Column>
let columns:Promise<Table>|undefined
async function readColumn(key:Key){
  const bytes=await load('filters/'+key+'.ngz')
  const nl=bytes.indexOf(10)
  if(nl<0||bytes.length-nl-1!==__ARTICLE_COUNT__)throw Error('分類データの不一致')
  const names:string[]=JSON.parse(new TextDecoder().decode(bytes.subarray(0,nl)))
  return {names,codes:bytes.subarray(nl+1)}
}
// Warm the shared columns alongside the home page. Never block form setup.
// They also supply the clickable result rows before article excerpts arrive.
function classifications(){
  return columns??=Promise.all(keys.map(readColumn)).then(([author,prefecture,category])=>({author,prefecture,category}))
    .catch(e=>{columns=undefined;throw e})
}
export async function prepare(){await classifications()}

// Bounded by both UTF-16 payload and entry count. Pending fetches are shared.
const pages=new Map<string,string>(),inFlight=new Map<string,Promise<string>>()
let chars=0
function article(url:string){
  const cached=pages.get(url)
  if(cached){pages.delete(url);pages.set(url,cached);return Promise.resolve(cached)}
  const pending=inFlight.get(url)
  if(pending)return pending
  const item=fetch(url).then(async response=>{
    if(!response.ok)throw Error('記事の読み込み失敗')
    const text=articleText(await response.text())
    pages.set(url,text)
    chars+=text.length
    while(pages.size>384||chars>512*1024){
      const key=pages.keys().next().value!
      chars-=pages.get(key)!.length
      pages.delete(key)
    }
    return text
  }).finally(()=>inFlight.delete(url))
  inFlight.set(url,item)
  return item
}
type Ids=Uint16Array|Uint32Array
const IdArray=__ARTICLE_COUNT__<=65535?Uint16Array:Uint32Array
// Cache the exact, unfiltered result of only the last query. Paging and
// facet changes never mutate these IDs. A new query replaces the cache.
const urlOf=(n:number)=>{
  const id=String(n).padStart(6,'0')
  return '/texts/'+id.slice(0,3)+'/'+id+'.html'
}
async function resolveTerms(terms:string[]):Promise<Ids>{
  if(!terms.length){
    const all=new IdArray(__ARTICLE_COUNT__)
    for(let i=0;i<all.length;i++)all[i]=i+1
    return all
  }
  const memo=new Map<string,Promise<Match>>()
  function pairs(a:number,b:number,join=false){
    const key=(join?'j':'b')+a+'/'+b
    let work=memo.get(key)
    if(!work){
      const path=join?joinPath(a,b):pathFor('bi',biShard(a,b))
      work=load(path).then(data=>readSet(data,a,b))
      memo.set(key,work)
    }
    return work
  }
  let sequences=await Promise.all(terms.map(async term=>{
    const cp=Array.from(term,c=>c.codePointAt(0)!)
    if(!cp.length)return [{ids:[],token:0}]
    if(cp.length===1){
      const bytes=await load(pathFor('uni',uniShard(cp[0])))
      return [{ids:postings(bytes,cp[0]),token:0}]
    }
    return Promise.all(cp.slice(1).map((b,i)=>pairs(cp[i],b)))
  }))
  // Each round advances from overlapping n-grams to (n+1)-grams.
  // The full-query intersection bounds every pairwise intersection.
  // Whenever > 10 candidates survive, the build created all nonempty
  // matching joins, keyed by exact token IDs, irrespective of hash collisions.
  for(;;){
    const lists=[...new Set(sequences.flat().map(m=>m.ids))].sort((a,b)=>a.length-b.length)
    const ids=lists.reduce((a,b)=>a.length?intersect(a,b):a)
    if(!ids.length||sequences.every(x=>x.length===1))return new IdArray(ids)
    if(ids.length<=verificationLimit){
      const yes=await Promise.all(ids.map(async id=>{
        const text=await article(urlOf(id))
        return terms.every(t=>text.includes(t))
      }))
      return new IdArray(ids.filter((_,i)=>yes[i]))
    }
    sequences=await Promise.all(sequences.map(row=>row.length===1?row:
      Promise.all(row.slice(1).map((rhs,i)=>pairs(row[i].token,rhs.token,true)))))
  }
}
let latest:{key:string,promise:Promise<Ids>}|undefined
function candidates(terms:string[]){
  const key=JSON.stringify(terms)
  if(latest?.key===key)return latest.promise
  const promise=resolveTerms(terms).catch(e=>{if(latest?.promise===promise)latest=undefined;throw e})
  latest={key,promise}
  return promise
}
function select(ids:Ids,selected:Partial<Filters>,table:Table):Ids{
  const checks=keys.filter(k=>!!selected[k]).map(k=>({codes:table[k].codes,value:table[k].names.indexOf(selected[k]!)}))
  if(!checks.length)return ids
  const out=new IdArray(ids.length)
  let n=0
  outer: for(const id of ids){
    for(const col of checks)if(col.codes[id-1]!==col.value)continue outer
    out[n++]=id
  }
  return out.subarray(0,n)
}

export async function search(q:string|null,options:{filters?:Partial<Filters>}={}){
  const terms=parseTerms(q), selected=options.filters??{}
  if(!terms.length&&!keys.some(k=>selected[k]))return {results:[]}
  const [all,table]=await Promise.all([candidates(terms),classifications()])
  const ids=select(all,selected,table)
  const pieces=highlight(terms)
  // Only the first ten unfiltered results of a frequent single term have
  // preview rows. Never request an incomplete preview for an AND search.
  const available=__PREVIEW_DF__>0&&terms.length===1&&all.length>=__PREVIEW_DF__&&eligible(terms[0],all.length)
  const mask=available?(masks.get(terms[0])??0):0
  let pack:Promise<Record<number,string>|null>|undefined
  async function snippet(id:number,url:string){
    const rank=mask?all.subarray(0,10).indexOf(id):-1
    if(rank>=0&&(mask&(1<<rank))){
      const loaded=await (pack??=load(previewPath(terms[0])).then(bytes=>JSON.parse(decoder.decode(bytes))).catch(()=>null))
      if(loaded?.[id])return pieces(loaded[id],true)
    }
    return pieces(await article(url))
  }
  function hit(n:number){
    const id=String(n).padStart(6,'0')
    const url=urlOf(n)
    function summary():Detail {
      const filters={} as Detail['filters']
      for(const k of keys)filters[k]=[table[k].names[table[k].codes[n-1]]]
      return {url,filters,meta:{},excerpt:'',pieces:[]}
    }
    return {id,summary,async data():Promise<Detail>{
      return {...summary(),pieces:await snippet(n,url)}
    }}
  }
  // The UI uses length and slice. The audit API also supports map to
  // stream all IDs, without retaining a closure for every search hit.
  return {results:{
    length:ids.length,
    slice:(start:number,end:number)=>Array.from(ids.subarray(start,end),hit),
    map<T>(fn:(row:ReturnType<typeof hit>,index:number)=>T){return Array.from(ids,(n,i)=>fn(hit(n),i))}
  }}
}
