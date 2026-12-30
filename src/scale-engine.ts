import {articleText,highlight} from './gram-excerpt.ts'
import {gunzipSync} from 'fflate'
import {parseTerms,uniShard,biShard,pathFor,Cursor} from './gram-codec.ts'
import {verificationLimit} from './privacy-codec.ts'
import {list,lookup,common,slot,fileFor} from './scale-codec.ts'
import type {Detail,Filters} from './search.ts'
declare const __GRAM_ROOT__:string
declare const __ARTICLE_COUNT__:number
declare const __FILTERS__:Record<'prefecture'|'category',string[]>
declare const __PUBLICATION__:boolean
const cap=__ARTICLE_COUNT__
const budget=2*1024*1024
const shards=new Map<string,Uint8Array>()
const pending=new Map<string,Promise<Uint8Array>>()
let used=0
async function load(path:string){
  const cached=shards.get(path)
  if(cached){shards.delete(path);shards.set(path,cached);return cached}
  const inflight=pending.get(path)
  if(inflight)return inflight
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
type Column={names:string[],codes:Uint8Array}
let authors:Promise<Column>|undefined
function authorTable(){
  return authors??=load('filters/author.ngz').then(bytes=>{
    const nl=bytes.indexOf(10)
    if(nl<0||bytes.length-nl-1!==cap)throw Error('分類データの不一致')
    const names:string[]=JSON.parse(new TextDecoder().decode(bytes.subarray(0,nl)))
    return {names,codes:bytes.subarray(nl+1)}
  }).catch(e=>{authors=undefined;throw e})
}
export async function prepare(){await authorTable()}
const empty=new Uint32Array(0)
async function facets(selected:Partial<Filters>):Promise<Uint32Array[]>{
  return Promise.all((['prefecture','category'] as const).filter(k=>selected[k]).map(async key=>{
    const code=__FILTERS__[key].indexOf(selected[key]!)
    if(code<0)return empty
    const bytes=await load('filters/'+key+'-'+code+'.ngz')
    return list(new Cursor(bytes),bytes.length,cap)
  }))
}
type Article={body:string;prefecture?:string;category?:string}
const pages=new Map<string,Article>(),inFlight=new Map<string,Promise<Article>>()
let chars=0
function attr(html:string,key:string){
  // Read only metadata from the fixed template, never inject HTML.
  const end=html.indexOf('" data-pagefind-filter="'+key+'[data-v]"')
  const start=html.lastIndexOf('data-v="',end)
  if(start<0||end<=start)throw Error('分類データがありません')
  return html.slice(start+8,end)
}
function article(url:string){
  const cached=pages.get(url)
  if(cached){pages.delete(url);pages.set(url,cached);return Promise.resolve(cached)}
  const pending=inFlight.get(url)
  if(pending)return pending
  const item=fetch(url).then(async response=>{
    if(!response.ok)throw Error('記事の読み込み失敗')
    const html=await response.text()
    const doc:Article={body:articleText(html),...(!__PUBLICATION__?{prefecture:attr(html,'prefecture'),category:attr(html,'category')}:{})}
    pages.set(url,doc)
    chars+=doc.body.length
    while(pages.size>384||chars>512*1024){
      const key=pages.keys().next().value!
      chars-=pages.get(key)!.body.length
      pages.delete(key)
    }
    return doc
  }).finally(()=>inFlight.delete(url))
  inFlight.set(url,item)
  return item
}
const urlOf=(n:number)=>{
  const id=String(n).padStart(6,'0')
  return '/texts/'+id.slice(0,3)+'/'+id+'.html'
}
type Match=ReturnType<typeof lookup>
type Route={token:number;bucket:number;left:number;right:number;route:number;next:number;bytes:Uint8Array}
function navigate(bytes:Uint8Array,a:number,b:number,bi:boolean,parent=-1):Route|null{
  const c=new Cursor(bytes)
  while(c.at<bytes.length){
    const l=c.next(),r=c.next(),field=c.next()
    if(!!(field&2)!==bi||l!==a||r!==b)continue
    const bucket=parent<0?slot(l,r,bi?'bi':'joins'):parent
    return {token:field>>>2,bucket,left:l,right:r,route:parent,next:!bi&&(field&1)?bucket:-1,bytes}
  }
  return null
}
// Routing records are a subset of the existing pair -> token mappings.
// Use only complete layers. An absent route always falls back to postings.
async function routePlan(cp:number[]){
  if(cp.length<4||cp.length>32)return null
  let row=await Promise.all(cp.slice(1).map(async(b,i)=>{
    const a=cp[i]
    const path='routes/'+biShard(a,b).toString(16).padStart(3,'0')+'.ngz'
    return navigate(await load(path),a,b,true)
  }))
  let last:Route[]|null=null
  while(row.length>1&&row.every(x=>x!==null)){
    const total:Route[]=row
    row=total.slice(1).map((r,i)=>navigate(total[i].bytes,total[i].token,r.token,false,total[i].next))
    if(row.every(x=>x!==null))last=row
  }
  return last
}
async function resolveTerms(terms:string[]){
  const memo=new Map<string,Promise<Match>>()
  function pairs(a:number,b:number,join=false,parent=-1){
    const key=(join?'j':'b')+a+'/'+b
    let work=memo.get(key)
    if(!work){
      const kind=join?'joins':'bi'
      const bucket=parent<0?slot(a,b,kind):parent
      work=load(fileFor(kind,bucket)).then(data=>lookup(data,cap,a,b,join?bucket:-1))
      memo.set(key,work)
    }
    return work
  }
  let sequences=await Promise.all(terms.map(async term=>{
    const cp=Array.from(term,c=>c.codePointAt(0)!)
    if(!cp.length)return [{ids:empty,token:0,inherit:-1}]
    if(cp.length===1){
      const bytes=await load(pathFor('uni',uniShard(cp[0])))
      return [lookup(bytes,cap,cp[0])]
    }
    const plan=await routePlan(cp).catch(()=>null)
    if(plan){
      const resolved=await Promise.all(plan.map(p=>pairs(p.left,p.right,true,p.route)))
      if(resolved.some((m,i)=>m.token!==plan[i].token))throw Error('索引の世代が混在しています')
      return resolved
    }
    return Promise.all(cp.slice(1).map((b,i)=>pairs(cp[i],b)))
  }))
  for(;;){
    const ids=common(sequences.flat().map(m=>m.ids))
    if(!ids.length||sequences.every(x=>x.length===1))return ids
    if(ids.length<=verificationLimit){
      const yes=await Promise.all(Array.from(ids,async id=>{
        const text=(await article(urlOf(id))).body
        return terms.every(t=>text.includes(t))
      }))
      return ids.filter((_,i)=>yes[i])
    }
    sequences=await Promise.all(sequences.map(row=>row.length===1?row:
      Promise.all(row.slice(1).map((rhs,i)=>pairs(row[i].token,rhs.token,true,row[i].inherit)))))
  }
}
let latest:{key:string,promise:Promise<Uint32Array>}|undefined
function candidates(terms:string[]){
  if(!terms.length)return null
  const key=JSON.stringify(terms)
  if(latest?.key===key)return latest.promise
  const promise=resolveTerms(terms).catch(e=>{if(latest?.promise===promise)latest=undefined;throw e})
  latest={key,promise}
  return promise
}
export async function search(q:string|null,options:{filters?:Partial<Filters>}={}){
  const terms=parseTerms(q),selected:Partial<Filters>=__PUBLICATION__?{author:options.filters?.author}:options.filters??{}
  if(!terms.length&&!Object.values(selected).some(Boolean))return {results:[]}
  const [all,table,lists]=await Promise.all([candidates(terms),authorTable(),__PUBLICATION__?[] as Uint32Array[]:facets(selected)])
  if(all)lists.push(all)
  let ids=lists.length?common(lists):null
  if(selected.author){
    const code=table.names.indexOf(selected.author)
    const base=ids,n=base?.length??cap
    const dst=new Uint32Array(n)
    let at=0
    for(let i=0;i<n;i++){
      const id=base?base[i]:i+1
      if(table.codes[id-1]===code)dst[at++]=id
    }
    ids=dst.subarray(0,at)
  }
  const exact=ids??empty
  const pieces=highlight(terms)
  function hit(n:number){
    const id=String(n).padStart(6,'0')
    const url=urlOf(n)
    type Summary=Omit<Detail,'filters'> & {filters:Pick<Detail['filters'],'author'> & Partial<Detail['filters']>}
    function summary():Summary {
      const author=[table.names[table.codes[n-1]]]
      const filters=__PUBLICATION__?{author}:{author,prefecture:[selected.prefecture??''],category:[selected.category??'']}
      return {url,filters,meta:{},excerpt:'',pieces:[]}
    }
    return {id,summary,async data():Promise<Summary>{
      const doc=await article(url),s=summary()
      if(!__PUBLICATION__){s.filters.prefecture=[doc.prefecture!];s.filters.category=[doc.category!]}
      return {...s,pieces:pieces(doc.body)}
    }}
  }
  return {results:{
    length:exact.length,
    slice:(start:number,end:number)=>Array.from(exact.subarray(start,end),hit),
    map<T>(fn:(row:ReturnType<typeof hit>,index:number)=>T){return Array.from(exact,(n,i)=>fn(hit(n),i))}
  }}
}
