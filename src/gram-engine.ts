import {eligible,lookup,previewPath} from './preview-format.ts'
import {articleText,highlight} from './gram-excerpt.ts'
import {gunzipSync} from 'fflate'
import {parseTerms,postings,uniShard,biShard,pathFor,intersect,phrase} from './gram-codec.ts'
import type {Detail,Filters,Key} from './search.ts'

declare const __DELIVERY__:'B'|'C'
declare const __GRAM_ROOT__:string
declare const __ARTICLE_COUNT__:number

const budget=4*1024*1024
const shards=new Map<string,Uint8Array>()
const pending=new Map<string,Promise<Uint8Array>>()
let used=0
async function load(path:string){
  const cached=shards.get(path)
  if(cached){shards.delete(path);shards.set(path,cached);return cached}
  const request=pending.get(path)
  if(request)return request
  const run=fetch(__GRAM_ROOT__+path).then(async response=>{
    if(!response.ok)throw Error('索引の読み込み失敗 '+path)
    const bytes=gunzipSync(new Uint8Array(await response.arrayBuffer()))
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
async function termHits(term:string) {
  const cp=Array.from(term,c=>c.codePointAt(0)!)
  if(!cp.length)return []
  if(cp.length===1)return postings(await load(pathFor('uni',uniShard(cp[0]))),cp[0])
  const once=new Map<string,Promise<number[]>>()
  const lists=cp.slice(1).map((b,i)=>{
    const a=cp[i],key=a+','+b
    if(!once.has(key))once.set(key,load(pathFor('bi',biShard(a,b))).then(bytes=>postings(bytes,a,b)))
    return once.get(key)!
  })
  return phrase(await Promise.all(lists))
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
  const path=__DELIVERY__==='B'?__GRAM_ROOT__+'plain/'+url.slice(7,-5)+'.ngz':url
  const item=fetch(path).then(async response=>{
    if(!response.ok)throw Error('記事の読み込み失敗')
    const text=__DELIVERY__==='B'?new TextDecoder().decode(gunzipSync(new Uint8Array(await response.arrayBuffer()))):articleText(await response.text())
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
let latest:{key:string,promise:Promise<{ids:Ids,frequencies:number[]}>}|undefined
function candidates(terms:string[]){
  const key=JSON.stringify(terms)
  if(latest?.key===key)return latest.promise
  const promise=Promise.all(terms.map(termHits)).then(sets=>{
    if(!sets.length){
      const ids=new IdArray(__ARTICLE_COUNT__)
      for(let i=0;i<ids.length;i++)ids[i]=i+1
      return {ids,frequencies:[]}
    }
    const frequencies=sets.map(s=>s.length)
    const sorted=sets.sort((a,b)=>a.length-b.length)
    return {ids:new IdArray(sorted.reduce((a,b)=>intersect(a,b))),frequencies}
  }).catch(e=>{if(latest?.promise===promise)latest=undefined;throw e})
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
  const ids=select(all.ids,selected,table)
  const pieces=highlight(terms)
  // Packs contain only a 108-codepoint window per candidate. Never combine
  // an AND excerpt unless we have the first occurrence of *each* literal.
  const available=__DELIVERY__==='C'&&terms.length>0&&terms.length<=2&&terms.every((t,i)=>eligible(t,all.frequencies[i]))
  let packs:Promise<Uint8Array[]|null>|undefined
  async function snippet(id:number,url:string){
    if(available){
      const loaded=await (packs??=Promise.all(terms.map(t=>load(previewPath(t)))).catch(()=>null))
      if(loaded){
        const matches=loaded.map(bytes=>lookup(bytes,id))
        if(matches.every(m=>m!==undefined)){
          const first=matches.reduce((a,b)=>a.first<=b.first?a:b)
          return pieces(first.text(),true)
        }
      }
    }
    return pieces(await article(url))
  }
  function hit(n:number){
    const id=String(n).padStart(6,'0')
    const url='/texts/'+id.slice(0,3)+'/'+id+'.html'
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
