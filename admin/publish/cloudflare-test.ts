// Offline only. All requests and Wrangler are replaced, including in the full corpus test.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import type {CloudflareConfig,Release} from './contract.ts'
import {deployCloudflare,inspectCloudflare,rollbackCloudflare} from './cloudflare.ts'

function harness(){
  const root=mkdtempSync(join(tmpdir(),'pages-fixture-'))
  const config:CloudflareConfig={
    domain:'library.example.org',project:'sample-library',account:randomBytes(16).toString('hex'),
    bucket:'sample-private',branch:'main',limiter:'rate-limit',wrangler:join(root,'wrangler.cjs')
  }
  const before:string=randomUUID(), after:string=randomUUID()
  const state={before,after,key:before,posts:0,writes:0,direct:false,limiter:config.limiter}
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
      if(existsSync(marker))state.key=after
      return json({name:config.project,subdomain:config.project+'.pages.dev',production_branch:config.branch,
        canonical_deployment:deployment(state.key),
        deployment_configs:{production:{r2_buckets:{ARCHIVE:{name:config.bucket}},
          services:{GATE:{service:state.limiter}}}}})
    }
    const id=url.match(/\/deployments\/([\da-f-]+)(?:\/rollback)?$/)?.[1]
    if(id){
      assert([before,after].includes(id))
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
      payloads.delete(digest)
      return new Response(new Uint8Array(b))
    }
    throw Error('unexpected local request')
  }
  return {config,state,marker,secret,close:()=>{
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
