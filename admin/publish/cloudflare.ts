// Pages is the only activation point. Immutable R2 objects are private, and are
// retained across updates so the preceding Pages worker can still read them.
import {runWrangler} from './wrangler.ts'
import {createHash} from 'node:crypto'
import {constants, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, join, resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import type {CloudflareConfig, Progress, Release, Remote} from './contract.ts'
import {pageStarts} from '../../scripts/reading-map.ts'

type Deployment = {id:string, environment:string, latest_stage:{status:string}, deployment_trigger?:{metadata?:{commit_message?:string}}}
type Project = {
  name:string, production_branch:string, subdomain:string, canonical_deployment:Deployment,
  deployment_configs:{production:{
    r2_buckets?:Record<string,{name:string}>,services?:Record<string,{service:string}>
  }}
}
const sha=(data:Buffer)=>createHash('sha256').update(data).digest('hex')
function ensure(ok:unknown,msg:string):asserts ok { if(!ok)throw Error(msg) }
const uuid=(s:string)=>/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)
const authError='Cloudflareの認証を確認してください。PagesとR2へのアクセス権が必要です。'

class Cloud {
  readonly project:string
  readonly bucket:string
  private token=''
  constructor(readonly config:CloudflareConfig) {
    const {account,project,bucket,branch,limiter,domain,wrangler}=config
    ensure(/^[0-9a-f]{32}$/.test(account) && /^[a-z0-9.-]+$/.test(domain) &&
      /^[a-z0-9][a-z0-9-]*$/.test(project) && /^[a-z0-9][a-z0-9-]+[a-z0-9]$/.test(bucket) &&
      /^[a-zA-Z0-9][\w-]*$/.test(limiter) && /^[\w][\w./-]*$/.test(branch) &&
      isAbsolute(wrangler),'Cloudflareの公開設定を確認してください。')
    this.project='/pages/projects/'+project
    this.bucket='/r2/buckets/'+bucket
  }
  env():NodeJS.ProcessEnv {
    const {account,configHome}=this.config
    return {...process.env,CLOUDFLARE_ACCOUNT_ID:account,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true',
      ...(configHome?{XDG_CONFIG_HOME:configHome}:{})}
  }
  private async auth(){
    if(this.token)return this.token
    if(process.env.CLOUDFLARE_API_TOKEN)return process.env.CLOUDFLARE_API_TOKEN
    // Never forward stdout, stderr or a raw child error to the history/API.
    try{
      const result=await runWrangler(this.config.wrangler,['auth','token','--json'],{env:this.env(),timeout:60000})
      const value=JSON.parse(result.stdout).token
      ensure(typeof value==='string' && value.length>0,authError)
      return this.token=value
    }catch{throw Error(authError)}
  }
  private async request(path:string,method:'GET'|'PUT'|'POST',data?:Buffer){
    const url='https://api.cloudflare.com/client/v4/accounts/'+this.config.account+path
    for(let i=0;;i++){
      const token=await this.auth()
      let response:Response
      try {
        response=await fetch(url,{
          method,redirect:'error',signal:AbortSignal.timeout(120000),
          headers:{Authorization:'Bearer '+token,...(data?{'Content-Type':'application/octet-stream','If-None-Match':'*'}:{})},
          ...(data?{body:new Uint8Array(data)}:{})
        })
      }catch{
        if(method!=='POST' && i<3){await delay(1000*2**i);continue}
        throw Error('Cloudflare APIとの通信に失敗しました。公開先の状態を確認してください。')
      }
      if(response.ok)return response
      const code=response.status
      const retry=Number(response.headers.get('retry-after'))
      await response.body?.cancel()
      if(code===404 && method==='GET' && path.startsWith(this.bucket+'/objects/'))return null
      if(code===412 && method==='PUT')return null // concurrent creation; verify bytes below
      if(code===401 && method!=='POST' && !process.env.CLOUDFLARE_API_TOKEN && i===0){this.token='';continue}
      if((code===429 || code>=500) && method!=='POST' && i<3){
        await delay(Math.min(60,Math.max(2**i,retry||0))*1000)
        continue
      }
      if(code===403||code===401)throw Error(authError+' (HTTP '+code+')')
      throw Error('Cloudflare '+(path.startsWith(this.bucket)?'R2':'Pages')+' '+method+' に失敗しました（HTTP '+code+'）。')
    }
  }
  async json<T>(path:string,method:'GET'|'POST'='GET'):Promise<T>{
    const result=await (await this.request(path,method))?.json().catch(()=>null)
    ensure(result?.success && result.result,'Cloudflare APIの応答を確認できません。')
    return result.result
  }
  async putVerified(bytes:Buffer,digest:string,existingOnly=false){
    const path=this.bucket+'/objects/'+digest+'.bin'
    let obj=await this.request(path,'GET')
    if(existingOnly)ensure(obj,'非公開の本文または索引が一致しません。プログラムのみの更新を中止しました。配信先と原稿を確認し、必要なら「全体の再構築」を選んでください。')
    if(!obj){
      const ack=await this.request(path,'PUT',bytes)
      await ack?.body?.cancel()
      obj=await this.request(path,'GET')
    }
    ensure(obj && sha(Buffer.from(await obj.arrayBuffer()))===digest,
      'R2の公開データを照合できません。配信先は切り替えません。')
  }
  async current(strict=true):Promise<Deployment>{
    const c=this.config
    const site=await this.json<Project>(this.project)
    const active=site.canonical_deployment
    ensure(site.name===c.project && site.production_branch===c.branch && active?.environment==='production'
      && active.latest_stage?.status==='success' && uuid(active.id),'Cloudflareのプロジェクトか本番ブランチが設定と異なります。')
    if(strict){
      const prod=site.deployment_configs.production
      ensure(prod.r2_buckets?.ARCHIVE?.name===c.bucket && prod.services?.GATE?.service===c.limiter,
        'PagesのR2またはアクセス制限用Workerの接続先が設定と異なります。')
      if(c.domain!==site.subdomain){
        const host=await this.json<{status:string,name:string}>(this.project+'/domains/'+c.domain)
        ensure(host.status==='active' && host.name===c.domain,'Cloudflareの公開ドメインが有効ではありません。')
      }
      const managed=await this.json<{enabled:boolean}>(this.bucket+'/domains/managed')
      const custom=await this.json<{domains:unknown[]}>(this.bucket+'/domains/custom')
      ensure(managed.enabled===false && custom.domains?.length===0,'R2の直接公開が有効です。非公開設定を確認してください。')
    }
    return active
  }
  remote(key:string,prior?:Remote):Remote{
    ensure(uuid(key),'Pagesの公開版を特定できません。')
    const {account,project,branch,bucket,domain,limiter}=this.config
    const state=JSON.stringify({account,project,branch,bucket,domain,limiter})
    return {key,state,...(prior?{prior:{key:prior.key,state:prior.state}}:{})}
  }
  matches(expected:Remote,current:Remote) {
    ensure(expected.key===current.key && expected.state===current.state,
      'Cloudflareの公開中の版か対象設定が変わっています。公開履歴を確認してください。')
  }
}

