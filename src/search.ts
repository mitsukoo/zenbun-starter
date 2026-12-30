import {createSearch} from './scale-search.ts'
export const keys=['author','prefecture','category'] as const
export type Key=typeof keys[number]
export type Filters=Record<Key,string>
export type Book={title:string;url:string;author:string;index:number}
export type Catalog=Record<Key,string[]> & {articles:number;total:number;works:number;shelves:Book[];scriptBytes:number[];series:[number,string][]}
export type Detail={pieces?:{text:string,mark:boolean}[];url:string;excerpt:string;filters:Record<Key,string[]>;meta:Record<string,string>}
export interface Hit {id:string;summary?:()=>Detail;data:()=>Promise<Detail>}
export type Hits={length:number;slice:(start:number,end:number)=>Hit[]}
export interface Engine {prepare?:()=>Promise<void>;search:(q:string|null,opts:{filters:Partial<Filters>})=>Promise<{results:Hits}>}
const paths={pagefind:'/pagefind/pagefind.js',ngram:'/ngram/engine.js'} as const
export type EngineName=keyof typeof paths
const modules:Partial<Record<EngineName,Promise<Engine>>>={}
async function loadEngine(url:string):Promise<Engine>{
  // A stale or failed dynamic import can stay in Safari's module map.
  // Deploy the runtime inside the versioned UI and reuse the same postings.
  const snapshot=document.querySelector<HTMLMetaElement>('meta[name="search-snapshot"]')?.content
  if(url===paths.ngram && snapshot){
    const spec=/^(p2-[0-9a-f]{16})\/(\d+)$/.exec(snapshot)
    if(!spec)throw Error('検索データの版が不正です')
    const authors=document.querySelector<HTMLMetaElement>('meta[name="search-authors"]')?.content
    return createSearch('/ngram/'+spec[1]+'/',Number(spec[2]),true,undefined,authors)
  }
  return import(/* @vite-ignore */ url)
}
export const getEngine=(name:EngineName)=>modules[name]??=loadEngine(paths[name]).catch(e=>{
  delete modules[name]
  throw e
})
export const pageSize=10
export type Metrics={ms:number;list?:number;dom:number;paint:number;bytes:number;requests:number;estimated:boolean;unknown:boolean;count:number;serial:number}
type Entry=[number,number,number,string]
const worker:Entry[]=[]
window.addEventListener('pf-network',event=>worker.push(...(event as CustomEvent<Entry[]>).detail))
performance.setResourceTimingBufferSize?.(4000)
export function startNetwork(catalog:Catalog,engine:EngineName){
  worker.length=0
  performance.clearResourceTimings?.()
  const first=engine==='pagefind'&&!modules.pagefind
  const start=performance.now()
  return ()=>{
    const entries:Entry[]=performance.getEntriesByType('resource').filter(e=>
      e.startTime>=start && /^\/(?:pagefind|ngram|texts)\//.test(new URL(e.name).pathname)
    ).map(entry=>{
      const r=entry as PerformanceResourceTiming
      return [r.transferSize,r.encodedBodySize,0,r.name]
    })
    let estimated=false,unknown=false,bytes=0,requests=0
    for(const [transfer,encoded,fallback,url] of engine==='pagefind'?[...entries,...worker]:entries){
      const script=url.endsWith('/pagefind.js')?0:url.endsWith('/pagefind-worker.js')?1:-1
      if(!transfer&&encoded>0)continue
      if(transfer>0){bytes+=encoded;requests++}
      else if(fallback || script>=0){bytes+=fallback || catalog.scriptBytes[script];requests++;estimated=true}
      else unknown=true
    }
    if(first){
      for(const [i,name] of ['pagefind.js','pagefind-worker.js'].entries()){
        if(!entries.some(e=>e[3].endsWith('/'+name)) && (i===0||worker.length)){
          estimated=true;requests++;bytes+=catalog.scriptBytes[i]
        }
      }
      if(!worker.length&&entries.length<=2)unknown=true
    }
    return {bytes,requests,estimated,unknown}
  }
}
// どちらの検索方式でも抜粋からは mark 要素とテキストだけを表示する。
export function excerpt(html:string){
  const t=document.createElement('template')
  t.innerHTML=html
  return Array.from(t.content.childNodes,n=>({mark:n.nodeName==='MARK',text:n.textContent??''}))
}
