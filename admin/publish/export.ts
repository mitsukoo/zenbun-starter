// Offline initial install only. No network calls or credentials required.
import {existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, renameSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {Library,libraryPath} from '../store.ts'
import {fingerprint} from '../snapshot.ts'
import {StaticArchive} from '../archive.ts'
import {readConfig,targets} from './config.ts'
import {publications} from './snapshot.ts'
import {stage} from './stage.ts'
import {exportCloudflare} from './cloudflare.ts'

async function run() {
  const root=dirname(libraryPath)
  const config=readConfig(resolve(process.argv[2]||process.env.ZENBUN_PUBLISH_CONFIG||join(root,'publish.json')))
  if(!config)throw Error('公開設定を指定してください。')
  const zip=join(root,'preview.zip')
  if(!(existsSync(libraryPath)&&existsSync(zip)))throw Error('管理室から静的版を生成してください。')
  const archive=new StaticArchive(zip),info=archive.info
  archive.close()
  const library=new Library(libraryPath)
  const snap=(()=>{
    try{
      library.db.exec('BEGIN')
      if(fingerprint(library.db)!==info.fingerprint)throw Error('保存した内容を再生成してください。')
      return publications(library,false,info)
    }finally{library.close()}
  })()
  const base=resolve('data/bootstrap')
  mkdirSync(base,{recursive:true,mode:0o700})
  const dest=join(base,snap.summary.id)
  if(existsSync(dest))throw Error('同じ版の書き出し先があります。別の場所に移してから再実行してください。')
  const work=mkdtempSync(join(base,'.export-'))
  try{
    for(const target of targets){
      if(!config[target])continue
      const folder=join(work,target),site=join(folder,target==='aws'?'site':'source')
      mkdirSync(site,{recursive:true,mode:0o700})
      const {dir,...release}=stage(site,zip,target,config.canonical,snap,console.log,true)
      if(target==='cloudflare'){
        await exportCloudflare(config.cloudflare!,{...release,dir},folder)
        rmSync(site,{recursive:true,force:true})
      }
      writeFileSync(join(folder,'release.json'),JSON.stringify(release,null,2)+'\n',{mode:0o600})
    }
    writeFileSync(join(work,'baseline.json'),JSON.stringify(snap),{mode:0o600})
    renameSync(work,dest)
    console.log('初回配信用に書き出しました。クラウドは変更していません。',dest)
  }finally{rmSync(work,{recursive:true,force:true})}
}
await run()
