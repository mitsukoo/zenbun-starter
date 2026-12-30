// Only run on a new sample installation. Playwright intercepts every request.
// The cloud gateways run against local files, with no DNS, cloud API or credentials.
import {chromium,webkit} from 'playwright'
import {readFileSync,readdirSync,existsSync} from 'node:fs'
import {join,resolve,extname} from 'node:path'
import {pathToFileURL} from 'node:url'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {renderGate,parseGate} from '../admin/publish/aws-gate.ts'
import {checkRecovery} from './check-recovery.mjs'
const json=file=>JSON.parse(readFileSync(file,'utf8'))
const ids=readdirSync('data/bootstrap').filter(id=>/^[0-9a-f]{24}$/.test(id))
assert.equal(ids.length,1)
const root=resolve('data/bootstrap',ids[0])
assert.equal(json(join(root,'baseline.json')).summary.works,1)
const conf=json('deploy/publish.example.json')
const lambda=renderGate(conf.aws.domain,{...json(join(root,'aws/release.json')),id:''})
assert.equal(parseGate(conf.aws.domain,lambda).id,'')
const handler=runInNewContext(lambda+'\nhandler')
const folder=join(root,'cloudflare')
const worker=(await import(pathToFileURL(join(folder,'site/_worker.js')).href)).default
const env={
  ARCHIVE:{async get(k,{range}){
    assert.match(k,/^[a-f0-9]{64}\.bin$/)
    const file=readFileSync(join(folder,'objects',k))
    const bytes=file.subarray(range.offset,range.offset+range.length)
    return {range,arrayBuffer:async()=>Uint8Array.from(bytes).buffer}
  }},
  GATE:{fetch:async()=>new Response('ok')}
}
globalThis.caches={default:{match:async()=>null,put:async()=>{}}}
// Run with --webkit to repeat the same local checks in Playwright WebKit.
const browser=await (process.argv.includes('--webkit')?webkit:chromium).launch()
try{
  for(const dest of ['aws','cloudflare']){
    const site=join(root,dest,'site')
    const page=await browser.newPage({serviceWorkers:'block'})
    const domain=conf[dest].domain
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',res=>{if(!res.ok())errors.push(res.status()+' '+res.url())})
    const deliver=async route=>{
      const req=route.request(), u=new URL(req.url())
      assert.equal(u.origin,'https://'+domain)
      let key=u.pathname
      if(dest==='aws'){
        const gate=handler({request:{method:'GET',uri:key,headers:{host:{value:domain}}}})
        assert(gate.uri,'Unexpected path '+key)
        key=gate.uri
      }else if(key.startsWith('/texts/')||(key.startsWith('/ngram/')&&key!='/ngram/engine.js')){
        const r=await worker.fetch(new Request(u,{headers:{...req.headers(),'CF-Connecting-IP':'192.0.2.1'}}),env,{waitUntil(){}})
        return route.fulfill({status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer())})
      }
      if(key==='/')key='/index.html'
      const file=join(site,key)
      assert(existsSync(file),key)
      return route.fulfill({path:file,contentType:extname(file)==='.ngz'?'application/octet-stream':undefined})
    }
    await page.route('**/*',deliver)
    await page.goto('https://'+domain+'/')
    const go=page.locator('form button[type=submit]:enabled')
    await go.waitFor()
    for(const [term,n] of [['河',1],['河童 神様',1],['川で河童に会いました',1],['河童に会いませんでした',0],['河童',1]]){
      await page.locator('.query input').fill(term)
      await go.click()
      await page.waitForFunction(([q,n])=>new URL(location.href).searchParams.get('q')===q &&
        document.querySelectorAll('.results[aria-busy=false] a.result').length===n &&
        (n>0||document.querySelector('.empty')),[term,n],{timeout:9000})
      if(n)await page.locator('a.result mark').first().waitFor()
    }
    await page.locator('a.result').first().click()
    await page.locator('#text mark').first().waitFor()
    assert((await page.locator('#text mark').allTextContents()).includes('河童'))
    assert.deepEqual(errors,[])
    console.log('PASS',dest,'sample search and reading through simulated gateway')
    await page.close()
    await checkRecovery(browser,'https://'+domain,deliver)
  }
}finally{await browser.close()}
