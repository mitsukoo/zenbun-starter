// After check-install and the example export. Only the provider is simulated.
// Edit a disposable copy, never the user's database, configuration or journal.
import assert from 'node:assert/strict'
import {copyFileSync,existsSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setTimeout as wait} from 'node:timers/promises'
import {chromium} from 'playwright'
import {start} from '../admin/server.ts'
import {Library} from '../admin/store.ts'
import {StaticArchive} from '../admin/archive.ts'

assert(!process.env.ZENBUN_PUBLISH_CONFIG&&!existsSync('data/local-admin/publish.json'))
const ids=readdirSync('data/bootstrap').filter(id=>/^[a-f0-9]{24}$/.test(id))
assert.equal(ids.length,1)
const json=file=>JSON.parse(readFileSync(file,'utf8'))
const baseline=json(join('data/bootstrap',ids[0],'baseline.json'))
assert.equal(baseline.rows.length,1)
assert.equal(baseline.rows[0].title,'雨上がりの図書室')
Object.assign(baseline.summary,{programVersion:'1.0.3',programId:'a'.repeat(16)})
const keys=['aws','cloudflare']
const remote=key=>({key,state:'offline-'+key})
const live=Object.fromEntries(keys.map(k=>[k,remote(k+'-original')]))
const jobs=[]
async function execute({record,current,next,zip},emit){
  const {action,target,mode}=record
  assert(keys.includes(target))
  assert(['deploy','verify','rollback'].includes(action))
  const before=live[target]
  if(current.remote)assert.equal(current.remote.key,before.key)
  if(action!=='verify'){
    emit({step:'current',remote:before})
    if(action==='deploy'){
      const archive=new StaticArchive(zip)
      try{
        assert.equal(archive.info.fingerprint,next.snap.fingerprint)
        assert.equal(archive.info.version,next.snap.version)
        assert.equal(archive.info.programId,next.snap.summary.programId)
      }finally{archive.close()}
      if(mode==='program'){
        assert.equal(current.snap.fingerprint,next.snap.fingerprint)
        assert.equal(record.changes.length,0)
      }
      live[target]=remote(target+'-'+record.id)
    }else{
      assert(next.remote)
      live[target]=next.remote
    }
    emit({step:'switch',remote:live[target]})
  }
  jobs.push({target,op:mode||action})
  emit({step:'done',message:'試験用の配信先を確認しました。'})
}

const scratch=mkdtempSync(join(tmpdir(),'zenbun-publish-'))
try{
  for(const file of ['library.sqlite','preview.zip'])copyFileSync(join('data/local-admin',file),join(scratch,file))
  copyFileSync('deploy/publish.example.json',join(scratch,'publish.json'))
  writeFileSync(join(scratch,'baseline.json'),JSON.stringify(baseline))
  const library=new Library(join(scratch,'library.sqlite'))
  const app=await start(0,library,execute)
  try{
    const browser=await chromium.launch()
    try{await exercise(browser,library,app.url)}finally{await browser.close()}
  }finally{await app.close()}
}finally{rmSync(scratch,{recursive:true,force:true,maxRetries:3})}

async function exercise(browser,library,url){
  const page=await browser.newPage({viewport:{width:1280,height:880},serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    if(new URL(route.request().url()).origin===url)return route.continue()
    errors.push('external request')
    return route.abort()
  })
  const names={aws:'AWS版',cloudflare:'クラウドフレア版'}
  const role=(kind,name,root=page)=>root.getByRole(kind,{name,exact:true})
  const choose=name=>role('radio',name).check()
  const destination=site=>role('checkbox',names[site])
  const card=site=>role('region',names[site])
  const button=(name,root)=>role('button',name,root)
  const dialog=page.getByRole('dialog')
  const status=async()=>await (await page.request.get(url+'/api/publish')).json()
  const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  let count=0
  async function complete(op,sites){
    count+=sites.length
    await page.locator('.pub-journal .pub-result.success').nth(count-1).waitFor({state:'attached'})
    const report=await status()
    assert.equal(report.busy,false)
    assert.equal(report.records.length,count)
    assert.equal(jobs.length,count)
    for(const site of sites)assert(jobs.slice(-sites.length).some(job=>job.target===site&&job.op===op))
    await fits()
    return report
  }
  async function publish(op,sites,noEdits=true){
    for(const site of sites)await destination(site).check()
    await button('公開内容を確認').click()
    await dialog.waitFor()
    assert.equal(await dialog.locator('.pub-review').count(),sites.length)
    assert.equal(await dialog.locator('.pub-matched').count(),noEdits?sites.length:0)
    assert.equal(jobs.length,count)
    await fits()
    await button('公開する',dialog).click()
    return complete(op,sites)
  }
  async function restore(site){
    await button('前回の公開版に戻す',card(site)).click()
    await dialog.waitFor()
    assert.equal(jobs.length,count)
    await button('前回版に戻す',dialog).click()
    return complete('rollback',[site])
  }
  const {id}=baseline.rows[0]
  const saved=library.get(id),history=library.history(id)
  await page.goto(url+'/#publish')
  await page.locator('.pub-choices').waitFor()
  assert(await role('radio','作品の更新').isChecked())
  assert(await destination('aws').isDisabled())
  await choose('プログラムのみ更新')
  const deployed=await publish('program',keys)
  for(const site of deployed.targets){
    assert.equal(site.current.programId,deployed.preview.programId)
    assert.notEqual(site.current.programId,baseline.summary.programId)
    assert.equal(site.previous.programId,baseline.summary.programId)
    assert.equal(site.current.id,site.previous.id)
  }
  await button('動作確認',card('aws')).click()
  await complete('verify',['aws'])
  await page.setViewportSize({width:375,height:812})
  await page.reload()
  const first=await restore('aws')
  assert.equal(first.targets.find(d=>d.target==='aws').current.programId,baseline.summary.programId)
  assert.notEqual(live.cloudflare.key,'cloudflare-original')
  await restore('cloudflare')
  for(const site of keys)assert.equal(live[site].key,site+'-original')
  await choose('全体の再構築')
  await publish('full',['cloudflare'])
  assert.equal(live.aws.key,'aws-original')
  await restore('cloudflare')
  assert.equal(live.cloudflare.key,'cloudflare-original')
  assert.deepEqual(library.get(id),saved)
  assert.deepEqual(library.history(id),history)
  console.log('PASS program, verification, independent rollback and full publication without manuscript changes')

  const edited=library.save({...saved,body:saved.body+'\n試験用の追記。'},id,saved.version)
  const response=await page.request.post(url+'/api/static',{headers:{Origin:url,'X-Local-Admin':'1'},data:{}})
  assert.equal(response.status(),202)
  const end=Date.now()+180000
  while((await status()).building){
    assert(Date.now()<end,'preview timed out')
    await wait(150)
  }
  const rebuilt=await status()
  if(rebuilt.stale){
    const preview=await (await page.request.get(url+'/api/static')).json()
    assert.fail('edited sample must be regenerated: '+(preview.error||'preview out of date'))
  }
  await page.reload()
  await choose('プログラムのみ更新')
  for(const site of keys)assert(await destination(site).isDisabled())
  await choose('作品の更新')
  const works=await publish('works',['aws'],false)
  assert.equal(works.records[0].changes[0].kind,'edit')
  await restore('aws')
  assert.deepEqual(library.get(id),edited)
  assert.equal(live.aws.key,'aws-original')
  assert.deepEqual(errors,[])
  console.log('PASS unreviewed edits blocked in program mode, works update and rollback, 1280px / 375px')
}