export async function inspectCloudflare(config:CloudflareConfig):Promise<Remote>{
  const cloud=new Cloud(config)
  return cloud.remote((await cloud.current()).id)
}

// Reuse the reader's packed layout. Keep only a few 8 MiB packs in memory.
type Layout={keys:(release:Release)=>Generator<string>,encode:(parts:Buffer[])=>Buffer}
type Table={first:number,key:string,sizes:string}
const packUrl=new URL('../../deploy/cloudflare/pack.mjs',import.meta.url)
const edgeUrl=new URL('../../deploy/cloudflare/edge.mjs',import.meta.url)

function source(path:string) {
  const dir=resolve(path)
  const seen=new Set<string>()
  function checkDir(parent:string){
    if(seen.has(parent))return
    if(dir!==parent)checkDir(dirname(parent))
    ensure(lstatSync(parent).isDirectory(),'配信用の出力先にリンクがあります。')
    seen.add(parent)
  }
  return (key:string)=>{
    ensure(/^[\w.-]+(?:\/[\w.-]+)*$/.test(key)&&!key.split('/').some(p=>p==='.'||p==='..'),'配信パスが不正です。')
    const path=join(dir,key)
    checkDir(dirname(path))
    if(!constants.O_NOFOLLOW)ensure(lstatSync(path).isFile(),'配信用ファイルを確認してください。')
    const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW)
    try{return readFileSync(fd)}finally{closeSync(fd)}
  }
}
function* packs(layout:Layout,release:Release,read:(k:string)=>Buffer){
  let parts:Buffer[]=[], size=4, first=0
  const flush=()=>{
    const data=layout.encode(parts)
    const sizes=Buffer.alloc(parts.length*2)
    parts.forEach((b,i)=>sizes.writeUInt16LE(b.length,2*i))
    const digest=sha(data)
    const table={first,key:digest+'.bin',sizes:sizes.toString('base64')}
    first+=parts.length
    size=4;parts=[]
    return {data,digest,table}
  }
  for (const k of layout.keys(release)){
    const buf=read(k)
    ensure(buf.length>0 && buf.length<=65535,'Cloudflareの梱包形式で1ファイルが65,535バイトを超えています。')
    if(size+buf.length+4>8*1024*1024)yield flush()
    parts.push(buf)
    size+=buf.length+4
  }
  if(parts.length)yield flush()
  ensure(first===release.articles+103425,'配信用の本文と索引が不足しています。')
}

