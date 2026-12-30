// Only the staged allowlist is public. Never sync a project directory or overwrite previous objects.
import { createHash } from 'node:crypto'
import { lstatSync,readdirSync,readFileSync } from 'node:fs'
import { join,extname } from 'node:path'
import { articleText } from '../../src/gram-excerpt.ts'
import { check,publicFiles,prefixOf,uiPrefix,uiFiles,groupPrefix,groupFiles,type Gate } from './aws-gate.ts'
import type { AwsConfig, Progress, Release } from './contract.ts'

const types:Record<string,string>={
  '.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.html':'text/html; charset=utf-8','.json':'application/json; charset=utf-8',
  '.ngz':'application/octet-stream','.svg':'image/svg+xml',
  '.txt':'text/plain; charset=utf-8','.xml':'application/xml; charset=utf-8','.webp':'image/webp',
}
function metadata(key:string){
  return {ContentType:types[extname(key)],ServerSideEncryption:'AES256',
    CacheControl:'public, max-age=0, s-maxage='+(key==='index.html'?60:86400)}
}
type Input=Record<string,unknown>
type ObjectInfo={Size?:number,ETag?:string,Key?:string}
export type Storage={
  getPublicAccessBlock(p:Input):Promise<{PublicAccessBlockConfiguration?:Record<string,boolean>}>
  listObjectsV2(p:Input):Promise<{Contents?:ObjectInfo[],IsTruncated?:boolean,NextContinuationToken?:string}>
  putObject(p:Input):Promise<{ETag?:string}>
  headObject(p:Input):Promise<ObjectInfo&Input>
  getObject(p:Input):Promise<{Body?:{transformToByteArray():Promise<Uint8Array>}}>
  destroy():void
}
type Item={size:number,etag:string}
function digest(data:Buffer){
  // Match the ETag returned by S3 for a single AES256 PUT. No multipart objects.
  return '"'+createHash('md5').update(data).digest('hex')+'"'
}
const target=(c:AwsConfig)=>({Bucket:c.bucket,ExpectedBucketOwner:c.account})
async function checkPrivate(client:Storage,c:AwsConfig){
  const block=(await client.getPublicAccessBlock(target(c))).PublicAccessBlockConfiguration
  check(block?.BlockPublicAcls&&block.BlockPublicPolicy&&block.IgnorePublicAcls&&block.RestrictPublicBuckets,
    'S3 の公開ブロック設定を確認してください。')
}
function manifest(release:Release,uiOnly:boolean) {
  check(lstatSync(release.dir).isDirectory(),'配信用ディレクトリがありません。')
  if(uiOnly){
    const files=new Map<string,Item>()
    check(lstatSync(join(release.dir,'assets')).isDirectory()&&lstatSync(join(release.dir,'ngram')).isDirectory()&&/^[\w-]+\.js$/.test(release.js)&&
      /^[\w-]+\.css$/.test(release.css),'配信用の画面ファイル名が不正です。')
    for(const key of uiFiles(release)){
      const path=join(release.dir,key)
      check(lstatSync(path).isFile(),'画面ファイルが通常のファイルではありません。')
      const data=readFileSync(path)
      check(data.length,'画面ファイルが空です。')
      files.set(key,{size:data.length,etag:digest(data)})
    }
    return files
  }
  return scan(release.dir,publicFiles(release),!!release.groups)
}
function scan(dir:string,keys:Iterable<string>,separatePages=false,hashes?:Map<string,string>){
  check(lstatSync(dir).isDirectory(),'配信用ディレクトリがありません。')
  const files=new Map<string,Item>(),remaining=new Set(keys)
  function walk(prefix:string){
    for(const item of readdirSync(join(dir,prefix),{withFileTypes:true})){
      const key=prefix+item.name
      if(separatePages&&key==='pages'&&item.isDirectory())continue
      if(item.isDirectory())walk(key+'/')
      else {
        check(item.isFile() && remaining.delete(key),'許可していない配信ファイルです。')
        const data=readFileSync(join(dir,key))
        if(key.endsWith('.html'))check(data.length,'配信用のHTMLが空です。')
        files.set(key,{size:data.length,etag:digest(data)})
        hashes?.set(key,createHash('sha256').update(data).digest('hex'))
      }
    }
  }
  walk('')
  check(remaining.size===0,'配信ファイルが欠けています。')
  return files
}

