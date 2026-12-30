// Offline only. All requests and Wrangler are replaced, including in the full corpus test.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import type {CloudflareConfig,Release} from './contract.ts'
import {deployCloudflare,inspectCloudflare,publishPages,rollbackCloudflare} from './cloudflare.ts'

function harness(retain=false){
  const root=mkdtempSync(join(tmpdir(),'pages-fixture-'))
  const config:CloudflareConfig={
    domain:'library.example.org',project:'sample-library',account:randomBytes(16).toString('hex'),
    bucket:'sample-private',branch:'main',limiter:'rate-limit',wrangler:join(root,'wrangler.cjs')
  }
  const before:string=randomUUID(), after:string=randomUUID()
  const state={before,after,key:before,posts:0,writes:0,direct:false,limiter:config.limiter}
  const deployments=new Set([before,after])
  const previous=process.env.CLOUDFLARE_API_TOKEN
  const secret=randomBytes(16).toString('hex')
  process.env.CLOUDFLARE_API_TOKEN=secret
  const initial=globalThis.fetch
  const json=(result:unknown)=>Response.json({success:true,result})
  const deployment=(id:string)=>({id,environment:'production',latest_stage:{status:'success'}})
  const marker=join(root,'done')
  const payloads=new Map<string,Uint8Array>()
  globalThis.fetch=async (input,init)=>{
    const url=String(input)
    assert(url.startsWith('https://api.cloudflare.com/client/v4/accounts/'+config.account+'/'))
    assert.equal(new Headers(init?.headers).get('authorization'),'Bearer '+secret)
    if(url.endsWith('/domains/managed'))return json({enabled:state.direct})
    if(url.endsWith('/domains/custom'))return json({domains:[]})
    if(url.endsWith('/domains/'+config.domain))return json({status:'active',name:config.domain})
    if(url.endsWith('/projects/'+config.project)){
      if(existsSync(marker)){
        const selected=readFileSync(marker,'utf8')
        state.key=selected==='ok'?after:selected
        deployments.add(state.key)
        rmSync(marker)
      }
      return json({name:config.project,subdomain:config.project+'.pages.dev',production_branch:config.branch,
        canonical_deployment:deployment(state.key),
        deployment_configs:{production:{r2_buckets:{ARCHIVE:{name:config.bucket}},
          services:{GATE:{service:state.limiter}}}}})
    }
    const id=url.match(/\/deployments\/([\da-f-]+)(?:\/rollback)?$/)?.[1]
    if(id){
      assert(deployments.has(id))
      if(url.endsWith('/rollback')){
        assert.equal(init?.method,'POST')
        state.posts++
        state.key=id
      }
      return json(deployment(id))
    }
    const digest=url.match(/\/objects\/([a-f0-9]{64})\.bin$/)?.[1]
    if(digest){
      if(init?.method==='PUT'){
        const b=init.body
        assert(b instanceof Uint8Array)
        assert.equal(new Headers(init.headers).get('if-none-match'),'*')
        assert.equal(createHash('sha256').update(b).digest('hex'),digest)
        payloads.set(digest,b)
        state.writes++
        return new Response(null)
      }
      const b=payloads.get(digest)
      if(!b)return new Response(null,{status:404})
      if(!retain)payloads.delete(digest)
      return new Response(new Uint8Array(b))
    }
    throw Error('unexpected local request')
  }
  return {config,state,marker,secret,root,payloads,close:()=>{
    globalThis.fetch=initial
    if(previous===undefined)delete process.env.CLOUDFLARE_API_TOKEN
    else process.env.CLOUDFLARE_API_TOKEN=previous
    rmSync(root,{recursive:true,force:true})
  }}
}

test('Pages checks private bucket and bindings, rejects stale state, restores in either direction',async()=>{
  const {config,state,secret,close}=harness()
  try{
    state.direct=true
    await assert.rejects(inspectCloudflare(config),/非公開設定/)
    state.direct=false
    state.limiter='another-worker'
    await assert.rejects(inspectCloudflare(config),/接続先/)
    state.limiter=config.limiter
    const a=await inspectCloudflare(config)
    assert.equal(a.key,state.before)
    state.key=state.after
    const b=await inspectCloudflare(config)
    await assert.rejects(rollbackCloudflare(config,a,b,()=>{}),/変わっています/)
    await assert.rejects(rollbackCloudflare(config,b,{...a,key:'../invalid'},()=>{}),/特定/)
    assert.equal(state.posts,0)
    const restored=await rollbackCloudflare(config,b,a,()=>{})
    assert.equal(restored.key,a.key)
    assert.deepEqual(restored.prior,b)
    const current=await rollbackCloudflare(config,restored,b,()=>{})
    assert.equal(current.key,b.key)
    assert(!JSON.stringify(current).includes(secret))
    assert.equal(current.prior?.prior,undefined)
    assert.equal(state.writes,0)
    assert.equal(state.posts,2)
  }finally{close()}
})

