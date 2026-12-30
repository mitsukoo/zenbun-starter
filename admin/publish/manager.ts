import {fork} from 'node:child_process'
import {rm} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import {dirname,join,resolve} from 'node:path'
import {mkdirSync,readFileSync,renameSync,rmSync,writeFileSync,existsSync,linkSync,unlinkSync} from 'node:fs'
import {AdminError} from '../types.ts'
import type {Library} from '../store.ts'
import type {BuildManager} from '../build-manager.ts'
import {readConfig,canLogin,environment,targets} from './config.ts'
import {programVersion} from './program.ts'
import type {Action,PublishMode,Target,Publication,PublishConfig,PublishState,Destination} from './contract.ts'
import {publications,compare,digest,type Snapshot} from './snapshot.ts'
import {type Point,type Job,type Event,safeError} from './job.ts'

type History={sites:Partial<Record<Target,{current:Point,previous?:Point}>>,records:Publication[]}
const now=()=>new Date().toISOString()
const fail=(message:string):never=>{throw new AdminError(409,message)}
export type Execute=(job:Job,onEvent:(event:Event)=>void)=>Promise<void>

function execute(job:Job,onEvent:(event:Event)=>void):Promise<void>{
  return new Promise<void>((ok,fail)=>{
    const child=fork(new URL('./worker.ts',import.meta.url),[],{
      execArgv:['--import','tsx'],env:environment(job.config,job.record.target),
      stdio:['ignore','ignore','ignore','ipc']
    })
    let finished=false
    child.on('message',(v:Event)=>{
      try{
        onEvent(v)
        if(v.step==='done')finished=true
        if(v.step==='error')fail(Error(v.message))
      }catch(e){fail(e)}
    })
    child.once('error',fail)
    child.once('exit',()=>finished?ok():fail(Error('公開処理が中断しました。公開中の版を確認してください。')))
    child.send(job)
  })
}

// Matching titles or counts alone do not prove index compatibility. Older
// v1.0.x p2 baselines lack the shard digest. They still have the exact work
// fingerprint and must pass the provider's retained-data checks before switching.
function programBlock(current:Snapshot,next:Snapshot|null,changed:boolean){
  if(changed)return '未公開の作品変更があります。「作品の更新」または「全体の再構築」を選んでください。'
  if(!next?.fingerprint||current.fingerprint!==next.fingerprint||current.version!==next.version||
     current.summary.articles!==next.summary.articles||
     (current.indexDigest&&current.indexDigest!==next.indexDigest))
    return '公開中の作品または検索索引と一致しません。「全体の再構築」を選んでください。'
}

