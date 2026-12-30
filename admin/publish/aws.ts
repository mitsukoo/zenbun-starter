// AWS CLI owns login/refresh. Keys are passed only in memory to the SDK's PUT pipeline.
// Neither scripts nor the HTTP API receive the profile contents or any cloud secrets.
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync,readFileSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { AwsConfig, Progress, Release, Remote } from './contract.ts'
import { check,checkedSource,parseGate,remoteFor,renderGate,uiOverlay } from './aws-gate.ts'
import { transfer,verifyProgramBase,verifyRetained,type Storage } from './aws-transfer.ts'

const requireTools=createRequire(new URL('../../deploy/tools/package.json',import.meta.url))
function cli(c:AwsConfig,service:string,operation:string,...argv:string[]){
  const env:NodeJS.ProcessEnv={...process.env,AWS_IGNORE_CONFIGURED_ENDPOINT_URLS:'true',AWS_EC2_METADATA_DISABLED:'true',
    AWS_REGION:c.region,AWS_PAGER:'',AWS_CLI_AUTO_PROMPT:'off'}
  if(c.configFile)env.AWS_CONFIG_FILE=c.configFile
  if(c.loginDir)env.AWS_LOGIN_CACHE_DIRECTORY=c.loginDir
  if(c.profile)env.AWS_PROFILE=c.profile
  try{
    const output=execFileSync('aws',[service,operation,...argv,'--no-cli-pager','--output','json'],
      {encoding:'utf8',stdio:['ignore','pipe','pipe'],env,maxBuffer:8*1024*1024,timeout:90000})
    return JSON.parse(output)
  }catch(error){
    const e=error as {code?:string,stderr?:string}
    if(e.code==='ENOENT')throw Error('AWS CLI が必要です。')
    const reason=(e.stderr??'').match(/\(([A-Za-z0-9]{3,55})\) when calling/)?.[1]
    throw Error('AWS '+operation+' に失敗しました。'+(reason?' ('+reason+')':'ログインと権限をご確認ください。'))
  }
}

export function storage(c:AwsConfig):Storage{
  let S3
  try{({S3}=requireTools('@aws-sdk/client-s3'))}
  catch{throw Error('AWS の配信ツールがありません。npm --prefix deploy/tools ci を実行してください。')}
  return new S3({
    credentials:async()=>{
      const v=cli(c,'configure','export-credentials','--format','process')
      check(v.AccessKeyId&&v.SecretAccessKey,'AWS の接続を再認証してください。')
      return {accessKeyId:v.AccessKeyId,secretAccessKey:v.SecretAccessKey,sessionToken:v.SessionToken,
        expiration:v.Expiration?new Date(v.Expiration):undefined}
    },
    region:c.region,ignoreConfiguredEndpointUrls:true,maxAttempts:7,requestChecksumCalculation:'WHEN_REQUIRED',
    requestHandler:{httpsAgent:{maxSockets:(c.concurrency??96)+4,keepAlive:true},
      connectionTimeout:15000,requestTimeout:60000,throwOnRequestTimeout:true},
  })
}
function getGate(c:AwsConfig,stage:'LIVE'|'DEVELOPMENT'){
  const dir=mkdtempSync(join(tmpdir(),'library-gate-'))
  try {
    const file=join(dir,'gate.js')
    const response=cli(c,'cloudfront','get-function','--name',c.functionName,'--stage',stage,file)
    check(response.ETag,'CloudFront 関数の版を確認できません。')
    return {source:readFileSync(file,'utf8'),etag:String(response.ETag)}
  }finally{rmSync(dir,{force:true,recursive:true})}
}

