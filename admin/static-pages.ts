import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { digits, urlFor, esc, sha } from '../scripts/common.ts'
import { articleText } from '../src/gram-excerpt.ts'
import { stride } from '../src/gram-codec.ts'
import { readerScript } from '../scripts/reading-map.ts'
import type { Detail } from './types.ts'
import { authorColumn } from './static-index.ts'
import { bindSearch } from './search-shell.ts'

type Emit = (key: string, data: Uint8Array) => void
type Book = { title: string; author: string; url: string }
const base = fileURLToPath(new URL('../data/sites/publication/',import.meta.url))
import {titleBase} from '../src/edition.ts'
const name = titleBase
const preview = '<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">'
const url = (n:number) => urlFor(digits(n))
const numbers = new Intl.NumberFormat('ja-JP')
const covers = ['052454','000069','000773','000521']

// The public shell is already compiled and has no dependency on the admin API.
// Keep its pinned assets. Only the collection labels vary for a local preview.
function shell(version: string, articles: number, authors: Buffer, emit: Emit) {
  const input = readFileSync(base+'index.html','utf8')
  const js = input.match(/src="\/(assets\/index-[\w-]+\.js)"/)?.[1]
  const css = input.match(/href="\/(assets\/index-[\w-]+\.css)"/)?.[1]
  if (!js || !css) throw Error('公開版の画面ファイルが見つかりません。')
  const bundle = readFileSync(base+js,'utf8')
    .replace(/青空文庫より|収蔵作品/,'静的プレビュー')
    .replace('青空文庫の作品を読み込み中','作品を読み込み中')
    .replace('各節から青空文庫の図書カードを開けます。','各節の末尾に作品情報を掲載しています。')
    .replace('青空文庫のテキストから','青空文庫の収録作品はテキストから')
    .replace('出典　','初期収録分の出典　')
  const asset = 'assets/index-'+sha(bundle).slice(0,12)+'.js'
  let index = input.replace(js,asset)
    .replace(/<link rel="canonical"[^>]*>/,preview)
    .replace(/<meta name="description"[^>]*>/,'<meta name="description" content="ローカルの静的ファイルによる全文検索プレビュー">')
    .replace('<title>','<title>静的プレビュー ｜ ')
  if (!articles) index = index.replace('<a href="/texts/000/000001.html">最初の作品を読む</a>','')
  if (!index.includes(preview) || index.includes('rel="canonical"') || !bundle.includes('静的プレビュー')) {
    throw Error('公開版の画面構成を確認してください。')
  }
  emit('index.html',Buffer.from(bindSearch(index,version,articles,authors)))
  emit(asset,Buffer.from(bundle))
  for (const path of [css,'mark.svg','kappa.webp','kokoro.webp','koya.webp','tono.webp','valley.webp']) {
    emit(path, readFileSync(base+path))
  }
  emit('robots.txt', Buffer.from('User-agent: *\nDisallow: /\n'))
  const engine = buildSync({
    entryPoints:[fileURLToPath(new URL('../src/scale-engine.ts',import.meta.url))],
    bundle:true,minify:true,target:['es2022','safari16.4'],format:'esm',write:false,
    define:{__GRAM_ROOT__:JSON.stringify('/ngram/'+version+'/'),__ARTICLE_COUNT__:String(articles),__PUBLICATION__:'true',__FILTERS__:'{}'}
  }).outputFiles[0]
  emit('ngram/engine.js',engine.contents)
}

function credits(w:Detail, title:string) {
  let source=''
  if (w.sourceUrl) {
    const u=URL.parse(w.sourceUrl)
    if (!u || !/^https?:\/\//i.test(w.sourceUrl) || /[\\\s]/.test(w.sourceUrl) || u.username || u.password) {
      throw Error('出典URLを確認してください。作品ID '+w.id)
    }
    const card = w.original && u.origin==='https://www.aozora.gr.jp'
    source='出典　<a href="'+esc(w.sourceUrl)+'">'+(card?'青空文庫':'')+'「'+title+'」↗</a>　'
  }
  const note=w.original
    ? '<p>原文からルビ・注記・底本情報を分け、本文を節に分割しました。原本の区切りとは異なります。</p>\n'+
      '<p>書誌情報　<a href="https://www.aozora.gr.jp/">青空文庫</a>（<a href="https://creativecommons.org/licenses/by/4.0/deed.ja">CC BY 4.0</a>・抜粋加工）</p>'
    : '<p>文庫管理室で追加した作品を検索用の節に分割しました。</p>'
  return '<aside><p>'+source+'作品ID '+esc(w.id)+'</p>\n'+note+'</aside></main></body></html>'
}

