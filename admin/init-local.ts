// Bootstrap an independent collection. Do not invoke the pinned Aozora importer
// or publication scripts, and never derive cloud settings from the environment.
import {chmodSync,copyFileSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,renameSync,rmSync,rmdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import vue from '@vitejs/plugin-vue'
import {buildSync} from 'esbuild'
import {titleBase,titleFor} from '../src/edition.ts'
import {readerScript} from '../scripts/reading-map.ts'
import {programVersion} from './publish/program.ts'
import {Library} from './store.ts'
import type {Draft} from './types.ts'

const root=fileURLToPath(new URL('../',import.meta.url))
const data=join(root,'data')
const paths=['sites/publication','editions','local-admin']
const read=(path:string)=>readFileSync(path,'utf8')
const example:Draft={
  title:'雨上がりの図書室',author:'文庫編集部',sourceUrl:'',
  body:'東京の小さな神社の裏に、木造の図書室がある。雨が上がると、窓辺の机に一枚の葉書が届いた。\n'+
    '「遠野の川で河童に会いました。山の神様に届けてください」\n'+
    '差出人の名は、天狗。司書は少し考えて、『遠野物語』の頁に葉書を挟んだ。次の朝、そこには濡れた紅葉が一枚、残っていた。'
}
function manuscripts(path?:string):Draft[]{
  if(!path)return [example]
  let input:unknown
  try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(path)))}
  catch{throw Error('入力ファイルを読み込めません。UTF-8 の JSON を指定してください。')}
  if(!Array.isArray(input)||!input.length)throw Error('JSON の配列に作品を1件以上入れてください。')
  return input.map((row,index)=>{
    const invalid=(field:string):never=>{throw Error((index+1)+'件目の'+field+'を確認してください。')}
    if(!row||typeof row!=='object'||Array.isArray(row))invalid('データ形式')
    function field(key:string,max:number){
      const value=row[key]
      if(typeof value!=='string'||!value.trim()||/[\0\uD800-\uDFFF]/u.test(value))invalid(key)
      if(key!=='body'&&/[\r\n]/.test(value))invalid(key)
      const text:string=key==='body'?value:value.trim()
      if(text.length>max&&Array.from(text).length>max)invalid(key)
      return text
    }
    const sourceUrl=row.sourceUrl===undefined||row.sourceUrl===''?'':field('sourceUrl',2048)
    if(sourceUrl){
      const url=URL.parse(sourceUrl)
      if(!url||!/^https?:\/\//i.test(sourceUrl)||/[\\\s]/.test(sourceUrl)||url.username||url.password)invalid('sourceUrl')
    }
    return {title:field('title',300),author:field('author',300),body:field('body',4_000_000),sourceUrl}
  })
}
function createDatabase(dest:string,books:Draft[]){
  mkdirSync(dest,{mode:0o700})
  const db=new Library(':memory:')
  try{
    let sections=0
    const authors=new Set<string>()
    for(const book of books){
      sections+=db.save(book).parts
      authors.add(book.author)
      if(authors.size>256||sections>524287)throw Error('著者は256名、節数は524,287節までです。')
    }
    const path=join(dest,'library.sqlite')
    db.db.prepare('VACUUM INTO ?').run(path)
    chmodSync(path,0o600)
  }finally{db.close()}
}

async function shells(stage:string){
  const base=join(stage,'sites/publication')
  // Keep the shared site's original credits intact. This build is for texts
  // supplied by the new operator, whose source is recorded per work.
  await build({
    root,configFile:false,envFile:false,mode:'publication',cacheDir:join(stage,'vite'),logLevel:'error',
    plugins:[{name:'local-library',enforce:'pre',transform(code,id){
      if(!id.endsWith('/src/App.vue'))return
      return code
        .replace(/const devBrand = .*/, "const hosted=!!document.documentElement.dataset.edition\nconst devBrand="+JSON.stringify(titleBase))
        .replace('v-if="publication" ref="masthead"','v-if="publication && hosted" ref="masthead"')
        .replace('青空文庫の作品を読み込み中','作品を読み込み中')
        .replace(/<p>出典　<a href="https:\/\/www\.aozora\.gr\.jp\/">.*?<\/p>/,'')
        .replace('青空文庫から収録した作品の出典は、','出典がある場合は、')
        .replace('青空文庫のテキストからルビ・注記・底本情報を分け、','')
    }},vue()],
    build:{outDir:base,copyPublicDir:false,target:['es2022','safari16']}
  })
  const index=read(join(base,'index.html'))
    .replace(/<title>.*?<\/title>/,'<title>'+titleBase+' ｜ 日本文学の全文検索</title>')
    .replace(/<meta name="description"[^>]*>/,'<meta name="description" content="作品の本文を一文字から検索して読めます。"><link rel="canonical" href="https://library.example/">')
  const assets=readdirSync(join(base,'assets'))
  if(assets.length!==2||!assets.every(name=>/^index-[\w-]+\.(js|css)$/.test(name)&&index.includes('/assets/'+name))
    ||!index.includes('https://library.example/')||!index.includes('name="search-layout"')||index.includes('/ngram/engine.js'))throw Error('検索画面の生成結果を確認してください。')
  const pub=join(root,'public')
  for(const key of ['kappa.webp','kokoro.webp','koya.webp','mark.svg','tono.webp','valley.webp']){
    copyFileSync(join(pub,key),join(base,key))
  }
  const reader=readerScript([])
  const style=read(join(pub,'reader.css'))+'\n@media(max-width:480px){header{gap:8px;flex-wrap:wrap}.brand{font-size:16px;letter-spacing:.02em;gap:6px}.brand img{width:26px;height:26px}#return{margin-left:auto}}\n'
  writeFileSync(join(base,'reader.js'),reader)
  writeFileSync(join(base,'reader.css'),style)
  writeFileSync(join(base,'index.html'),index)
  mkdirSync(join(stage,'editions'),{recursive:true})
  writeFileSync(join(stage,'editions/version.txt'),programVersion)
  for(const edition of ['aws','cloudflare']){
    const cf=edition==='cloudflare',out=join(stage,'editions',edition)
    mkdirSync(join(out,'assets'),{recursive:true})
    for(const key of assets)copyFileSync(join(base,'assets',key),join(out,'assets',key))
    const script=buildSync({entryPoints:[join(root,'src/reader-edition.ts')],bundle:true,minify:true,write:false,
      target:['es2022','safari16.4'],format:'iife',define:{__CF_EDITION__:String(cf)}}).outputFiles[0].text
    writeFileSync(join(out,'reader.js'),script+'\n'+reader)
    writeFileSync(join(out,'reader.css'),style+'\n'+read(join(root,'src/edition.css'))+'\n'+read(join(root,'src/reading.css')))
    writeFileSync(join(out,'index.html'),index.replace('<html lang="ja">','<html lang="ja" data-edition="'+edition+'">')
      .replace('<title>'+titleBase,'<title>'+titleFor(cf)))
  }
}