async function prepare(cloud:Pick<Cloud,'config'|'putVerified'>,r:Release,dir:string,log:Progress,read:(key:string)=>Buffer,uiOnly=false){
  const c=cloud.config
  ensure(isAbsolute(r.dir)&&/^[a-f0-9]{24}$/.test(r.id)&&/^p2-[a-f0-9]{16}$/.test(r.version)
    && /^[\w-]+\.js$/.test(r.js)&&/^[\w-]+\.css$/.test(r.css),'配信用ファイルの識別子を確認してください。')
  const site=join(dir,'site')
  for(const name of ['assets','ngram'])mkdirSync(join(site,name),{recursive:true,mode:0o700})
  const write=(name:string,body:string|Buffer)=>writeFileSync(join(site,name),body,{flag:'wx',mode:0o600})
  // Nothing from the private upload area other than this explicit list is deployed.
  for(const k of ['index.html','catalog.json','books.json','reader.css','reader.js','mark.svg','ngram/engine.js',
    'kappa.webp','kokoro.webp','koya.webp','tono.webp','valley.webp','assets/'+r.js,'assets/'+r.css])write(k,read(k))
  write('robots.txt','User-agent: *\nDisallow: /\n')
  write('404.html','<!doctype html><html lang="ja"><meta charset="utf-8"><title>ページが見つかりません</title><p>ページが見つかりません。<a href="/">検索に戻る</a></p></html>')
  const layout=await import(packUrl.href) as Layout
  const edge=await import(edgeUrl.href) as {headers:Record<string,string>}
  write('_headers','/*\n'+Object.entries(edge.headers).map(([k,v])=>'  '+k+': '+v).join('\n')+
    '\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n')
  write('_routes.json',JSON.stringify({version:1,include:['/texts/*','/ngram/*'],exclude:['/ngram/engine.js']}))
  const starts=pageStarts(readFileSync(join(site,'reader.js'),'utf8'),r.articles,
    JSON.parse(readFileSync(join(site,'catalog.json'),'utf8')).series)
  const tables:Table[]=[]
  const queue=packs(layout,r,read)
  let count=0, stopped=false
  log(uiOnly?'Cloudflareの非公開R2から本文と索引を読み取り、再利用できるか照合しています。':'Cloudflareの非公開R2へ本文と索引を保存・照合しています。')
  async function worker(){
    try{
      while(!stopped){
        const next=queue.next()
        if(next.done)return
        const {data,digest,table}=next.value
        tables.push(table)
        await cloud.putVerified(data,digest,uiOnly)
        if(++count%5===0)log('R2の保存内容を照合中（'+count+'個を確認済み）')
      }
    }catch(e){stopped=true;throw e}
  }
  const done=await Promise.allSettled(Array.from({length:4},worker))
  for(const item of done)if(item.status==='rejected')throw item.reason
  ensure(count===tables.length && count>0,'R2の照合が完了しませんでした。')
  log('R2の全'+count+'個をSHA-256で照合しました。')
  const script=readFileSync(edgeUrl,'utf8').replace('export const headers','const headers')
  const vars={articles:r.articles,version:r.version,id:r.id,starts}
  write('_worker.js',script+'\nconst release='+JSON.stringify(vars)+'\nconst packs='+JSON.stringify(tables)+'\n')
  writeFileSync(join(dir,'wrangler.json'),JSON.stringify({
    name:c.project,pages_build_output_dir:'./site',compatibility_date:'2026-01-01',
    r2_buckets:[{binding:'ARCHIVE',bucket_name:c.bucket}],services:[{binding:'GATE',service:c.limiter}]
  }),{mode:0o600})
}