export class Publisher{
  private root:string
  private ledger:string
  private config:PublishConfig|null=null
  private base?:Snapshot
  private data:History={sites:{},records:[]}
  private invalid=''
  private nonce=randomUUID()
  busy=false
  constructor(private library:Library,private builds:BuildManager,private run:Execute=execute,configFile?:string){
    const file=library.db.location()
    this.root=join(dirname(file||'.'),'publishing')
    this.ledger=join(this.root,'journal.json')
    if(!file)return
    try{
      this.config=readConfig(resolve(configFile||process.env.ZENBUN_PUBLISH_CONFIG||join(dirname(file),'publish.json')))
      if(!this.config)return
      mkdirSync(this.root,{recursive:true,mode:0o700})
      const baseline=join(dirname(file),'baseline.json')
      this.base=existsSync(baseline)?JSON.parse(readFileSync(baseline,'utf8')):publications(library,true)
      if(!this.base?.rows?.length)throw Error('初回公開分の baseline.json を設置してください。')
      if(!this.base || !Array.isArray(this.base.rows)||this.base.rows.length!==this.base.summary?.works||
        !/^p2-[a-f0-9]{16}$/.test(this.base.version))throw Error('初回配信の記録を確認してください。')
      if(existsSync(this.ledger)){
        this.data=JSON.parse(readFileSync(this.ledger,'utf8'))
        if(!this.data.sites||!Array.isArray(this.data.records))throw Error('公開履歴の形式を確認してください。')
        for(const r of this.data.records)if(r.status==='running'){
          r.status='interrupted';r.message='管理室が終了しました。公開中の版を確認してください。'
        }
      }
    }catch(e){this.invalid=safeError(e);this.config=null;this.data={sites:{},records:[]}}
  }
  private persist(){
    const tmp=this.ledger+'.tmp'
    writeFileSync(tmp,JSON.stringify(this.data),{mode:0o600,flush:true})
    renameSync(tmp,this.ledger)
  }
  private current(t:Target):Point{return this.data.sites[t]?.current??{snap:this.base!,remote:null}}
  private describe(){
    const b=this.builds.status(),info=b.info
    const snap=this.config?publications(this.library,false,info):null
    const preview=info?{programId:info.programId,programVersion:info.programVersion,id:info.fingerprint.slice(0,24),works:info.works,articles:info.articles,characters:info.characters,at:info.builtAt}:null
    const sites=targets.map((t):Destination=>{
      const cfg=this.config?.[t]
      const prev=this.data.sites[t]?.previous
      const cur=this.current(t)
      const changes=snap&&cfg?compare(cur.snap,snap):[]
      const token=digest(JSON.stringify([this.nonce,t,cfg,preview,b.changed,info?.indexDigest,cur?.remote?.key,prev?.remote?.key,changes]))
      const modeTokens={works:token,program:digest(token+'program'),full:digest(token+'full')}
      return {target:t,configured:!!cfg,domain:cfg?.domain||'',login:!!cfg&&canLogin(this.config!,t),
        current:cfg?cur.snap.summary:null,previous:prev?.snap.summary||null,
        token,modeTokens,programBlocked:cfg?programBlock(cur.snap,snap,!!changes.length):undefined,
        changes,rollbackChanges:prev?compare(cur.snap,prev.snap):[]}
    })
    const state:PublishState={version:programVersion,targets:sites,busy:this.busy,building:b.running,stale:b.changed,
      preview,records:this.data.records,error:this.invalid||undefined}
    return {state,snap}
  }
  status():PublishState{return this.describe().state}
  begin(input:Record<string,unknown>):PublishState{
    if(this.busy)fail('別の公開操作を実行しています。')
    const config=this.config
    if(!config)throw new AdminError(400,'公開先を設定してください。')
    const action=input.action as Action
    if('uiOnly' in input || (action!=='deploy'&&'mode' in input) ||
      ('mode' in input&&input.mode!=='works'&&input.mode!=='program'&&input.mode!=='full'))
      throw new AdminError(400,'公開方法を確認してください。')
    const mode=(input.mode??'works') as PublishMode
    const choices=input.targets as Record<string,string>
    if(!['deploy','rollback','verify','login'].includes(action)||!choices||typeof choices!=='object'||Array.isArray(choices))
      throw new AdminError(400,'公開先と操作を確認してください。')
    const selection=Object.keys(choices) as Target[]
    if(!selection.length||selection.some(t=>!targets.includes(t))||(action!=='deploy'&&selection.length!==1))
      throw new AdminError(400,'対象の公開先を確認してください。')
    const {state,snap}=this.describe()
    const tasks=selection.map(target=>{
      const d=state.targets.find(x=>x.target===target)!
      const token=action==='deploy'?d.modeTokens[mode]:d.token
      if(!d.configured||!token||choices[target]!==token)fail('内容が変わりました。最新の公開内容を確認してください。')
      if(action==='deploy'&&(state.stale||state.building||!state.preview||(!d.changes.length&&mode==='works')||d.blocked))fail('再生成または変更内容の確認が必要です。')
      if(action==='login'&&!d.login)fail('ターミナルで認証してください。')
      if(action==='rollback'&&!d.previous)fail('復元できる前回版がありません。')
      const current=this.current(target)
      if(mode==='program'&&d.programBlocked)fail(d.programBlocked)
      const next=action==='rollback'?this.data.sites[target]!.previous!:action==='deploy'?{snap:snap!,remote:null}:current
      const changes=action==='deploy'?d.changes:action==='rollback'?d.rollbackChanges:
        action==='verify'?this.data.records.find(r=>r.target===target&&r.switched&&!r.uiOnly&&r.mode!=='program')?.changes??[]:[]
      const record:Publication={id:randomUUID(),at:now(),target,action,changes,status:'running',switched:false,
        message:'準備中',release:action==='login'?undefined:next.snap.summary,...(action==='deploy'?{mode}:{})}
      return {config,record,current,next,work:join(this.root,record.id),zip:join(this.root,record.id,'preview.zip')}
    })
    // One writer across processes. Re-read the on-disk head before committing a reviewed action.
    const lock=join(this.root,'active.pid')
    if(existsSync(lock)){
      const pid=Number(readFileSync(lock,'utf8'))
      try{process.kill(pid,0)}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')unlinkSync(lock)}
    }
    try{writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600})}
    catch{fail('別の管理室で操作中です。')}
    try{
      if((existsSync(this.ledger)?JSON.parse(readFileSync(this.ledger,'utf8')).records[0]?.id:undefined)!==this.data.records[0]?.id)
        fail('別の管理室が公開履歴を更新しました。管理室を再起動してください。')
      for(const job of tasks) {
        mkdirSync(job.work,{mode:0o700})
        if(action==='deploy')linkSync(join(dirname(this.root),'preview.zip'),job.zip)
      }
      this.data.records.unshift(...tasks.map(x=>x.record))
      this.persist()
    }catch(e){
      unlinkSync(lock)
      this.data.records=this.data.records.filter(r=>!tasks.some(j=>j.record===r))
      for(const job of tasks)rmSync(job.work,{recursive:true,force:true})
      throw e
    }
    this.busy=true;this.nonce=randomUUID()
    void Promise.allSettled(tasks.map(job=>this.perform(job))).then(()=>{
      this.busy=false
      try{unlinkSync(lock)}catch{this.invalid='公開ロックを確認してください。'}
    })
    return this.status()
  }
  private async perform(job:Job){
    const {record:r,current,next}=job
    try{
      await this.run(job,event=>{
        if(event.step==='current'){
          current.remote=event.remote
          if(event.shellHash)current.shellHash=event.shellHash
          this.data.sites[r.target]={...this.data.sites[r.target],current}
          this.persist()
        }else if(event.step==='switch'){
          if(!current.remote)throw Error('前回版の記録を確認できません。')
          // Keep the immediately preceding distribution, even if both
          // releases share all works. Persist before checking the public URL.
          next.remote=event.remote
          if(event.shellHash)next.shellHash=event.shellHash
          this.data.sites[r.target]={current:next,previous:current}
          r.switched=true
          this.persist()
        }else if(event.step==='progress'||event.step==='done')r.message=event.message
      })
      if((r.action==='deploy'||r.action==='rollback')&&!r.switched)throw Error('切替結果を確認できません。')
      r.status='success'
    }catch(e){r.status='failed';r.message=safeError(e)}
    finally{
      r.finished=now()
      try{this.persist()}catch{this.invalid='公開履歴を保存できません。空き容量を確認してください。';this.config=null}
      try{await rm(job.work,{recursive:true,force:true,maxRetries:2})}
      catch{this.invalid='一時ファイルを削除できませんでした。'}
    }
  }
}
