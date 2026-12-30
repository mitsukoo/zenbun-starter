import {existsSync, readFileSync} from 'node:fs'
import {isAbsolute, resolve, dirname} from 'node:path'
import {runWrangler} from './wrangler.ts'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import type {Target,PublishConfig} from './contract.ts'

export const targets: Target[]=['aws','cloudflare']
function valid(yes:unknown):asserts yes {
  if(!yes)throw Error('公開設定の形式が正しくありません。設定例と各項目を照合してください。')
}
const host=/^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const name=/^[\w.-]{1,100}$/
const exact=(v:object,fields:string)=>valid(v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>fields.split(' ').includes(k)))
const match=(value:unknown,expr:RegExp)=>valid(typeof value==='string' && expr.test(value))
export function readConfig(path:string):PublishConfig|null {
  if(!existsSync(path))return null
  let c:PublishConfig
  try{c=JSON.parse(readFileSync(path,'utf8'))}
  catch{throw Error('公開設定ファイルのJSONを確認してください。')}
  exact(c,'canonical aws cloudflare')
  match(c.canonical,host)
  const {aws:a,cloudflare:f}=c
  valid((a||f) && c.canonical===(a?.domain||f?.domain) && a?.domain!==f?.domain)
  const local=(v:string)=>{
    valid(typeof v==='string' && v.length>0 && !v.includes('\0'))
    return isAbsolute(v)?v:resolve(dirname(path),v)
  }
  if(a){
    exact(a,'domain account region distribution functionName profile configFile loginDir bucket concurrency')
    match(a.domain,host); match(a.account,/^\d{12}$/)
    match(a.region,/^[a-z0-9-]{3,25}$/);match(a.bucket,/^[a-z0-9.-]{3,63}$/)
    match(a.distribution,/^[A-Z0-9]{5,32}$/);match(a.functionName,name)
    if(a.profile!==undefined)match(a.profile,name)
    if(a.loginDir!==undefined)a.loginDir=local(a.loginDir)
    if(a.configFile!==undefined)a.configFile=local(a.configFile)
    if(a.concurrency!==undefined)valid(Number.isInteger(a.concurrency)&&a.concurrency>0&&a.concurrency<=128)
  }
  if(f){
    exact(f,'domain account bucket project branch limiter wrangler configHome')
    match(f.domain,host);match(f.account,/^[0-9a-f]{32}$/)
    for(const value of [f.bucket,f.project,f.branch,f.limiter])match(value,name)
    f.wrangler=local(f.wrangler)
    if(f.configHome!==undefined)f.configHome=local(f.configHome)
  }
  return c
}
// CLI logins and transient credentials stay in a separate child. Neither the
// release nor the UI can choose the executable, account or command arguments.
export function environment(c:PublishConfig,t:Target) {
  const env:NodeJS.ProcessEnv={...process.env}
  for(const k in env)if((t==='aws'?/^(?:CLOUDFLARE_|CF_API_|WRANGLER_)/:/^AWS_/).test(k))delete env[k]
  if(t==='aws'){
    const a=c.aws!
    if(a.profile){
      for(const k of ['AWS_ACCESS_KEY_ID','AWS_SECRET_ACCESS_KEY','AWS_SESSION_TOKEN','AWS_DEFAULT_PROFILE'])delete env[k]
      env.AWS_PROFILE=a.profile
    }
    if(a.configFile)env.AWS_CONFIG_FILE=a.configFile
    if(a.loginDir)env.AWS_LOGIN_CACHE_DIRECTORY=a.loginDir
    env.AWS_PAGER='';env.AWS_REGION=a.region;env.AWS_IGNORE_CONFIGURED_ENDPOINT_URLS='true';env.AWS_EC2_METADATA_DISABLED='true'
  }else{
    const f=c.cloudflare!
    if(f.configHome){env.XDG_CONFIG_HOME=f.configHome;env.WRANGLER_LOG_PATH=resolve(f.configHome,'logs')}
    env.CLOUDFLARE_ACCOUNT_ID=f.account;env.WRANGLER_SEND_METRICS='false';env.WRANGLER_HIDE_BANNER='true'
  }
  return env
}
export function canLogin(c:PublishConfig,t:Target) {
  return t==='aws'?Boolean(c.aws?.profile&&c.aws.loginDir&&c.aws.configFile):Boolean(c.cloudflare?.configHome&&!process.env.CLOUDFLARE_API_TOKEN)
}
export async function authenticate(c:PublishConfig,t:Target){
  if(!canLogin(c,t))throw Error('この設定ではターミナルでログインしてください。')
  const args=t==='aws'?['login','--profile',c.aws!.profile!]:
     ['login','--scopes','account:read','user:read','workers:write','workers_scripts:write','pages:write']
  try {
    const options={timeout:200000,env:environment(c,t),maxBuffer:1024*1024}
    if(t==='aws')await promisify(execFile)('aws',args,options)
    else await runWrangler(c.cloudflare!.wrangler,args,options)
  }catch{throw Error('接続できませんでした。CLIの設定とブラウザの承認を確認してください。')}
}