async function inventory(client:Storage,c:AwsConfig,prefix:string,remaining:Set<string>,expected?:Map<string,Item>){
  let token:string|undefined
  do {
    const page=await client.listObjectsV2({...target(c),Prefix:prefix,ContinuationToken:token})
    for(const obj of page.Contents??[]){
      check(obj.Key?.startsWith(prefix),'S3 の配信先が異なります。')
      const key=obj.Key!.slice(prefix.length)
      // Rollback to the bootstrap version permits newer releases beside it.
      // Initial installation rejects a bucket already containing such versions.
      if(!prefix&&!expected&&key.startsWith('releases/'))continue
      const item=expected?.get(key)
      check(remaining.delete(key)&&(!expected||(item?.size===obj.Size&&item?.etag===obj.ETag)),
        '同じ版の S3 オブジェクトが配信原稿と異なります。')
    }
    token=page.NextContinuationToken
    check(!page.IsTruncated||token,'S3 一覧の確認が完了しませんでした。')
  }while(token)
}

// The initial CloudFront gate reads from the bucket root. Reproduce the exact
// key order in stage(..., bootstrap=true) before accepting an offline export.
export function bootstrapFiles(r:Release){
  check(!r.groups && /^[a-f0-9]{24}$/.test(r.id),'初回配信用の版を指定してください。')
  const hashes=new Map<string,string>()
  const files=scan(r.dir,publicFiles(r),false,hashes)
  const hash=createHash('sha256')
  function add(key:string){
    const sum=hashes.get(key)
    check(sum,'初回版のファイルが不正です。')
    hash.update(key+'\0').update(sum)
    hashes.delete(key)
  }
  for(const key of ['reader.css','assets/'+r.js,'assets/'+r.css,'books.json','catalog.json',
    'mark.svg','kappa.webp','kokoro.webp','koya.webp','tono.webp','valley.webp','ngram/engine.js'])add(key)
  for(const key of publicFiles(r))if(key.startsWith('texts/'))add(key)
  for(const key of ['index.html','reader.js','robots.txt','sitemap.xml'])add(key)
  for(const key of publicFiles(r))if(key.endsWith('.ngz'))add(key)
  check(!hashes.size&&hash.digest('hex').slice(0,24)===r.id,'書き出し後に配信用ファイルが変わりました。初回版を再出力してください。')
  return {
    count:files.size,
    async uploadTo(client:Storage,c:AwsConfig,log:Progress){
      await checkPrivate(client,c)
      await upload(client,c,r.dir,'',files,log,c.concurrency??32)
    }
  }
}
export async function transfer(client:Storage,c:AwsConfig,r:Release,log:Progress,uiOnly=false){
  const concurrency=c.concurrency??96
  check(Number.isInteger(concurrency)&&concurrency>=1&&concurrency<=160,'S3 の同時送信数を確認してください。')
  await checkPrivate(client,c)
  log(uiOnly?'AWS 公開画面と読書ページを照合中':'AWS 公開ファイルを照合中')
  const files=manifest(r,uiOnly),prefix=uiOnly?uiPrefix(r.id):prefixOf(r.id)
  // Reading pages have their own immutable version, shared by all UI revisions
  // of the same grouping. Validate all local files before sending either set.
  if(r.groups){
    const pages=join(r.dir,'pages')
    const grouped=scan(pages,groupFiles(r))
    log('読書ページを確認中　'+grouped.size.toLocaleString('ja-JP')+' ファイル')
    await upload(client,c,pages,groupPrefix(r),grouped,log,concurrency)
  }
  await upload(client,c,r.dir,prefix,files,log,concurrency)
}
async function upload(client:Storage,c:AwsConfig,dir:string,prefix:string,files:Map<string,Item>,log:Progress,concurrency:number){
  const missing=new Set(files.keys())
  await inventory(client,c,prefix,missing,files)
  let done=files.size-missing.size,failed:unknown
  const report=()=>log('S3 に保存中　'+done.toLocaleString('ja-JP')+' / '+files.size.toLocaleString('ja-JP')+' ファイル')
  report()
  const tasks=missing.values()
  let next=Date.now()+3000
  async function worker(){
    while(!failed){
      const task=tasks.next()
      if(task.done)return
      const key=task.value,item=files.get(key)!
      try{
        const body=readFileSync(join(dir,key))
        const result=await client.putObject({...target(c),Key:prefix+key,...metadata(key),Body:body,IfNoneMatch:'*',
          ContentMD5:Buffer.from(item.etag.slice(1,-1),'hex').toString('base64')})
        check(result.ETag===item.etag,'S3 転送結果が一致しません。')
        done++
        if(Date.now()>=next){report();next=Date.now()+3000}
      }catch(e){failed=e||Error('S3 転送に失敗しました。')}
    }
  }
  await Promise.all(Array.from({length:concurrency},worker))
  if(failed)throw failed
  log('S3 の全ファイル名・サイズ・ETag を照合中')
  const absent=new Set(files.keys())
  await inventory(client,c,prefix,absent,files)
  check(!absent.size,'S3 の配信ファイルに不足があります。')
  const groups=new Set<string>()
  const samples:Array<string>=[]
  for(const key of files.keys()){
    const group=key.endsWith('.ngz')?key.split('/')[2]:/^\d{6}\.html$/.test(key)?'pages':key.split('/')[0]+extname(key)
    if(!groups.has(group)){groups.add(group);samples.push(key)}
  }
  await Promise.all(samples.map(async key=>{
    const meta=await client.headObject({...target(c),Key:prefix+key})
    check(!meta.ContentEncoding&&Object.entries(metadata(key)).every(([k,v])=>meta[k]===v)&&
      meta.ETag===files.get(key)?.etag,'S3 の配信形式が正しくありません。')
  }))
}

