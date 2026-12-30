import {readFileSync,writeFileSync,mkdirSync,lstatSync,statfsSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {createHash} from 'node:crypto'
import type {Release,Target,Progress} from './contract.ts'
import {type Snapshot,digest} from './snapshot.ts'
import {programId} from './program.ts'
import {StaticArchive} from '../archive.ts'
import {bindSearch} from '../search-shell.ts'
import {articleText} from '../../src/gram-excerpt.ts'
import {urlFor,digits,esc} from '../../scripts/common.ts'
import {titleFor,titleBase} from '../../src/edition.ts'
import {publicFiles} from './aws-gate.ts'
import {bindReadingMap,readingMap} from '../../scripts/reading-map.ts'
import {pageSpans} from '../../src/reading-plan.ts'
import {decodePages,groupNumbers} from '../../src/reading-links.ts'

function check(ok:unknown):asserts ok{if(!ok)throw Error('生成済みの本文、索引、公開画面のいずれかが一致しません。再生成してください。')}

// Package only the reviewed snapshot. The private preview ZIP is never served by a CDN.
export function stage(dir:string,zipPath:string,target:Target,canonical:string,snap:Snapshot,log:Progress,bootstrap=false):Release {
  const cf=target==='cloudflare', origin='https://'+canonical
  const disk=statfsSync(dir)
  if(disk.bavail*disk.bsize<snap.summary.characters*8+snap.summary.articles*5200+250_000_000)throw Error('公開用ファイルを作る空き容量を確保してください。')
  const archive=new StaticArchive(zipPath)
  const cache=new Set<string>()
  const hasher=createHash('sha256')
  const emit=(key:string,bytes:string|Buffer)=>{
    const path=join(dir,key)
    const parent=dirname(path)
    if(!cache.has(parent)){mkdirSync(parent,{recursive:true,mode:0o700});cache.add(parent)}
    writeFileSync(path,bytes,{flag:'wx',mode:0o600})
    hasher.update(key+'\0').update(digest(bytes))
  }
  try{
    const {version,articles,characters,works,fingerprint}=archive.info
    if(!archive.info.programId || archive.info.programId!==snap.summary.programId || archive.info.programId!==programId() ||
      archive.info.indexDigest!==snap.indexDigest || archive.info.builtAt!==snap.summary.at)
      throw Error('確認したプログラムと静的版が異なります。再生成してください。')
    if(archive.info.searchLayout!==1)throw Error('旧画面のプレビューです。管理室で静的版を再生成してください。')
    check(fingerprint===snap.fingerprint&&version===snap.version&&/^p2-[a-f0-9]{16}$/.test(version))
    check(articles===snap.summary.articles&&characters===snap.summary.characters&&works===snap.rows.length)
    const read=(key:string)=>{const b=archive.read(key);check(b);return b}
    const ui=(key:string)=>{
      const file=join('data/editions',target,key)
      if(!lstatSync(file).isFile())throw Error('公開画面を再構築してください。')
      return readFileSync(file)
    }
    const brand=titleFor(cf)
    const authors=read('ngram/'+version+'/filters/author.ngz')
    const index=bindSearch(ui('index.html').toString(),version,articles,authors)
      .replace(/<link rel="modulepreload" href="\/ngram\/engine\.js">/g,'')
      .replace(/<link rel="canonical"[^>]*>/,'<link rel="canonical" href="'+origin+'/">')
      .replace('青空文庫で公開された日本文学','青空文庫などから収録した作品')
    const js=index.match(/src="\/assets\/(index-[\w-]+\.js)/)?.[1]
    const css=index.match(/href="\/assets\/(index-[\w-]+\.css)/)?.[1]
    check(js&&css&&index.includes(brand)&&index.includes(origin+'/')&&index.includes('data-edition="'+target+'"'))
    if(cf)emit('index.html',index)
    for(const key of ['reader.css','assets/'+js,'assets/'+css]){
      const file=ui(key)
      check(!/\/api\/works|\/api\/publish|library\.sqlite|127\.0\.0\.1|\/Users\//.test(file.toString()))
      emit(key,file)
    }
    const books=JSON.parse(read('books.json').toString())
    const cat=JSON.parse(read('catalog.json').toString())
    check(cat.articles===articles&&cat.works===works&&cat.total===characters&&books.length===works)
    for(const key of ['books.json','catalog.json','mark.svg','kappa.webp','kokoro.webp','koya.webp','tono.webp','valley.webp','ngram/engine.js'])emit(key,read(key))
    check(read('ngram/engine.js').includes('/ngram/'+version+'/'))
    const siteMap=[origin+'/']
    const lengths:number[][]=[]
    const pageHash=createHash('sha256')
    let groupCount=0
    let n=0
    for(const [i,w] of snap.rows.entries()){
      const book=books[i]
      check(book.title===w.title&&book.author===w.author&&book.url===urlFor(digits(n+1)))
      siteMap.push(origin+book.url)
      const sections:number[]=[]
      const docs:string[]=[]
      const first=n+1
      lengths.push(sections)
      let body=''
      for(let part=0;part<w.parts;part++){
        const key=urlFor(digits(++n)).slice(1)
        let html=read(key).toString()
        const section=articleText(html)
        sections.push(Array.from(section).length)
        body+=section
        const marker='<meta name="robots" content="noindex,nofollow">'
        check(html.includes(marker)&&html.includes('<h1>'+esc(w.title)+'</h1>'))
        html=html.replace(marker,()=>'<link rel="canonical" href="'+origin+'/'+key+'">')
          .replace(' ｜ '+titleBase+'</title>',' ｜ '+brand+'</title>')
          .replace('alt="">'+titleBase+'</a>','alt="">'+brand+'</a>')
          .replace('<p>文庫管理室で追加した作品を検索用の節に分割しました。</p>','<p>検索のため、作品を節に分けています。</p>')
        if(w.version>1&&w.id[0]!=='L')html=html.replace('class="kicker">青空文庫より','class="kicker">青空文庫をもとに編集')
        emit(key,html)
        if(!cf&&!bootstrap)docs.push(html)
      }
      check(Array.from(body).length===w.chars && (w.bodyHash==='initial'||digest(body)===w.bodyHash))
      // Bootstrap uses the simple root gate without grouped routing.
      // Bundle only consecutive short sections from this one validated work.
      // The base HTML remains readable with JS off. No extra index fields.
      if(!cf&&!bootstrap)for(const {start,end} of pageSpans(sections)){
        if(end===start+1)continue
        const base=docs[start]
        check(end-start<=8&&base.includes('<article>')&&base.includes('</body>'))
        let extra=''
        for(let j=start+1;j<end;j++){
          const paragraphs=articleText(docs[j]).split('\n').map(p=>'<p>'+esc(p)+'</p>').join('')
          extra+='<template data-neighbor="'+(first+j)+'">'+paragraphs+'</template>'
        }
        const html=base.replace('<article>','<article data-page-start="'+(first+start)+'">')
          .replace('</body>',()=>extra+'</body>')
        const key='pages/'+digits(++groupCount)+'.html'
        emit(key,html)
        pageHash.update(key+'\0').update(digest(html))
      }
      if(i%200===0)log('公開用HTMLを準備中　'+n.toLocaleString('ja-JP')+' / '+articles.toLocaleString('ja-JP')+'節')
    }
    check(n===articles)
    let reader=bindReadingMap(ui('reader.js').toString(),lengths)
    const groups=groupCount?{id:pageHash.digest('hex').slice(0,24),count:groupCount}:undefined
    if(groups){
      const packed=readingMap(lengths)
      const groupIds=groupNumbers(decodePages(packed))
      check(reader.includes('data-page-start')||reader.includes('pageStart'))
      check(groupIds.length===articles&&groupIds.findLast(id=>id>0)===groupCount&&index.includes('</head>'))
      emit('index.html',index.replace('</head>','<meta name="reading-groups" content="'+packed+'"></head>'))
      reader='document.documentElement.dataset.grouped="1";\n'+reader
    }else if(!cf)emit('index.html',index)
    check(!/\/api\/works|\/api\/publish|library\.sqlite|127\.0\.0\.1|\/Users\//.test(reader))
    emit('reader.js',reader)
    emit('robots.txt',cf?'User-agent: *\nDisallow: /\n':'User-agent: *\nAllow: /\nSitemap: '+origin+'/sitemap.xml\n')
    if(!cf)emit('sitemap.xml','<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+siteMap.map(u=>'<url><loc>'+esc(u)+'</loc></url>').join('')+'</urlset>\n')
    let count=0
    for(const key of publicFiles({js,css,version,articles,id:''})){
      if(!key.endsWith('.ngz'))continue
      emit(key,read(key))
      if(++count%20000===0)log('検索索引を確認中　'+count.toLocaleString('ja-JP')+' / 103,425件')
    }
    check(count===103425&&archive.info.programId===programId())
    return {id:hasher.digest('hex').slice(0,24),dir,version,articles,js,css,...(groups?{groups}:{})}
  }finally{archive.close()}
}
