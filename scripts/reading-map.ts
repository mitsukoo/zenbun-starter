import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { pageSpans, partCount } from '../src/reading-plan.ts'

// One byte per search section: 0 continues a page, 1 starts one, 2+ denotes
// multiple reading pages in a single long section. No terms or text offsets.
export function readingMap(books: readonly (readonly number[])[]) {
  const bytes = Buffer.alloc(books.reduce((size,book)=>size+book.length,0))
  let offset = 0
  for (const lengths of books) {
    for (const {start} of pageSpans(lengths)) {
      const n = partCount(lengths[start])
      if(n>255)throw Error('節が長すぎます。')
      bytes[offset+start] = n
    }
    offset += lengths.length
  }
  return deflateRawSync(bytes,{level:9}).toString('base64')
}

// Compile once, then bind to the exact preview selected for publication.
export function readerScript(books: readonly (readonly number[])[]) {
  const js = buildSync({
    entryPoints:[fileURLToPath(new URL('../src/reading.ts',import.meta.url))],
    bundle:true,minify:true,target:['es2022','safari16.4'],format:'iife',write:false,
  }).outputFiles[0].text
  return bindReadingMap(js,books)
}

export function bindReadingMap(js:string,books: readonly (readonly number[])[]) {
  const slot=/~pages1:[A-Za-z0-9+/=]*~/g
  if(js.match(slot)?.length!==1)throw Error('読書画面を再ビルドしてください。')
  return js.replace(slot,()=> '~pages1:'+readingMap(books)+'~')
}

// Compile the exact reader's page boundaries into a private bitset. The R2
// layout already puts adjacent sections next to one another in document order.
// No words, snippets, character positions or additional public objects.
export function pageStarts(reader:string, articles:number, series:readonly (readonly [number,string])[]) {
  const slots=[...reader.matchAll(/~pages1:([A-Za-z0-9+/=]*)~/g)]
  if(!reader.includes('data-neighbor'))return '' // older reader cannot consume bundled paragraphs
  const invalid=()=>{throw Error('読書ページの区切りと作品目録が一致しません。')}
  if(slots.length!==1||series[0]?.[0]!==1)invalid()
  const map=inflateRawSync(Buffer.from(slots[0][1],'base64'),{maxOutputLength:articles})
  if(map.length!==articles)invalid()
  const bits=Buffer.alloc(Math.ceil(articles/8))
  let first=-1
  for(let i=0;i<articles;i++){
    if(map[i]){
      bits[i>>3]|=1<<(i&7)
      first=i
    }else if(first<0||i-first>=8||map[first]!==1)invalid()
  }
  for(const [id] of series)if(!Number.isInteger(id)||!map[id-1])invalid()
  return bits.toString('base64')
}
