import test, {type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {BuildManager} from '../build-manager.ts'
import {fingerprint} from '../snapshot.ts'
import {Library} from '../store.ts'
import type {Action,PublishConfig,PublishState,Target} from './contract.ts'
import {Publisher,type Execute} from './manager.ts'

const book={title:'刊行前',author:'編集部',sourceUrl:'',body:'初版だけの本文。'}
const config:PublishConfig={
  canonical:'one.example',
  aws:{domain:'one.example',account:'123456789012',bucket:'aws-example',region:'ap-northeast-1',
    distribution:'EXAMPLE1',functionName:'sample',profile:'private-profile'},
  cloudflare:{domain:'two.example',account:'c'.repeat(32),bucket:'cf-example',project:'test',
    branch:'main',limiter:'rate',wrangler:'private-wrangler-path'}
}
const secret='sensitive-worker-error-placeholder'

// The worker is always injected. Start with an empty schema, never the local collection.
function fixture(t:TestContext,run:Execute){
  const dir=mkdtempSync(join(tmpdir(),'zenbun-publish-'))
  const file=join(dir,'library.sqlite'),configPath=join(dir,'config.json')
  const seed=new Library(':memory:')
  const {id}=seed.save(book)
  seed.db.exec('UPDATE works SET original=1')
  seed.db.prepare('VACUUM INTO ?').run(file)
  seed.close()
  const library=new Library(file)
  t.after(()=>{library.close();rmSync(dir,{recursive:true,force:true})})
  library.save({...book,title:'改題',body:'改訂された本文。'},id,1)
  const added=library.save({...book,title:'追加作品',body:'新作だけの本文。'})
  writeFileSync(configPath,JSON.stringify(config))
  const builds=new BuildManager(library,file)
  const status=builds.status()
  builds.status=()=>({...status,changed:status.info?.fingerprint!==fingerprint(library.db)})
  function build(){
    const works=library.list().filter(w=>!w.deleted)
    status.info={
      fingerprint:fingerprint(library.db),builtAt:new Date().toISOString(),version:'p2-0123456789abcdef',
      works:works.length,authors:1,articles:works.reduce((n,w)=>n+w.parts,0),
      characters:works.reduce((n,w)=>n+w.chars,0),files:1,indexFiles:0,indexBytes:0,
      htmlBytes:0,readMs:0,pagesMs:0,indexMs:0,buildMs:0
    }
    writeFileSync(join(dir,'preview.zip'),status.info.fingerprint)
  }
  build()
  const open=()=>new Publisher(library,builds,run,configPath)
  const journal=()=>readFileSync(join(dir,'publishing','journal.json'),'utf8')
  return {open,build,library,status,id,added,journal}
}
function site(state:PublishState,t:Target){return state.targets.find(d=>d.target===t)!}
function request(state:PublishState,action:Action,...selected:Target[]){
  return {action,targets:Object.fromEntries(selected.map(t=>[t,site(state,t).token]))}
}
async function finished(p:Publisher){
  const deadline=performance.now()+15000
  while(p.busy&&performance.now()<deadline)await delay(20)
  assert.equal(p.busy,false)
  return p.status()
}

test('review tokens bind the saved draft, preview, target and single operation',async t=>{
  let calls=0
  const f=fixture(t,async(_job,emit)=>{calls++;emit({step:'done',message:'動作確認済み'})})
  const p=f.open(),state=p.status()
  assert.equal(state.error,undefined)
  const before=request(state,'deploy','aws')
  assert.throws(()=>p.begin(request(state,'rollback','aws')),{status:409})
  assert.throws(()=>p.begin(request(state,'verify','aws','cloudflare')),{status:400})
  assert.throws(()=>p.begin({...before,targets:{cloudflare:before.targets.aws}}),{status:409})
  f.status.running=true
  assert.throws(()=>p.begin(before),{status:409})
  f.status.running=false
  f.library.trash(f.added.id,1,true)
  assert.equal(p.status().stale,true)
  assert.throws(()=>p.begin(request(p.status(),'deploy','aws')),{status:409})
  f.build()
  assert.equal(p.status().stale,false)
  assert.throws(()=>p.begin(before),{status:409})
  assert.equal(calls,0)
  assert.equal(p.status().records.length,0)
  const verify=request(p.status(),'verify','aws')
  assert.equal(p.begin(verify).busy,true)
  assert.throws(()=>p.begin(request(p.status(),'verify','aws')),{status:409})
  assert.equal((await finished(p)).records[0].status,'success')
  assert.throws(()=>p.begin(verify),{status:409})
  assert.equal(calls,1)
})

test('a dual deployment may succeed on just one provider without leaking settings or errors',async t=>{
  const transfers:Target[]=[]
  const f=fixture(t,async(job,emit)=>{
    const target=job.record.target
    assert.equal(readFileSync(job.zip,'utf8'),job.next.snap.fingerprint)
    transfers.push(target)
    emit({step:'current',remote:{key:target+'-original',state:'initial'}})
    if(target==='cloudflare')throw Error('認証エラー Bearer '+secret)
    emit({step:'switch',remote:{key:'aws-new',state:'updated'}})
    emit({step:'done',message:'動作確認済み'})
  })
  const p=f.open(),other=f.open(),original=p.status()
  const stale=request(other.status(),'deploy','cloudflare')
  const changes=site(original,'aws').changes
  assert.deepEqual(changes.map(c=>c.kind),['edit','add'])
  assert.ok(changes[0].fields.includes('本文'))
  p.begin(request(original,'deploy','aws','cloudflare'))
  assert.throws(()=>other.begin(stale),{status:409})
  const end=await finished(p)
  assert.throws(()=>other.begin(stale),{status:409})
  assert.deepEqual(transfers.sort(),['aws','cloudflare'])
  assert.deepEqual(end.records.map(r=>[r.target,r.status,r.switched]),[
    ['aws','success',true],['cloudflare','failed',false]
  ])
  assert.deepEqual(site(end,'aws').current,original.preview)
  assert.deepEqual(site(end,'aws').previous,site(original,'aws').current)
  assert.deepEqual(site(end,'aws').changes,[])
  assert.deepEqual(site(end,'cloudflare').current,site(original,'cloudflare').current)
  assert.equal(site(end,'cloudflare').previous,null)
  assert.deepEqual(site(end,'cloudflare').changes,changes)
  assert.throws(()=>p.begin(request(end,'deploy','aws')),{status:409})
  assert.deepEqual(f.open().status().records,end.records)
  for(const output of [f.journal(),JSON.stringify(end)]){
    for(const privateValue of [secret,config.aws!.account,config.aws!.profile!,config.cloudflare!.account,
      config.cloudflare!.wrangler,book.body,f.added.body,site(original,'aws').token]){
      assert.ok(!output.includes(privateValue))
    }
  }
})

test('a failed check after switch survives restart and permits rollback without editing the draft',async t=>{
  const f=fixture(t,async(job,emit)=>{
    const prior={key:'before',state:'initial'},updated={key:'after',state:'updated'}
    if(job.record.action==='deploy'){
      emit({step:'current',remote:prior})
      emit({step:'switch',remote:updated})
      throw Error('公開後の動作確認に失敗しました。')
    }
    assert.equal(job.record.action,'rollback')
    assert.deepEqual(job.current.remote,updated)
    assert.deepEqual(job.next.remote,prior)
    assert.equal(existsSync(job.zip),false)
    emit({step:'current',remote:updated})
    emit({step:'switch',remote:prior})
    emit({step:'done',message:'前回版の動作を確認しました。'})
  })
  const first=f.open(),initial=first.status()
  first.begin(request(initial,'deploy','cloudflare'))
  await finished(first)
  const restarted=f.open(),after=restarted.status()
  assert.equal(after.records[0].status,'failed')
  assert.equal(after.records[0].switched,true)
  assert.deepEqual(site(after,'cloudflare').current,initial.preview)
  assert.deepEqual(site(after,'cloudflare').previous,site(initial,'cloudflare').current)
  assert.deepEqual(site(after,'cloudflare').rollbackChanges.map(c=>c.kind),['edit','delete'])
  const draft=f.library.save({...book,title:'次の下書き'},f.id,2)
  const history=f.library.history(f.id)
  assert.equal(restarted.status().stale,true)
  restarted.begin(request(restarted.status(),'rollback','cloudflare'))
  await finished(restarted)
  const end=f.open().status()
  assert.deepEqual(end.records.map(r=>[r.action,r.status]),[['rollback','success'],['deploy','failed']])
  assert.deepEqual(site(end,'cloudflare').current,site(initial,'cloudflare').current)
  assert.deepEqual(site(end,'cloudflare').previous,initial.preview)
  assert.equal(site(end,'aws').previous,null)
  assert.deepEqual(f.library.get(f.id),draft)
  assert.deepEqual(f.library.history(f.id),history)
  assert.deepEqual(f.library.get(f.added.id),f.added)
})

test('a trusted screen-only release keeps the previous collection available',async t=>{
  let n=0
  const f=fixture(t,async(job,emit)=>{
    emit({step:'current',remote:{key:'release-'+n,state:'verified'}})
    emit({step:'switch',remote:{key:'release-'+(++n),state:'verified'}})
    emit({step:'done',message:'公開を確認しました。'})
  })
  const p=f.open()
  assert.throws(()=>p.begin(request(p.status(),'deploy','aws'),true),{status:409})
  p.begin(request(p.status(),'deploy','aws'))
  const old=await finished(p)
  const deploy=request(old,'deploy','aws')
  assert.throws(()=>p.begin({...deploy,uiOnly:true}),{status:409})
  p.begin(deploy,true)
  const updated=await finished(p)
  assert.equal(updated.records[0].uiOnly,true)
  assert.equal(updated.records[0].status,'success')
  assert.deepEqual(site(updated,'aws').previous,site(old,'aws').previous)
  assert.deepEqual(site(updated,'aws').current,site(old,'aws').current)
  const journal=JSON.parse(f.journal())
  assert.equal(journal.sites.aws.current.remote.key,'release-2')
  assert.equal(journal.sites.aws.current.remote.prior.key,'release-1')
  assert.equal(journal.sites.aws.previous.remote.key,'release-0')
  f.library.save({...book,title:'未公開の更新'},f.id,2)
  f.build()
  assert.throws(()=>p.begin(request(p.status(),'deploy','aws'),true),{status:409})
})
