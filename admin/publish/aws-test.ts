// No calls to AWS. The optional large test uses an in-memory S3 substitute.
import test from 'node:test'
import {strict as assert} from 'node:assert'
import {runInNewContext} from 'node:vm'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import type {AwsConfig,Release} from './contract.ts'
import {renderGate,parseGate,checkedSource,remoteFor,publicFiles,prefixOf,uiFiles,uiOverlay,uiPrefix,groupFiles,groupPrefix} from './aws-gate.ts'
import {bootstrapFiles,transfer,verifyProgramBase,verifyRetained,type Storage} from './aws-transfer.ts'
import {checkBootstrapGate,firstRelease,parseArgs} from './aws-bootstrap.ts'

const c:AwsConfig={domain:'example.org',bucket:'library-example',region:'us-east-1',
  account:'000000000000',distribution:'D123456',functionName:'collection'}
const release:Release={id:'a'.repeat(24),articles:2,version:'p2-'+'8'.repeat(16),
  dir:'',js:'index-alpha.js',css:'index-beta.css'}
const config={domain:c.domain}
function routing(code:string){
  const fn=runInNewContext(code+'\nhandler')
  return (uri:string,host=config.domain,method='GET',querystring?:Record<string,unknown>)=>
    fn({request:{uri,method,headers:{host:{value:host}},querystring}})
}
test('grouped reading has an isolated cache key for full and UI-only releases',()=>{
  const groups={id:'9'.repeat(24),count:37500}
  const base={...release,articles:152343}
  const next={...base,id:'b'.repeat(24),groups}
  const uri='/texts/000/000003.html'
  const legacy=routing(renderGate(c.domain,base))
  assert.equal(legacy(uri,undefined,'GET',{p:{value:'000001'}}).uri,'/'+prefixOf(base.id)+uri.slice(1))
  for(const g of [next,uiOverlay(base,next)]){
    const code=renderGate(c.domain,g)
    assert(Buffer.byteLength(code)<10240)
    const parsed=parseGate(c.domain,checkedSource(c,remoteFor(c,code)))
    assert.deepEqual(parsed.groups,groups)
    const call=routing(code)
    const read=(value:unknown,path=uri)=>call(path,undefined,'GET',{p:{value}})
    for(const value of ['000001','037500']){
      const req=call(uri,undefined,'HEAD',{p:{value}})
      assert.equal(req.uri,'/'+groupPrefix(g)+value+'.html')
      assert.equal(read(value).uri,req.uri)
      assert.equal(Object.keys(req.querystring).length,0)
    }
    const normal='/'+prefixOf(parsed.dataId??parsed.id)+uri.slice(1)
    assert.equal(call(uri).uri,normal)
    assert.equal(call(uri,undefined,'GET',{v:{value:'test'}}).uri,normal)
    for(const value of [null,{},123456,'','1','000000','037501','../123','000001.html','%300001']){
      assert.equal(read(value).statusCode,404)
    }
    for(const path of ['/','/catalog.json','/reader.js','/texts/001/000003.html','/texts/152/152344.html',
      '/pages/000001.html','/'+groupPrefix(g)+'000001.html']){
      assert.equal(read('000001',path).statusCode,404)
    }
    assert.equal(call(uri,undefined,'GET',{p:{value:'000001',multiValue:[{value:'000001'},{value:'000002'}]}}).statusCode,404)
    assert.equal(call(uri,undefined,'GET',{p:{value:'000001'},q:{value:'x'}}).statusCode,404)
    assert.equal(call(uri,'foreign.example','GET',{p:{value:'000001'}}).statusCode,403)
    assert.equal(call(uri,undefined,'POST',{p:{value:'000001'}}).statusCode,403)
  }
  for(const invalid of [{id:'../oops'},{count:0},{count:152344},{count:0.5}]){
    assert.throws(()=>renderGate(c.domain,{...next,groups:{...groups,...invalid}}))
  }
  assert.throws(()=>renderGate(c.domain,{...next,id:''}))
})
test('CloudFront: public allowlist maps to an immutable namespace, original gate can be restored',()=>{
  for(const id of ['',release.id]){
    const gate=renderGate(c.domain,{...release,id})
    const ref=remoteFor(c,gate)
    assert.equal(checkedSource(c,ref),gate)
    assert.throws(()=>checkedSource({...c,bucket:'other'},ref))
    assert.throws(()=>parseGate(c.domain,gate+'\n// unrelated change'))
    assert.throws(()=>renderGate(c.domain,{...release,id:'../other'}))
    const call=routing(gate)
    const prefix='/'+prefixOf(id)
    assert.equal(call('/').uri,prefix+'index.html')
    assert.equal(call('/',c.domain,'HEAD').uri,prefix+'index.html')
    assert.equal(call('/','foreign.example').statusCode,403)
    assert.equal(call('/',c.domain,'PUT').statusCode,403)
    for(const key of publicFiles(release))assert.equal(call('/'+key).uri,prefix+key)
    for(const key of ['/admin/','/data/local-admin/library.sqlite','/releases/'+release.id+'/index.html',
      '/assets/index-unapproved.js','/texts/000/000003.html','/ngram/'+release.version+'/uni/400.ngz']){
      assert.equal(call(key).statusCode,404)
    }
  }
})
test('program gates preserve the original data origin and route just the program files',()=>{
  let current=parseGate(c.domain,renderGate(c.domain,release))
  for(const id of ['b'.repeat(24),'c'.repeat(24)]){
    const overlay=uiOverlay(current,{...release,id})
    const code=renderGate(c.domain,overlay)
    const ref=remoteFor(c,code)
    assert.equal(ref.key,id)
    current=parseGate(c.domain,checkedSource(c,ref))
    assert.deepEqual(current,overlay)
    assert.equal(current.dataId,release.id)
    const call=routing(code)
    assert.equal(call('/').uri,'/'+uiPrefix(id)+'index.html')
    const ui=new Set(uiFiles(release))
    for(const k of publicFiles(release)){
      assert.equal(call('/'+k).uri,'/'+(ui.has(k)?uiPrefix(id):prefixOf(release.id))+k)
    }
    assert.equal(call('/'+uiPrefix(id)+'index.html').statusCode,404)
    assert.equal(call('/assets/not-public.js').statusCode,404)
    assert.equal(call('/reader.js','other.example').statusCode,403)
  }
  // A regular full release after an overlay uses a single namespace again.
  const full={...release,id:'d'.repeat(24)}
  const code=renderGate(c.domain,full)
  assert.equal(parseGate(c.domain,code).dataId,undefined)
  assert.equal(routing(code)('/reader.css').uri,'/'+prefixOf(full.id)+'reader.css')
  assert.equal(uiOverlay({...release,id:''},full).dataId,'')
  assert.throws(()=>uiOverlay(current,current))
  assert.throws(()=>renderGate(c.domain,{...current,dataId:'invalid'}))
  for(const changes of [{articles:4},{version:'p2-'+'7'.repeat(16)},{js:'../other.js'},{css:'../other.css'}])
    assert.throws(()=>uiOverlay(current,{...full,...changes}))
})
test('legacy five-file program gates still route the original assets and can be upgraded',()=>{
  const legacy={...release,id:'b'.repeat(24),dataId:release.id}
  const source=renderGate(c.domain,legacy)
  const old=parseGate(c.domain,source)
  assert.equal(uiFiles(old).length,5)
  assert.equal(routing(source)('/mark.svg').uri,'/'+prefixOf(release.id)+'mark.svg')
  const next=uiOverlay(old,{...release,id:'c'.repeat(24),js:'index-new.js'})
  const code=renderGate(c.domain,next)
  assert.equal(parseGate(c.domain,code).dataId,release.id)
  assert.equal(routing(code)('/mark.svg').uri,'/'+uiPrefix(next.id)+'mark.svg')
  assert.equal(routing(code)('/assets/index-new.js').uri,'/'+uiPrefix(next.id)+'assets/index-new.js')
  assert.equal(routing(code)('/assets/'+release.js).statusCode,404)
  assert.throws(()=>renderGate(c.domain,{...next,dataAssets:{js:'../x.js',css:'a.css'}}))
})
const block={BlockPublicAcls:true,BlockPublicPolicy:true,IgnorePublicAcls:true,RestrictPublicBuckets:true}
function storage(){
  type Row={Key:string,Size:number,ETag:string,ContentType?:unknown,CacheControl?:unknown,ServerSideEncryption?:unknown}
  const rows=new Map<string,Row>()
  let snapshot:Row[]=[]
  const store:Storage={
    async getPublicAccessBlock(){return {PublicAccessBlockConfiguration:block}},
    async listObjectsV2(p){
      const start=Number(p.ContinuationToken||0)
      if(!start)snapshot=Array.from(rows.values()).filter(item=>item.Key.startsWith(String(p.Prefix)))
      const stop=start+1000
      return {Contents:snapshot.slice(start,stop),IsTruncated:stop<snapshot.length,
        NextContinuationToken:stop<snapshot.length?String(stop):undefined}
    },
    async putObject(p){
      const key=String(p.Key),body=p.Body as Buffer
      assert.equal(p.IfNoneMatch,'*')
      assert(!rows.has(key),'must not overwrite existing keys')
      const md5=createHash('md5').update(body).digest()
      assert.equal(p.ContentMD5,md5.toString('base64'))
      const row={Key:key,Size:body.length,ETag:'"'+md5.toString('hex')+'"',ContentType:p.ContentType,
        CacheControl:p.CacheControl,ServerSideEncryption:p.ServerSideEncryption}
      rows.set(key,row)
      return row
    },
    async headObject(p){return {...rows.get(String(p.Key))}},
    async getObject(){throw Error('unexpected read')},
    destroy(){}
  }
  return {store,rows}
}
test('rollback refuses missing files and public origins',async()=>{
  const {store}=storage()
  await assert.rejects(verifyRetained(store,c,release),/揃っていません/)
  store.getPublicAccessBlock=async()=>({PublicAccessBlockConfiguration:{...block,BlockPublicPolicy:false}})
  await assert.rejects(verifyRetained(store,c,release),/公開ブロック/)
})
test('matching index digest samples data from the full base and tolerates reader template changes',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'aws-index-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const r={...release,id:'b'.repeat(24),dir},gate=uiOverlay(release,r)
  const {store,rows}=storage()
  const prefix=prefixOf(release.id)
  const put=(key:string,bytes:string)=>{
    const Key=prefix+key
    rows.set(Key,{Key,Size:bytes.length,ETag:'"'+createHash('md5').update(bytes).digest('hex')+'"'})
    mkdirSync(join(dir,key,'..'),{recursive:true})
    writeFileSync(join(dir,key),bytes)
  }
  const root='ngram/'+r.version+'/'
  for(const path of ['filters/author','uni/000','bi/0000','joins/ffff','routes/fff'])put(root+path+'.ngz',path)
  const first='texts/000/000001.html',last='texts/000/000002.html'
  const body='<div id="text"><p>作品</p></div></div></article>'
  put(first,'old'+body)
  put(last,body)
  writeFileSync(join(dir,first),'new'+body)
  let reads=0
  store.listObjectsV2=async()=>{throw Error('no full listing for a known digest')}
  store.getObject=async({Key})=>{
    assert.equal(Key,prefix+first)
    reads++
    return {Body:{async transformToByteArray(){return Buffer.from('old'+body)}}}
  }
  const run=()=>verifyProgramBase(store,c,r,gate,true)
  await run()
  assert.equal(reads,1)
  writeFileSync(join(dir,first),body.replace('作品','変更'))
  await assert.rejects(run(),/全体の再構築/)
  writeFileSync(join(dir,first),'old'+body)
  rows.delete(prefix+last)
  await assert.rejects(run(),/全体の再構築/)
  put(last,body)
  rows.delete(prefix+root+'uni/000.ngz')
  await assert.rejects(run(),/全体の再構築/)
})
test('bootstrap or normal release → two renamed programs → restore either previous gate without uploading indices',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'aws-program-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  for(const folder of ['assets','ngram'])mkdirSync(join(dir,folder))
  for(const baseId of ['',release.id]){
    const {store,rows}=storage()
    const base={...release,id:baseId}
    const prefix=prefixOf(baseId)
    for(const key of publicFiles(base)){
      const Key=prefix+key
      rows.set(Key,{Key,Size:1,ETag:'original'})
    }
    const count=rows.size
    const root=remoteFor(c,renderGate(c.domain,base))
    const history=[root]
    const article='texts/000/000001.html',index='ngram/'+base.version+'/filters/author.ngz'
    for(const label of ['b','c']){
      const r={...release,id:label.repeat(24),dir,js:'index-'+label+'.js',css:'index-'+label+'.css'}
      const current=parseGate(c.domain,checkedSource(c,history.at(-1)!))
      const next=uiOverlay(current,r)
      const source=renderGate(c.domain,next)
      const target=remoteFor(c,source)
      assert.deepEqual(parseGate(c.domain,checkedSource(c,target)),next)
      assert.deepEqual(next.dataAssets,{js:base.js,css:base.css})
      assert.equal(next.dataId,baseId)
      for(const k of uiFiles(r))writeFileSync(join(dir,k),label+' '+k)
      await transfer(store,c,r,()=>{},true)
      const call=routing(source)
      assert.equal(call('/assets/'+current.js).statusCode,404)
      for(const k of uiFiles(r)){
        const path=call('/'+k).uri.slice(1)
        assert.equal(path,uiPrefix(r.id)+k)
        assert(rows.has(path))
      }
      for(const k of [article,index,'catalog.json','books.json']){
        assert.equal(call('/'+k).uri,'/'+prefix+k)
        assert.equal(rows.get(prefix+k)?.ETag,'original')
      }
      history.push(target)
      assert.equal(rows.size,count+(history.length-1)*uiFiles(r).length)
    }
    const previous=history[1]
    const restore=async(target:typeof previous)=>{
      const source=checkedSource(c,target)
      await verifyRetained(store,c,parseGate(c.domain,source))
      return routing(source)
    }
    const first=await restore(previous)
    assert.equal(first('/').uri,'/'+uiPrefix(previous.key)+'index.html')
    assert.equal(first('/assets/index-b.js').uri,'/'+uiPrefix(previous.key)+'assets/index-b.js')
    assert.equal(first('/assets/index-c.js').statusCode,404)
    const original=await restore(root)
    assert.equal(original('/').uri,'/'+prefix+'index.html')
    assert.equal(original('/assets/'+base.js).uri,'/'+prefix+'assets/'+base.js)
    rows.delete(prefix+index)
    await assert.rejects(restore(previous),/揃っていません/)
  }
})
test('grouped pages are reusable, resumable and required for rollback',async t=>{
  const {store,rows}=storage()
  const dir=mkdtempSync(join(tmpdir(),'aws-pages-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const base={...release,articles:2002}
  const next={...base,id:'b'.repeat(24),dir,groups:{id:'c'.repeat(24),count:1001}}
  const overlay=uiOverlay(base,next)
  mkdirSync(join(dir,'assets'))
  mkdirSync(join(dir,'ngram'))
  mkdirSync(join(dir,'pages'))
  for(const key of uiFiles(next))writeFileSync(join(dir,key),key)
  const upload=()=>transfer(store,c,next,()=>{},true)
  await assert.rejects(upload(),/欠けています/)
  assert.equal(rows.size,0)
  for(const key of groupFiles(next))writeFileSync(join(dir,'pages',key),key)
  const first=groupPrefix(next)+'000001.html'
  await upload()
  assert.equal(rows.size,next.groups.count+uiFiles(next).length)
  assert.equal(rows.get(first)?.ContentType,'text/html; charset=utf-8')
  rows.delete(first)
  await upload()
  assert(rows.has(first))
  await transfer(store,c,{...next,id:'d'.repeat(24)},()=>{},true)
  assert.equal(rows.size,next.groups.count+2*uiFiles(next).length)
  for(const key of publicFiles(base)){
    const Key=prefixOf(base.id)+key
    rows.set(Key,{Key,Size:1,ETag:'existing'})
  }
  await verifyRetained(store,c,overlay)
  rows.get(first)!.ETag='changed'
  await assert.rejects(upload(),/異なります/)
  rows.delete(first)
  await assert.rejects(verifyRetained(store,c,overlay),/読書ページ/)
  await verifyRetained(store,c,base)
  writeFileSync(join(dir,'pages','private.json'),'must not be published')
  await assert.rejects(upload(),/許可していない/)
  assert(!rows.has(first))
})
test('UI publication is immutable, resumable and both prefixes are required to restore',async t=>{
  const {store,rows}=storage()
  const dir=mkdtempSync(join(tmpdir(),'aws-ui-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const next={...release,id:'b'.repeat(24),dir}
  const overlay=uiOverlay(release,next)
  mkdirSync(join(dir,'assets'))
  mkdirSync(join(dir,'ngram'))
  for(const key of uiFiles(next))writeFileSync(join(dir,key),key)
  writeFileSync(join(dir,'catalog.json'),'not an upload candidate')
  const upload=()=>transfer(store,c,next,()=>{},true)
  await upload()
  const first=uiPrefix(next.id)+'reader.js'
  assert.equal(rows.size,uiFiles(next).length)
  for(const key of uiFiles(next))assert(rows.has(uiPrefix(next.id)+key))
  rows.delete(first)
  await upload()
  assert.equal(rows.size,uiFiles(next).length)
  await assert.rejects(verifyRetained(store,c,overlay),/ファイルが S3 に揃っていません/)
  for(const key of publicFiles(release)){
    const Key=prefixOf(release.id)+key
    rows.set(Key,{Key,Size:1,ETag:'existing'})
  }
  await verifyRetained(store,c,overlay)
  writeFileSync(join(dir,'reader.js'),'changed')
  await assert.rejects(upload(),/異なります/)
  rows.delete(first)
  await assert.rejects(verifyRetained(store,c,overlay),/画面が S3 に揃っていません/)
  await verifyRetained(store,c,release)
})
test('AWS bootstrap is offline by default, checks edition and the exact root gate',t=>{
  assert.equal(parseArgs(['folder']).upload,false)
  assert.equal(parseArgs(['folder','--upload']).upload,true)
  for(const args of [[],['--upload'],['folder','--force'],['folder','--upload','--upload']])
    assert.throws(()=>parseArgs(args))
  const tmp=mkdtempSync(join(tmpdir(),'aws-bootstrap-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const folder=join(tmp,'aws')
  const {dir,...metadata}=release
  mkdirSync(join(folder,'site'),{recursive:true})
  writeFileSync(join(folder,'release.json'),JSON.stringify(metadata))
  const baseline={version:release.version,summary:{articles:release.articles}}
  writeFileSync(join(tmp,'baseline.json'),JSON.stringify(baseline))
  writeFileSync(join(folder,'site','index.html'),'<html data-edition="aws"><link rel="canonical" href="https://example.org/">')
  const boot=firstRelease(folder,c)
  assert.throws(()=>firstRelease(folder,{...c,domain:'other.example'}),/ドメイン/)
  assert.throws(()=>bootstrapFiles(boot),/欠けています/)
  const root={...boot,id:''}
  const remote=(r:Release)=>remoteFor(c,renderGate(c.domain,r))
  checkBootstrapGate(c,boot,remote(root))
  for(const invalid of [release,{...root,articles:3},{...root,js:'other.js'}])
    assert.throws(()=>checkBootstrapGate(c,boot,remote(invalid)),/配信関数/)
  writeFileSync(join(folder,'release.json'),JSON.stringify({...metadata,dir:'../other'}))
  assert.throws(()=>firstRelease(folder,c),/照合できません/)
})
test('full initial export: in-memory S3, MIME, resume, bucket collision and rollback',
 {skip:!process.env.ZENBUN_TEST_AWS_EXPORT},async()=>{
  const {store,rows}=storage()
  const folder=process.env.ZENBUN_TEST_AWS_EXPORT!
  const staged:Release={...JSON.parse(readFileSync(join(folder,'release.json'),'utf8')),dir:join(folder,'site')}
  const batch=bootstrapFiles(staged)
  const install=()=>batch.uploadTo(store,c,()=>{})
  const occupied='releases/other/index.html'
  rows.set(occupied,{Key:occupied,Size:1,ETag:'unrelated'})
  await assert.rejects(install(),/異なります/)
  assert.equal(rows.size,1)
  rows.clear()
  await install()
  assert.equal(rows.size,batch.count)
  assert.equal(rows.get('reader.js')?.ContentType,'text/javascript; charset=utf-8')
  assert.equal(rows.get('reader.css')?.ContentType,'text/css; charset=utf-8')
  assert.equal(rows.get('ngram/'+staged.version+'/filters/author.ngz')?.ContentType,'application/octet-stream')
  rows.delete('index.html')
  await install()
  assert.equal(rows.size,batch.count)
  await verifyRetained(store,c,{...staged,id:''})
  const gate=uiOverlay({...staged,id:''},staged)
  await verifyProgramBase(store,c,staged,gate,false)
  rows.get('ngram/'+staged.version+'/bi/0034.ngz')!.ETag='invalid'
  await assert.rejects(verifyProgramBase(store,c,staged,gate,false),/全体の再構築/)
  rows.get('index.html')!.ETag='wrong'
  await assert.rejects(install(),/異なります/)
})
