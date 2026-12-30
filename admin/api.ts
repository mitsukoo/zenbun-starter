import type { Draft, Detail, Work, Hit, Revision } from './types'
import type { StaticStatus } from './build-info'
import type { PublishRequest, PublishState } from './publish/contract'

async function request<T>(path:string, method='GET', data?:unknown):Promise<T>{
  const res=await fetch('/api/'+path,{
    method,cache:'no-store',headers:{'X-Local-Admin':'1',...(data?{'Content-Type':'application/json'}:{})},
    body:data ? JSON.stringify(data) : undefined,
  }).catch(()=>{ throw new Error('管理室に接続できません。ローカルサーバーを確認してください。') })
  const value=await res.json().catch(()=>{throw new Error('管理室から応答を読み取れませんでした。サーバーを再起動してください。')})
  if(!res.ok)throw new Error(value.error || '操作を完了できませんでした。')
  return value
}

const path=(id:string)=>'works/'+encodeURIComponent(id)
export const api={
  latestProgram:()=>request<{version:string}>('program/latest','POST',{}),
  publications:()=>request<PublishState>('publish'),
  publish:(data:PublishRequest)=>request<PublishState>('publish','POST',data),
  status:()=>request<StaticStatus>('static'),
  build:()=>request<StaticStatus>('static','POST',{}),
  list:()=>request<Work[]>('works'),
  get:(id:string)=>request<Detail>(path(id)),
  history:(id:string)=>request<Revision[]>('history/'+encodeURIComponent(id)),
  revision:(id:string,version:number)=>request<Detail>('history/'+encodeURIComponent(id)+'/'+version),
  restore:(work:Work,target:number)=>request<Detail>('history/'+encodeURIComponent(work.id)+'/'+target,'POST',{version:work.version}),
  save:(draft:Draft,prev:Detail|null)=>prev
    ? request<Detail>(path(prev.id),'PUT',{...draft,version:prev.version})
    : request<Detail>('works','POST',draft),
  trash:(work:Work,deleted:boolean)=>request<Work>(path(work.id),'PATCH',{version:work.version,deleted}),
  search:(query:string)=>request<Hit[]>('search?q='+encodeURIComponent(query))
}
export const num=(n:number)=>n.toLocaleString('ja-JP')
export const size=(text:string)=>Array.from(text).length
export const cover=(name:string)=>({遠野物語:'tono',河童:'kappa',こころ:'kokoro',高野聖:'koya'} as Record<string,string>)[name]
export function shortId(id:string){
  return id.length<=12 ? id : id.slice(0,9)
}
export function safeLink(source:string) {
  try {
    const u=new URL(source)
    if(['http:','https:'].includes(u.protocol)&&!u.username&&!u.password)return u.href
  }catch{ /* incomplete draft */ }
  return ''
}