// Build an offline first-install bundle with exactly the layout used by the publisher.
export async function exportCloudflare(config:CloudflareConfig,r:Release,dir:string){
  const dest=join(dir,'objects')
  mkdirSync(dest,{mode:0o700})
  const stored=new Set<string>()
  await prepare({config,async putVerified(data,digest){
    if(!stored.has(digest)){
      writeFileSync(join(dest,digest+'.bin'),data,{mode:0o600,flag:'wx'})
      stored.add(digest)
    }
  }},r,dir,()=>{},source(r.dir))
}

// A successful switch is recorded before the caller runs browser checks. Parse
// Wrangler's structured result, never its human-readable logs or stderr.
function deployedID(path:string){
  try{
    const records=readFileSync(path,'utf8').trim().split('\n').map(line=>JSON.parse(line))
    const item=records.find(record=>record.type==='pages-deploy' && uuid(record.deployment_id))
    return item?.deployment_id as string|undefined
  }catch{return undefined}
}

async function confirm(cloud:Cloud,prior:Remote,id?:string,message?:string):Promise<Remote>{
  for(let n=0;n<12;n++){
    if(n)await delay(2000)
    let current:Deployment
    try{current=await cloud.current(false)}catch{continue}
    if(current.id===prior.key)continue
    ensure(id ? current.id===id : !!message && current.deployment_trigger?.metadata?.commit_message===message,
      '別のPagesの版に切り替わっています。現在の公開状態を確認してください。')
    return cloud.remote(current.id,prior)
  }
  throw Error('Pagesの切り替えを確認できません。公開中の版と認証状態を確認してください。')
}

export async function deployCloudflare(config:CloudflareConfig,release:Release,previous:Remote|null,log:Progress,uiOnly=false):Promise<Remote>{
  return publishPages(config,release,previous,log,uiOnly,source(release.dir))
}

// The staged filesystem is read only by the outer adapter. Tests can supply the
// same paths in memory without creating a second copy of 103,425 index files.
export async function publishPages(config:CloudflareConfig,release:Release,previous:Remote|null,log:Progress,uiOnly:boolean,read:(key:string)=>Buffer):Promise<Remote>{
  const cloud=new Cloud(config)
  log('Cloudflareの公開先、アクセス制限設定とR2の非公開設定を確認しています。')
  const prior=cloud.remote((await cloud.current()).id)
  if(previous)cloud.matches(previous,prior)
  const dir=mkdtempSync(join(dirname(release.dir),'pages-'))
  try{
    await prepare(cloud,release,dir,log,read,uiOnly)
    cloud.matches(prior,cloud.remote((await cloud.current()).id))
    log('Cloudflare Pagesの本番サイトを切り替えています。')
    const message='Library release '+release.id
    const output=join(dir,'deploy.ndjson')
    try{
      await runWrangler(config.wrangler,['pages','deploy','site','--project-name',config.project,
        '--branch',config.branch,'--commit-message',message,'--commit-dirty=true',
        '--commit-hash',sha(Buffer.from(message)).slice(0,40)],{
        cwd:dir,env:{...cloud.env(),WRANGLER_OUTPUT_FILE_PATH:output,CI:'true'},
        timeout:300000,maxBuffer:4*1024*1024
      })
    }catch{
      // An interrupted reply can still have activated this exact deployment.
      log('Wranglerの完了応答がありません。Pagesで実際の切り替えを確認しています。')
    }
    return await confirm(cloud,prior,deployedID(output),message)
  } finally {
    try{rmSync(dir,{recursive:true,force:true})}
    catch{log('Pagesの作業用フォルダーを削除できませんでした。')}
  }
}

export async function rollbackCloudflare(config:CloudflareConfig,current:Remote,target:Remote,log:Progress):Promise<Remote>{
  const cloud=new Cloud(config)
  cloud.matches(current,cloud.remote((await cloud.current()).id))
  cloud.matches(target,cloud.remote(target.key))
  ensure(target.key!==current.key,'すでにこの版が公開されています。')
  const path=cloud.project+'/deployments/'+target.key
  const archived=await cloud.json<Deployment>(path)
  ensure(archived.id===target.key && archived.environment==='production' && archived.latest_stage?.status==='success',
    '前回の本番版が見つからないため、切り替えを中止しました。')
  log('Pagesの前回の本番版に戻しています。')
  // A previous production deployment is a valid target even after another
  // rollback. No new R2 upload, deletion or second POST on a network timeout.
  try{await cloud.json<Deployment>(path+'/rollback','POST')}
  catch{log('Cloudflareの応答を確認できません。実際の公開状態を照合しています。')}
  return confirm(cloud,current,target.key)
}