test('offline deployment packs the original corpus, verifies the private worker, captures preceding Pages release',
  {skip:process.env.FULL_CF_TEST!=='1'},async()=>{
    const {config,state,marker,secret,close}=harness()
    try{
      const release:Release={...JSON.parse(readFileSync('deploy/public/release.json','utf8')),
        id:randomBytes(12).toString('hex'),dir:resolve('data/sites/publication')}
      const logs:string[]=[]
      writeFileSync(config.wrangler,[
        '#!/usr/bin/env node',
        "const fs=require('node:fs'), assert=require('node:assert/strict')",
        "const script=fs.readFileSync('site/_worker.js','utf8')",
        "assert(!script.includes(process.env.CLOUDFLARE_API_TOKEN))",
        "assert(script.includes('max-age=0, s-maxage=86400'))",
        "assert(script.includes('release.id'))",
        "assert(!fs.existsSync('site/packs') && !fs.existsSync('site/texts'))",
        "assert(fs.readFileSync('site/_headers','utf8').includes('noindex'))",
        "assert.equal(JSON.parse(fs.readFileSync('wrangler.json')).services[0].binding,'GATE')",
        "fs.writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,JSON.stringify({type:'pages-deploy',deployment_id:"+JSON.stringify(state.after)+"}))",
        'fs.writeFileSync('+JSON.stringify(marker)+",'ok')"
      ].join('\n'),{mode:0o700})
      const result=await deployCloudflare(config,release,null,m=>logs.push(m))
      assert.equal(result.key,state.after)
      assert.equal(result.prior?.key,state.before)
      assert(!JSON.stringify([result,logs]).includes(secret))
      assert.equal(state.writes,73)
    }finally{close()}
  })

// Exercise the same private packer, Pages output and rollback path as a real
// deployment. Only staged input, the API and the Wrangler executable are fake.
test('Pages switches JS/CSS twice without R2 writes, restores the preceding program and rebuilds',async()=>{
  const {config,state,marker,root,payloads,close}=harness(true)
  const log=()=>{}
  try{
    writeFileSync(config.wrangler,[
      "const fs=require('node:fs'), id=require('node:crypto').randomUUID()",
      "fs.cpSync('site',require('node:path').join("+JSON.stringify(root)+",id),{recursive:true})",
      "fs.writeFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,JSON.stringify({type:'pages-deploy',deployment_id:id}))",
      'fs.writeFileSync('+JSON.stringify(marker)+',id)'
    ].join('\n'))
    const index=Buffer.from('sample index')
    const publish=(program:string,text:string,uiOnly:boolean,prior:Awaited<ReturnType<typeof inspectCloudflare>>)=>{
      const js='index-'+program+'.js',css='index-'+program+'.css'
      const release:Release={id:randomBytes(12).toString('hex'),version:'p2-'+'b'.repeat(16),
        dir:join(root,'source'),js,css,articles:1}
      return publishPages(config,release,prior,log,uiOnly,key=>{
        if(key.endsWith('.ngz'))return index
        if(key.startsWith('texts/'))return Buffer.from(text)
        if(key==='catalog.json')return Buffer.from('{"series":[[1,"test"]]}')
        if(key==='index.html')return Buffer.from('assets/'+js+' assets/'+css)
        return Buffer.from(key)
      })
    }
    function checkProgram(program:string){
      const site=join(root,state.key)
      const js='assets/index-'+program+'.js',css='assets/index-'+program+'.css'
      assert.equal(readFileSync(join(site,'index.html'),'utf8'),js+' '+css)
      for(const key of [js,css])assert.equal(readFileSync(join(site,key),'utf8'),key)
      assert(!existsSync(join(site,'texts')))
      const worker=readFileSync(join(site,'_worker.js'),'utf8')
      const tables=JSON.parse(worker.split('const packs=')[1])
      assert.equal(tables.length,1)
      const pack=payloads.get(tables[0].key.slice(0,-4))
      assert(pack)
      const b=Buffer.from(pack)
      return b.subarray(b.readUInt32LE(0),b.readUInt32LE(4)).toString()
    }
    const first=await inspectCloudflare(config)
    await assert.rejects(publish('missing','本文',true,first),/全体の再構築/)
    assert.equal(state.writes,0)
    assert.equal(state.key,first.key)
    const base=await publish('original','本文',false,first)
    assert.equal(state.writes,1)
    assert.equal(checkProgram('original'),'本文')
    const a=await publish('new','本文',true,base)
    assert.equal(checkProgram('new'),'本文')
    const b=await publish('newer','本文',true,a)
    assert.equal(checkProgram('newer'),'本文')
    assert.equal(b.prior?.key,a.key)
    await assert.rejects(publish('mismatch','別の本文',true,b),/全体の再構築/)
    assert.equal(state.key,b.key)
    assert.equal(state.writes,1)
    const restored=await rollbackCloudflare(config,b,a,log)
    assert.equal(restored.key,a.key)
    assert.equal(checkProgram('new'),'本文')
    const rebuilt=await publish('new','本文',false,restored)
    assert.notEqual(rebuilt.key,restored.key)
    assert.equal(checkProgram('new'),'本文')
    assert.equal(state.writes,1)
    const edited=await publish('new','更新した本文',false,rebuilt)
    assert.equal(checkProgram('new'),'更新した本文')
    assert.equal(state.writes,2)
    await rollbackCloudflare(config,edited,rebuilt,log)
    assert.equal(checkProgram('new'),'本文')
    assert.equal(state.writes,2)
    assert.equal(state.posts,2)
  }finally{close()}
})