// Build in publication order. IDs, links, catalogue and postings are assigned
// from exactly the same sequence after any deletion or change to section counts.
export function buildPages(works: Detail[],version: string,emit: Emit): {body:string;author:string}[] {
  if(!/^[a-zA-Z0-9_-]+$/.test(version)) throw Error('版番号が不正です。')
  const active=works.filter(w=>!w.deleted)
  const author=Array.from(new Set(active.map(w=>w.author)))
  if (author.length>256) throw Error('この版の著者フィルターは256名までです。')
  const articles=active.reduce((sum,w)=>sum+w.lengths.length,0)
  if (articles>=2**32/stride) throw Error('この版の節数の上限を超えています。')
  const books:Book[]=[], series:[number,string][]=[], shelves:(Book & {index:number})[]=[]
  const rows:{body:string;author:string}[]=[]
  let total=0
  for (const w of active) {
    if (!w.parts || w.parts!==w.lengths.length || !w.title.trim() || !w.author.trim() ||
        [w.title,w.author,w.body,w.sourceUrl].some(s=>s.includes('\0') || /[\uD800-\uDFFF]/u.test(s))) throw Error('作品データを確認してください。作品ID '+w.id)
    const first=rows.length+1
    const book={title:w.title,author:w.author,url:url(first)}
    books.push(book)
    series.push([first,w.title])
    const index=covers.indexOf(w.id)
    if(index>=0)shelves.push({url:book.url,title:w.title,author:w.author,index})
    const title=esc(w.title),by=esc(w.author),aside=credits(w,title)
    const label=w.original?'青空文庫より':'追加作品'
    let at=0, count=0
    for(let i=0;i<w.lengths.length;i++){
      const length=w.lengths[i], part=i+1, n=first+i
      if(!Number.isInteger(length) || length<1 || length>=stride)throw Error('節の長さが不正です。作品ID '+w.id)
      const start=at
      for(let j=0;j<length;j++)at+=w.body.codePointAt(at)!>65535?2:1
      const body=w.body.slice(start,at)
      count+=length
      rows.push({body,author:w.author})
      const prev=i?'<a class="turn" href="'+url(n-1)+'">← 前の節</a>':'<span></span>'
      const next=part<w.parts?'<a class="turn" href="'+url(n+1)+'">次の節 →</a>':'<span></span>'
      const html=`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}　${part} ｜ ${by} ｜ ${name}</title>${preview}<link rel="stylesheet" href="/reader.css"><link rel="icon" href="/mark.svg"><script defer src="/reader.js"></script></head>
<body><header><a class="brand" href="/"><img width="36" height="36" src="/mark.svg" alt="">${name}</a><a id="return" href="/">← 本文検索へ</a></header>
<main><article><div class="intro"><div class="kicker">${label}　／　${numbers.format(length)} 字</div>
<h1>${title}</h1><p>${by}</p></div>
<div class="progress"><span>第 ${part} 節　/　${w.parts} 節</span><progress aria-label="作品内の位置" value="${part}" max="${w.parts}"></progress></div>
<div><div id="text"><p>${esc(body).replaceAll('\n','</p><p>')}</p></div></div></article>
<nav>${prev}<a class="turn" href="${book.url}">冒頭へ</a>${next}</nav>
${aside}`
      if(articleText(html)!==body)throw Error('静的HTMLの本文が一致しません。作品ID '+w.id)
      emit(url(n).slice(1),Buffer.from(html))
    }
    if (at!==w.body.length || count!==w.chars)throw Error('節分けと本文が一致しません。作品ID '+w.id)
    total+=count
  }
  shelves.sort((a,b)=>a.index-b.index)
  if(!shelves.length)books.slice(0,4).forEach((b,index)=>shelves.push({...b,index}))
  emit('catalog.json',Buffer.from(JSON.stringify({author,articles,total,works:active.length,shelves,series})))
  emit('books.json',Buffer.from(JSON.stringify(books)))
  emit('reader.js',Buffer.from(readerScript(active.map(w=>w.lengths))))
  emit('reader.css',Buffer.concat([readFileSync(base+'reader.css'),Buffer.from('\n'),readFileSync(new URL('../src/reading.css',import.meta.url))]))
  shell(version,articles,authorColumn(rows),emit)
  return rows
}
