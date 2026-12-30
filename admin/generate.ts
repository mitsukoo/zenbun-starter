// Invoked only as a worker. Snapshot first, then release the read lock before indexing.
import { createHash } from 'node:crypto'
import { programId,programVersion } from './publish/program.ts'
import { DatabaseSync } from 'node:sqlite'
import { statfsSync } from 'node:fs'
import { dirname } from 'node:path'
import { ZipWriter } from './archive.ts'
import { buildIndex } from './static-index.ts'
import { buildPages } from './static-pages.ts'
import { fingerprint } from './snapshot.ts'
import type { Detail } from './types.ts'
import type { BuildInfo } from './build-info.ts'

function stage(name:string){process.send?.({stage:name})}
const time=()=>Math.round(performance.now())
function generate(path:string, dest:string){
  const program=programId()
  const start=time()
  stage('保存データを読み込み')
  const db=new DatabaseSync(path,{readOnly:true})
  const {hash,works}=(()=>{
    try {
      db.exec('PRAGMA busy_timeout=5000; BEGIN')
      const hash=fingerprint(db)
      const works:Detail[]=[]
      for(const row of db.prepare('SELECT * FROM works WHERE deleted=0 ORDER BY rowid').iterate()){
        works.push({...row,deleted:false,original:!!row.original,lengths:JSON.parse(String(row.lengths))} as Detail)
      }
      return {hash,works}
    } finally {db.close()}
  })()
  if(!works.length)throw Error('収蔵作品がありません。作品を追加または復元してください。')
  const authors=new Set(works.map(w=>w.author)).size
  const characters=works.reduce((sum,w)=>sum+w.chars,0)
  const articles=works.reduce((sum,w)=>sum+w.parts,0)
  if(authors>256||articles>524287)throw Error('公開版の上限は著者256名・524,287節です。')
  const disk=statfsSync(dirname(dest))
  if(disk.bsize*disk.bavail<Math.max(60e6,characters*7+articles*1650+100e6))throw Error('空き容量が不足しています。1GB以上を目安に空きを確保してください。')
  const version='p2-'+hash.slice(0,16)
  const ready=time()
  stage('各節のHTMLと目録を生成')
  const zip=new ZipWriter(dest)
  let files=0, indexFiles=0, indexBytes=0, htmlBytes=0, texts=0
  function emit(key:string,data:Uint8Array){
    if(key.startsWith('ngram/')){indexFiles++;indexBytes+=data.byteLength}
    if(key.startsWith('texts/')){texts++;htmlBytes+=data.byteLength}
    zip.add(key,data)
    files++
  }
  try {
    const rows=buildPages(works,version,emit)
    if(rows.length!==articles||texts!==articles)throw Error('本文の節数を確認できません。')
    const html=time()
    const indexHash=createHash('sha256')
    buildIndex(rows,(key,data)=>{
      indexHash.update(key+'\0'+data.byteLength+'\0').update(data)
      emit('ngram/'+version+'/'+key,data)
    },stage)
    if(program!==programId())throw Error('生成中に画面が更新されました。再生成してください。')
    if(indexFiles!==103426)throw Error('索引のファイル数を確認できません。')
    const end=time()
    stage('ZIPを確定・検査')
    const report:BuildInfo={
      programId:program,programVersion,indexDigest:indexHash.digest('hex'),
      version, searchLayout:1, fingerprint:hash, builtAt:new Date().toISOString(), works:works.length,
      articles, characters, authors, files, indexFiles, indexBytes, htmlBytes,
      readMs:ready-start, pagesMs:html-ready, indexMs:end-html, buildMs:end-start
    }
    zip.finish(report)
    console.log(JSON.stringify(report))
  } finally {zip.close()}
}

try{
  generate(process.argv[2],process.argv[3])
}catch(e){
  const message=e instanceof Error?e.message:String(e)
  process.send?.({error:message})
  console.error(message)
  process.exitCode=1
}