function checkDestination(c:AwsConfig){
  check(/^\d{12}$/.test(c.account)&&/^[A-Z0-9]+$/.test(c.distribution)&&/^[\w-]{1,64}$/.test(c.functionName)&&
    /^[a-z0-9.-]{3,63}$/.test(c.bucket)&&/^[a-z0-9-]+$/.test(c.region),'AWS 設定に誤りがあります。')
  check(cli(c,'sts','get-caller-identity').Account===c.account,'AWS アカウントが一致しません。')
  const arn='arn:aws:cloudfront::'+c.account+':function/'+c.functionName
  const d=cli(c,'cloudfront','get-distribution','--id',c.distribution).Distribution
  const cfg=d.DistributionConfig,origin=cfg.Origins.Items[0]
  const binding=cfg.DefaultCacheBehavior.FunctionAssociations
  check(d.Status==='Deployed'&&cfg.Enabled&&cfg.Aliases.Quantity===1&&cfg.Aliases.Items[0]===c.domain&&
    cfg.Origins.Quantity===1&&origin.OriginAccessControlId&&!origin.OriginPath&&
    origin.DomainName===c.bucket+'.s3.'+c.region+'.amazonaws.com'&&
    cfg.CacheBehaviors.Quantity===0&&binding.Quantity===1&&binding.Items[0].FunctionARN===arn&&
    binding.Items[0].EventType==='viewer-request','配信先・独自ドメイン・S3・関数の関連付けを確認してください。')
  const list=cli(c,'cloudfront','list-distributions','--query',
    'DistributionList.Items[].{Id:Id,Default:DefaultCacheBehavior.FunctionAssociations.Items[].FunctionARN,Others:CacheBehaviors.Items[].FunctionAssociations.Items[].FunctionARN}')
  check(Array.isArray(list)&&list.some(d=>d.Id===c.distribution&&d.Default?.includes(arn))&&
    !list.some(d=>d.Id!==c.distribution&&(d.Default?.includes(arn)||d.Others?.includes(arn))),
    '他の配信先と共用する関数は変更できません。')
}
export async function inspectAws(c:AwsConfig):Promise<Remote>{
  checkDestination(c)
  return remoteFor(c,getGate(c,'LIVE').source)
}
function assertCurrent(c:AwsConfig,ref:Remote){
  const actual=getGate(c,'LIVE')
  check(actual.source===checkedSource(c,ref),'CloudFront の公開版が変わっています。再確認してください。')
  return actual
}
function activate(c:AwsConfig,current:Remote,target:Remote,log:Progress):Remote{
  checkDestination(c)
  const next=checkedSource(c,target)
  const before=assertCurrent(c,current)
  const development=getGate(c,'DEVELOPMENT')
  check(development.source===before.source||development.source===next,
    '別の未公開の CloudFront 関数があるため停止しました。')
  const desc=cli(c,'cloudfront','describe-function','--name',c.functionName,'--stage','DEVELOPMENT')
  const cfg=desc.FunctionSummary.FunctionConfig
  check(desc.ETag===development.etag&&cfg.Runtime==='cloudfront-js-2.0'&&!cfg.KeyValueStoreAssociations?.Quantity,
    '配信関数のバージョン・構成が一致しません。')
  const result={...target,prior:{key:current.key,state:current.state}}
  log('CloudFront の公開版を切り替え中')
  const dir=mkdtempSync(join(tmpdir(),'library-switch-'))
  try{
    const path=join(dir,'gate.js')
    writeFileSync(path,next,{mode:0o600})
    const etag=development.source===next?development.etag:
      cli(c,'cloudfront','update-function','--name',c.functionName,'--if-match',development.etag,
        '--function-config',JSON.stringify({Comment:cfg.Comment,Runtime:cfg.Runtime}),
        '--function-code','fileb://'+path).ETag
    check(etag&&assertCurrent(c,current).etag===before.etag,'配信関数が他の操作で変更されました。')
    try {
      cli(c,'cloudfront','publish-function','--name',c.functionName,'--if-match',etag)
    }catch(error){
      // A reply may be lost after AWS has already completed the switch.
      if(getGate(c,'LIVE').source!==next)throw error
    }
    return result
  }finally{rmSync(dir,{force:true,recursive:true})}
}
export async function deployAws(c:AwsConfig,release:Release,previous:Remote|null,log:Progress,uiOnly=false,knownDigest=false):Promise<Remote>{
  log('AWS アカウントと配信先を確認中')
  check(/^[a-f0-9]{24}$/.test(release.id),'公開する版番号が不正です。')
  const current=await inspectAws(c)
  check(previous?checkedSource(c,previous)===checkedSource(c,current):current.key.startsWith('root-'),
    'AWS の公開履歴と実際の配信先が異なります。')
  const gate=uiOnly?uiOverlay(parseGate(c.domain,checkedSource(c,current)),release):release
  const next=remoteFor(c,renderGate(c.domain,gate))
  const client=storage(c)
  try {
    if(uiOnly){
      log(knownDigest?'AWS 公開中の索引と本文を抜き取り確認中':'AWS 旧版の索引と本文の一覧を照合中')
      await verifyProgramBase(client,c,release,gate,knownDigest)
    }
    await transfer(client,c,release,log,uiOnly)
  }
  finally{client.destroy()}
  if(next.state===current.state)return current
  return activate(c,current,next,log)
}
export async function rollbackAws(c:AwsConfig,current:Remote,target:Remote,log:Progress):Promise<Remote>{
  log('AWS 復元先のファイルを確認中')
  checkDestination(c)
  assertCurrent(c,current)
  const gate=parseGate(c.domain,checkedSource(c,target))
  const client=storage(c)
  try{await verifyRetained(client,c,gate)}
  finally{client.destroy()}
  return activate(c,current,{key:target.key,state:target.state},log)
}