// Only swap the two generated shells. Never move an editor DB, its history,
// a previous preview, or any publishing settings into a web directory.
async function refresh(){
  const views=['sites/publication','editions']
  for(const key of ['','sites',...views,'local-admin']){
    if(!lstatSync(join(data,key),{throwIfNoEntry:false})?.isDirectory())
      throw Error('初期化済みの文庫フォルダーで実行してください。')
  }
  if(!lstatSync(join(data,'local-admin/library.sqlite'),{throwIfNoEntry:false})?.isFile())
    throw Error('既存の文庫データが見つかりません。')
  if(lstatSync(join(data,'local-admin/publishing/active.pid'),{throwIfNoEntry:false}))
    throw Error('公開処理が終了してから実行してください。')
  const stage=mkdtempSync(join(data,'.refresh-'))
  try{
    await shells(stage)
    const saved=mkdtempSync(join(data,'previous-ui-'))
    mkdirSync(join(saved,'sites'))
    const moved:string[]=[],installed:string[]=[]
    try{
      for(const key of views){
        renameSync(join(data,key),join(saved,key))
        moved.push(key)
        renameSync(join(stage,key),join(data,key))
        installed.push(key)
      }
    }catch(e){
      try{
        for(const key of installed.reverse())renameSync(join(data,key),join(stage,key))
        for(const key of moved.reverse())renameSync(join(saved,key),join(data,key))
      }catch{throw Error('画面の復元が中断しました。旧ファイルを確認してください。 '+saved)}
      throw e
    }
    console.log('旧画面の保存先',saved)
    console.log('画面を更新しました。npm run admin で管理室を開き、静的プレビューを再生成してください。公開先は変更していません。')
  }finally{rmSync(stage,{recursive:true,force:true})}
}

async function init(){
  if(process.argv.length>3)throw Error('npm run admin:init -- [作品配列.json]')
  if(process.argv[2]==='--refresh')return refresh()
  for(const path of [data,join(data,'sites')]){
    const stat=lstatSync(path,{throwIfNoEntry:false})
    if(stat&&!stat.isDirectory())throw Error('data と data/sites は通常のディレクトリにしてください。')
  }
  for(const path of paths)if(lstatSync(join(data,path),{throwIfNoEntry:false})){
    throw Error('data/'+path+' が既にあります。新しい作業フォルダーでのみ初期化できます。')
  }
  const books=manuscripts(process.argv[2])
  mkdirSync(join(data,'sites'),{recursive:true,mode:0o700})
  const stage=mkdtempSync(join(data,'.init-'))
  const reserved:string[]=[]
  try{
    createDatabase(join(stage,'local-admin'),books)
    await shells(stage)
    // Reserve all destinations exclusively before moving any files. The
    // database goes last, so a failed build never activates a partial setup.
    for(const path of paths){
      const dest=join(data,path)
      mkdirSync(dest,{mode:0o700})
      reserved.push(dest)
    }
    for(const path of paths)for(const name of readdirSync(join(stage,path))){
      renameSync(join(stage,path,name),join(data,path,name))
    }
  }catch(error){
    for(const path of reserved)try{rmdirSync(path)}catch{/* Preserve nonempty folders. */}
    throw error
  }finally{rmSync(stage,{recursive:true,force:true})}
  console.log(books.length+'作品で文庫を初期化しました。npm run admin で管理室を開き、静的プレビューを生成してください。')
}
init().catch(e=>{console.error(e instanceof Error?e.message:'初期化できませんでした。');process.exitCode=1})