// The original data may be at the bucket root, even after several UI updates.
// A matching digest in the publication journal permits bounded spot checks.
// Old journals have no shard digest, so compare every shard before any PUT.
export async function verifyProgramBase(client:Storage,c:AwsConfig,r:Release,gate:Gate,knownDigest:boolean){
  check(gate.dataId!==undefined,'再利用するデータ版を確認してください。')
  await checkPrivate(client,c)
  const base=prefixOf(gate.dataId),index='ngram/'+r.version+'/'
  try{
    if(knownDigest){
      for(const suffix of ['filters/author','uni/000','bi/0000','joins/ffff','routes/fff']){
        const key=index+suffix+'.ngz'
        const head=await client.headObject({...target(c),Key:base+key})
        check(head.ETag===digest(readFileSync(join(r.dir,key))),'索引が一致しません。')
      }
    }else{
      const shards:string[]=[],texts=new Set<string>()
      for(const key of publicFiles(r)){
        if(key.startsWith(index))shards.push(key.slice(index.length))
        if(key.startsWith('texts/'))texts.add(key.slice(6))
      }
      const files=scan(join(r.dir,index),shards)
      const missing=new Set(files.keys())
      await inventory(client,c,base+index,missing,files)
      await inventory(client,c,base+'texts/',texts)
      check(!missing.size&&!texts.size,'配信データに不足があります。')
    }
    for(const n of new Set([1,r.articles])){
      const id=String(n).padStart(6,'0'),key='texts/'+id.slice(0,3)+'/'+id+'.html'
      const request={...target(c),Key:base+key}
      const head=await client.headObject(request)
      const local=readFileSync(join(r.dir,key))
      check(head.ETag,'本文が見つかりません。')
      if(head.ETag!==digest(local)){
        // The old reader may have different markup, compare only its text.
        const {Body}=await client.getObject({...request,IfMatch:head.ETag,Range:'bytes=0-2097151'})
        check(Body&&articleText(Buffer.from(await Body.transformToByteArray()).toString())===articleText(local.toString()),
          '本文が一致しません。')
      }
    }
  }catch{
    throw Error('AWS の公開中の索引・本文を照合できません。接続・権限を確認し、データが異なる場合は「全体の再構築」を選んでください。')
  }
}

export async function verifyRetained(client:Storage,c:AwsConfig,r:Gate){
  await checkPrivate(client,c)
  if(r.groups){
    const pages=new Set(groupFiles(r))
    await inventory(client,c,groupPrefix(r),pages)
    check(pages.size===0,'復元先の読書ページが S3 に揃っていません。')
  }
  if(r.dataId!==undefined){
    check(r.dataId===''||/^[\da-f]{24}$/.test(r.dataId),'復元するデータの版番号が不正です。')
    const ui=new Set(uiFiles(r))
    await inventory(client,c,uiPrefix(r.id),ui)
    check(ui.size===0,'復元先の画面が S3 に揃っていません。')
  }
  // The base contains its own original Vite asset names, not the active overlay's.
  const remaining=new Set(publicFiles({...r,...r.dataAssets}))
  await inventory(client,c,prefixOf(r.dataId??r.id),remaining)
  check(remaining.size===0,'復元先のファイルが S3 に揃っていません。')
}
