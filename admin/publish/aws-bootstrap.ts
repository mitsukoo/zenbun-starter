// Only a first installation reads from the bucket root. Subsequent releases
// belong to the local publisher and use their own immutable prefixes.
import { lstatSync,readFileSync } from 'node:fs'
import { resolve,join,dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { environment,readConfig } from './config.ts'
import { check,renderGate,checkedSource } from './aws-gate.ts'
import { inspectAws,storage } from './aws.ts'
import { bootstrapFiles } from './aws-transfer.ts'
import type { AwsConfig, Release, Remote } from './contract.ts'

export function parseArgs(args:string[]){
  check((args.length===1||args.length===2&&args[1]==='--upload')&&
    !!args[0]&&!args[0].startsWith('-'),'使い方　npm run admin:aws -- <初回版のawsフォルダー> [--upload]')
  return {folder:resolve(args[0]),upload:args.length===2}
}

export function firstRelease(folder:string,c:AwsConfig):Release{
  const json=(path:string)=>{
    check(lstatSync(path).isFile(),'初回配信用の書き出しを指定してください。')
    return JSON.parse(readFileSync(path,'utf8'))
  }
  check(lstatSync(folder).isDirectory(),'初回版のawsフォルダーを指定してください。')
  const release=json(join(folder,'release.json'))
  const snap=json(join(dirname(folder),'baseline.json'))
  check(release&&Object.keys(release).sort().join(',')==='articles,css,id,js,version'&&
    /^[0-9a-f]{24}$/.test(release.id)&&release.articles===snap?.summary?.articles&&
    release.version===snap?.version,'初回版の release.json と baseline.json を照合できません。')
  const r:Release={...release,dir:join(folder,'site')}
  renderGate(c.domain,{...r,id:''}) // Validate version, article count and both asset names.
  const page=join(r.dir,'index.html')
  check(lstatSync(r.dir).isDirectory()&&lstatSync(page).isFile(),'初回配信用サイトがありません。')
  const home=readFileSync(page,'utf8')
  check(home.includes('data-edition="aws"')&&home.includes('<link rel="canonical" href="https://'+c.domain+'/">'),
    '公開設定のドメインに対応するAWS版を書き出し直してください。')
  return r
}

export function checkBootstrapGate(c:AwsConfig,release:Release,remote:Remote){
  const expected=renderGate(c.domain,{...release,id:''})
  check(remote.key.startsWith('root-')&&checkedSource(c,remote).trimEnd()===expected.trimEnd(),
    'CloudFront の配信関数がこの初回版と一致しません。転送を中止しました。')
}

async function run(){
  const {folder,upload}=parseArgs(process.argv.slice(2))
  const config=readConfig(resolve(process.env.ZENBUN_PUBLISH_CONFIG||'data/local-admin/publish.json'))
  check(config?.aws,'data/local-admin/publish.json にAWSの設定が必要です。')
  const c=config.aws
  const r=firstRelease(folder,c)
  const files=bootstrapFiles(r)
  console.log(c.domain,'→',c.bucket,'／',files.count.toLocaleString('ja-JP'),'ファイルの初回版を確認しました。')
  if(!upload){
    console.log('予行演習が完了しました。AWSには接続していません。')
    return
  }
  check(c.account!=='000000000000'&&c.distribution!=='EXAMPLE12345'&&
    !/\.example\.(org|com|net)$/.test(c.domain),'実際のAWSアカウント、ドメイン、配信IDを設定してください。')
  const env=environment(config,'aws')
  for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key]
  Object.assign(process.env,env)
  checkBootstrapGate(c,r,await inspectAws(c))
  const client=storage(c)
  try{await files.uploadTo(client,c,console.log)}
  finally{client.destroy()}
  console.log('初回ファイルの転送と照合が完了しました。DNSは変更していません。')
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  run().catch(e=>{
    const message=e instanceof Error&&e.constructor===Error&&!('code' in e)?e.message:
      '初回配信フォルダー・設定・権限・接続を確認してください。'
    console.error('初回配信を中止しました。',message)
    process.exitCode=1
  })
}
