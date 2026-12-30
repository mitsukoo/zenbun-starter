// Keep retries inside the search client. No changes to global fetch, the
// HTTP cache policy of successful requests or the static reading pages.
type Source='目録'|'著者索引'|'検索索引'|'本文'
export class SearchFailure extends Error{
  constructor(readonly source:Source,readonly code:number|'通信'|'時間切れ'|'形式',
              readonly until=0,readonly ray=''){
    super(source+' '+code)
  }
}
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
function sourceOf(path:string):Source{
  if(path==='/catalog.json')return '目録'
  if(path.endsWith('/author.ngz'))return '著者索引'
  return path.startsWith('/texts/')?'本文':'検索索引'
}
export function retryDeadline(value:string|null,now:number,defaultSeconds:number){
  const raw=value?.trim()??''
  const time=/^\d+$/.test(raw)?now+Number(raw)*1000:Date.parse(raw)
  return Number.isSafeInteger(time)&&time>now?time:now+defaultSeconds*1000
}
let limit:SearchFailure|undefined
export function restriction(){
  return limit && limit.until>Date.now()?limit:undefined
}
// Revalidate on retry so that a truncated or stale cached asset can heal.
// A server-imposed cooldown also stops sibling requests from retrying.
export async function readSearch<T>(path:string,decode:(r:Response)=>Promise<T>):Promise<T>{
  const source=sourceOf(path)
  for(let attempt=0;;attempt++){
    const active=restriction()
    if(active)throw active
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),6500)
    let response:Response|undefined
    let error:SearchFailure
    try{
      response=await fetch(path,{signal:controller.signal,cache:attempt?'reload':'default',redirect:'error'})
      const ray=response.headers.get('cf-ray')?.match(/^[a-f0-9]{12,24}-[a-z]{3}$/i)?.[0]||''
      if(!response.ok){
        const code=response.status
        const retry=code===429||code===503?retryDeadline(response.headers.get('retry-after'),Date.now(),code===429?60:0):0
        const reason=new SearchFailure(source,code,retry,ray)
        if(retry>Date.now()&&(!limit||limit.until<retry))limit=reason
        throw reason
      }
      return await decode(response)
    }catch(e){
      const timed=controller.signal.aborted
      error=e instanceof SearchFailure?e:new SearchFailure(source,timed?'時間切れ':
        !response||e instanceof TypeError?'通信':'形式')
    }finally{clearTimeout(timer)}
    const {code,until}=error
    if(until>Date.now()||code===429||typeof code==='number'&&code!==408&&code<500)throw error
    if(attempt>=2||attempt>=1&&(code==='時間切れ'||code==='形式')||navigator.onLine===false)throw error
    await pause((attempt?800:240)+Math.random()*100)
  }
}
export function noticeFor(reason:unknown){
  if(!(reason instanceof SearchFailure))return {message:'検索データを処理できませんでした。',detail:'検索処理',until:0}
  const {source,code,until,ray}=reason
  const detail=source+' · '+(typeof code==='number'?'HTTP '+code:code)+(ray?' · '+ray:'')
  let message='通信が途切れました。接続を確認してください。'
  if(code===429)message='短時間のアクセスが多いため、一時的に制限されています。'
  else if(code===401||code===403)message='アクセスが制限されています。時間をおいてお試しください。'
  else if(code==='形式')message='受け取ったデータを読み取れませんでした。'
  else if(code===404||code===410)message='必要なデータが見つかりません。繰り返す場合はページを再読み込みしてください。'
  else if(code==='時間切れ'||code===408)message='通信がタイムアウトしました。'
  else if(typeof code==='number')message='配信元からデータを取得できませんでした。時間をおいてお試しください。'
  return {message,detail,until}
}
