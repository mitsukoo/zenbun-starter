import {createHash} from 'node:crypto'
import {lstatSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {AdminError} from '../types.ts'

export const programVersion:string=JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version

// This is an explicit, read-only lookup. Do not send a local version, remote URL,
// cookies, manuscript data, project configuration or GitHub credentials.
export async function latestProgram(){
  try{
    const r=await fetch('https://mitsukoo.github.io/zenbun-manual/versions.json',{
      redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(7000)
    })
    if(!r.ok)throw Error()
    const {starter}=await r.json() as {starter?:{tag:string,repository:string}}
    if(starter?.repository!=='https://github.com/mitsukoo/zenbun-starter'||
       !/^v\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(starter.tag))throw Error()
    return {version:starter.tag.slice(1)}
  }catch{
    throw new AdminError(502,'配布版を確認できませんでした。通信を確認するか、マニュアルの版をご覧ください。')
  }
}

// Bind a preview to the compiled public shells. A change of JS/CSS or reader
// is independent of the immutable manuscript fingerprint used for index URLs.
export function programId(){
  try{
    const hash=createHash('sha256').update(programVersion)
    const add=(file:string)=>{
      if(!lstatSync(file).isFile())throw Error()
      const bytes=readFileSync(file)
      hash.update(String(bytes.length)+':').update(bytes)
      return bytes
    }
    if(add('data/editions/version.txt').toString().trim()!==programVersion)throw Error()
    for(const target of ['aws','cloudflare']){
      const base=join('data/editions',target)
      const html=add(join(base,'index.html')).toString()
      const js=html.match(/src="\/(assets\/index-[\w-]+\.js)/)?.[1]
      const css=html.match(/href="\/(assets\/index-[\w-]+\.css)/)?.[1]
      if(!js||!css)throw Error()
      for(const name of [js,css,'reader.js','reader.css'])add(join(base,name))
    }
    for(const file of ['mark.svg','kappa.webp','kokoro.webp','koya.webp','tono.webp','valley.webp'])
      add(join('data/sites/publication',file))
    add('deploy/cloudflare/edge.mjs')
    add('deploy/public/gate.js.tftpl')
    return hash.digest('hex').slice(0,16)
  }catch{
    throw new Error('管理室を停止し、npm run admin:refresh で公開画面を更新してから、静的版を再生成してください。')
  }
}

export function currentProgram(id?:string){
  try{return !!id&&id===programId()}catch{return false}
}
