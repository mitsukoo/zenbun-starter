import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {digest} from './snapshot.ts'
import {stage} from './stage.ts'
import {safeError, type Job,type Event} from './job.ts'
import {authenticate} from './config.ts'
import {inspectAws,deployAws,rollbackAws} from './aws.ts'
import {inspectCloudflare,deployCloudflare,rollbackCloudflare} from './cloudflare.ts'
import type {Remote} from './contract.ts'
const send=(e:Event)=>process.send?.(e)
const log=(message:string)=>send({step:'progress',message})

async function handle({config,record,current,next,zip,work}:Job) {
  const {action,target,changes,mode}=record
  const program=mode==='program'
  const domain=config[target]!.domain
  const aws=target==='aws'
  if(action==='login'){
    log('PCのブラウザで接続を承認してください')
    await authenticate(config,target)
    return 'ログインしました。'
  }
  const {verify,checkCurrent,stagedShell}=await import('./verify.ts')
  if(action==='verify'){
    await verify(domain,current.snap,changes,log,undefined,current.shellHash)
    return '公開中の目録・検索索引・本文の抜き取りと、ブラウザでの検索・強調表示を確認しました。'
  }
  log('現在の公開内容と配信先を照合中')
  const pre=aws?await inspectAws(config.aws!):await inspectCloudflare(config.cloudflare!)
  if(current.remote&&(pre.key!==current.remote.key||pre.state!==current.remote.state))
    throw Error('公開先で別の版が有効です。現在の公開履歴を確認してください。')
  const before=action==='deploy'?await checkCurrent(domain,current.snap,current.shellHash):current.shellHash
  send({step:'current',remote:pre,shellHash:before})
  let shellHash=next.shellHash
  let result:Remote
  if(action==='rollback'){
    if(!next.remote)throw Error('前回の公開記録がありません。')
    result=aws?await rollbackAws(config.aws!,pre,next.remote,log):
      await rollbackCloudflare(config.cloudflare!,pre,next.remote,log)
  }else{
    const site=join(work,'site')
    mkdirSync(site,{mode:0o700})
    log('確認した静的版から配信ファイルを作成中')
    const release=stage(site,zip,target,config.canonical,next.snap,log)
    shellHash=await stagedShell(site)
    // Repeated rebuilds and screen updates must not replace an immutable base.
    if(program||mode==='full')release.id=digest(release.id+'-'+record.id).slice(0,24)
    result=aws?await deployAws(config.aws!,release,pre,log,program,!!current.snap.indexDigest&&current.snap.indexDigest===next.snap.indexDigest):await deployCloudflare(config.cloudflare!,release,pre,log,program)
  }
  // A failed browser check must never conceal that the pointer has moved.
  send({step:'switch',remote:{key:result.key,state:result.state},shellHash})
  log('配信先を切り替えました。公開URLを検査中')
  await verify(domain,next.snap,changes,log,action==='deploy'?join(work,'site'):undefined,shellHash)
  return program?'画面を更新し、目録・検索・本文を確認しました。作品と索引は変更していません。':'切り替え後の目録・検索・本文を確認しました。'
}
process.once('message',(job:Job)=>{
  handle(job).then(message=>send({step:'done',message})).catch(e=>send({step:'error',message:safeError(e)}))
    .finally(()=>process.disconnect?.())
})
