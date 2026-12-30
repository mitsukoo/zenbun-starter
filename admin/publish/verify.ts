// Never include responses, manuscripts, queries, URLs or browser traces in the local journal.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { digits, esc, urlFor } from '../../scripts/common.ts'
import { articleText } from '../../src/gram-excerpt.ts'
import type { Change, Progress } from './contract.ts'
import { digest, type Snapshot } from './snapshot.ts'

function check(valid:unknown):asserts valid {
  if(!valid)throw Error('配信データが一致しません。')
}
function originOf(domain:string){
  const origin='https://'+domain
  check(new URL(origin).origin===origin && new URL(origin).hostname===domain)
  return origin
}
async function data(domain:string,path:string,timeout:AbortSignal){
  const res=await fetch(originOf(domain)+path,{
    redirect:'error', credentials:'omit', cache:'no-store',
    signal:AbortSignal.any([timeout,AbortSignal.timeout(10000)])
  })
  check(res.status===200)
  return Buffer.from(await res.arrayBuffer())
}
async function inventory(domain:string,snap:Snapshot,timeout:AbortSignal){
  const [catalog,books,engine]=await Promise.all(['/catalog.json','/books.json','/ngram/engine.js']
    .map(path=>data(domain,path,timeout)))
  const index=JSON.parse(catalog.toString('utf8')), list=JSON.parse(books.toString('utf8'))
  const {works,articles,characters}=snap.summary
  check(index.works===works && index.articles===articles && index.total===characters)
  check(Array.isArray(list)&&list.length===works&&snap.rows.length===works&&index.series.length===works)
  check(/^p2-[a-f0-9]{16}$/.test(snap.version)&&engine.includes('/ngram/'+snap.version+'/'))
  const starts:number[]=[]
  let at=1
  for(const [i,row] of snap.rows.entries()){
    starts.push(at)
    check(list[i].title===row.title&&list[i].author===row.author&&list[i].url===urlFor(digits(at)))
    check(index.series[i][0]===at&&index.series[i][1]===row.title)
    at+=row.parts
  }
  check(at===articles+1)
  return starts
}
// Hash the actual display files independently of the works. Rollback verification
// can then distinguish two programs even when every search result is identical.
export async function shellDigest(read:(path:string)=>Promise<Buffer>){
  const home=await read('/')
  const assets=Array.from(home.toString('utf8').matchAll(/(?:src|href)="(\/assets\/index-[\w-]+\.(?:css|js)(?:\?v=[\w-]+)?)"/g),m=>m[1])
  check(assets.length===2 && assets.some(x=>x.includes('.css')) && assets.some(x=>x.includes('.js')))
  const files=await Promise.all(['/reader.js','/reader.css',...assets,'/ngram/engine.js',
    '/mark.svg','/kappa.webp','/kokoro.webp','/koya.webp','/tono.webp','/valley.webp'].map(path=>read(path)))
  return digest([home,...files].map(bytes=>digest(bytes)).join(''))
}
export function stagedShell(dir:string){
  return shellDigest(async path=>readFileSync(join(dir,path==='/'?'index.html':path.split('?')[0].slice(1))))
}
export async function checkCurrent(domain:string,snap:Snapshot,expected?:string){
  const timeout=AbortSignal.timeout(20000)
  try{
    await inventory(domain,snap,timeout)
    const current=await shellDigest(path=>data(domain,path,timeout))
    check(!expected||expected===current)
    return current
  }
  catch{throw Error('公開先の画面・目録・作品一覧・検索索引を記録した版と照合できません。公開先と配信状態を確認してください。')}
}
async function sample(domain:string,snap:Snapshot,starts:number[],changes:Change[],timeout:AbortSignal,dir?:string){
  const zipped=await data(domain,'/ngram/'+snap.version+'/filters/author.ngz',timeout)
  const bytes=gunzipSync(zipped,{maxOutputLength:4*1024*1024})
  const lf=bytes.indexOf(10)
  check(lf>0&&bytes.length-lf-1===snap.summary.articles)
  const names=JSON.parse(bytes.toString('utf8',0,lf))
  for(const [i,row] of snap.rows.entries()){
    for(let j=0;j<row.parts;j++)check(names[bytes[lf+starts[i]+j]]===row.author)
  }
  // Keep the number of HTML reads small, even for a full-library update.
  const ids=new Map(snap.rows.map((w,i)=>[w.id,i]))
  const changed=changes.filter(c=>c.kind!=='delete').slice(0,3).map(c=>ids.get(c.id)!)
  const sections=new Map<number,number>()
  for(const i of changed){
    sections.set(starts[i],i)
    sections.set(starts[i]+snap.rows[i].parts-1,i)
  }
  sections.set(1,0)
  sections.set(snap.summary.articles,snap.rows.length-1)
  const samples=await Promise.all([...sections].map(async([id,i])=>{
    const path=urlFor(digits(id)),row=snap.rows[i],part=id-starts[i]+1
    const html=(await data(domain,path,timeout)).toString('utf8')
    check(html.includes('<h1>'+esc(row.title)+'</h1><p>'+esc(row.author)+'</p>'))
    check(html.includes('作品ID '+esc(row.id)+'</p>')&&html.includes('第 '+part+' 節　/　'+row.parts+' 節'))
    if(row.sourceUrl)check(html.includes('href="'+esc(row.sourceUrl)+'"'))
    const body=articleText(html)
    check(body.length>0)
    const chars=Array.from(body).length
    check(html.includes(chars.toLocaleString('ja-JP')+' 字</div>'))
    if(row.parts===1){
      check(chars===row.chars)
      if(row.bodyHash!=='initial')check(digest(body)===row.bodyHash)
    }
    if(dir)check(body===articleText(readFileSync(join(dir,path.slice(1)),'utf8')))
    return body
  }))
  const term=samples.map(s=>s.match(/[\p{L}\p{N}]{3,8}/u)?.[0]).find(Boolean)
    ??samples.map(s=>s.match(/[^\s"]/u)?.[0]).find(Boolean)
  check(term)
  return term
}
async function search(domain:string,term:string,timeout:AbortSignal){
  const origin=originOf(domain)
  const env:Record<string,string>={}
  for(const k of ['HOME','USERPROFILE','PATH','TMPDIR','TMP','TEMP','LANG','SystemRoot','WINDIR','LOCALAPPDATA']){
    if(process.env[k])env[k]=process.env[k]!
  }
  const browser=await chromium.launch({env,timeout:12000})
  const stop=()=>{void browser.close().catch(()=>{})}
  timeout.addEventListener('abort',stop,{once:true})
  try{
    timeout.throwIfAborted()
    const p=await browser.newPage({locale:'ja-JP',serviceWorkers:'block'})
    p.setDefaultTimeout(12000)
    let ok=true
    p.on('pageerror',()=>{ok=false})
    await p.route('**/*',async route=>{
      const u=new URL(route.request().url())
      if(u.origin!==origin||u.searchParams.has('q')||route.request().method()!=='GET'){
        ok=false
        return route.abort()
      }
      try {
        // Block off-site redirects as well as direct third-party requests.
        const reply=await route.fetch({maxRedirects:0,timeout:10000,headers:{referer:origin+'/'}})
        if(!reply.ok()){ok=false;await route.abort();return}
        await route.fulfill({response:reply})
      }catch{ok=false;await route.abort().catch(()=>{})}
    })
    await p.goto(origin+'/',{waitUntil:'domcontentloaded'})
    // The app restores the URL once the async catalog has arrived. Filling
    // earlier races that initialization and can submit an empty query.
    await p.locator('form button[type="submit"]:enabled').waitFor()
    await p.locator('.query input').fill(term)
    await p.locator('form button[type="submit"]').click()
    const link=p.locator('.results[aria-busy=false] a.result').first()
    check(await link.locator('mark').first().textContent()===term)
    const article=new URL(await link.getAttribute('href')??'',origin)
    check(article.origin===origin&&/^\/texts\/\d{3}\/\d{6}\.html$/.test(article.pathname)&&
      (!article.search||/^\?p=\d{6}$/.test(article.search)))
    await link.click()
    await p.locator('#text mark').first().waitFor({state:'attached'})
    check(new URL(p.url()).pathname===article.pathname&&new URL(p.url()).search===article.search)
    if(article.search)check(await p.locator('article[data-page-start][data-reading="ready"]').count()===1)
    check((await p.locator('#text mark').allTextContents()).includes(term)&&ok)
  } finally {
    timeout.removeEventListener('abort',stop)
    await browser.close()
  }
}

// After a switch, different CDN nodes may briefly serve different revisions.
export async function verify(domain:string,snap:Snapshot,changes:Change[],log:Progress,dir?:string,expected?:string):Promise<void>{
  const timeout=AbortSignal.timeout(100000)
  let stage=''
  for(const gap of [0,3000,6000,12000,20000,25000,25000]){
    if(gap)await wait(gap,undefined,{signal:timeout}).catch(()=>{})
    if(timeout.aborted)break
    try {
      stage='公開版の目録・作品一覧・索引の版'
      log('動作確認中　'+stage)
      const starts=await inventory(domain,snap,timeout)
      if(expected||dir){
        stage='検索画面と本文ページの表示ファイル'
        log('動作確認中　'+stage)
        const wanted=expected??await stagedShell(dir!)
        check(wanted===await shellDigest(path=>data(domain,path,timeout)))
      }
      stage='著者索引と本文の抜き取り'
      log('動作確認中　'+stage)
      const term=await sample(domain,snap,starts,changes,timeout,dir)
      stage='ブラウザで検索・本文表示・強調表示'
      log('動作確認中　'+stage)
      await search(domain,term,timeout)
      return
    } catch {
      if(timeout.aborted)break
      log('配信の反映を待って再確認します　'+stage)
    }
  }
  throw Error('動作確認が完了しませんでした（'+stage+'）。時間をおいて動作確認を再実行してください。')
}
