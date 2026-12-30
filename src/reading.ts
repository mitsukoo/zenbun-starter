import {decodePages,groupNumbers,readingLink} from './reading-links.ts'
import {parseTerms} from './gram-codec.ts'
import {splitOffsets} from './reading-plan.ts'

// This slot is filled from the same static snapshot as the search index.
const packed = '~pages1:~'
const article=document.querySelector('article')!
const text=document.querySelector<HTMLElement>('#text')!
const nav=document.querySelector('nav')!
const progress=document.querySelector('progress')!
const back=document.querySelector<HTMLAnchorElement>('#return')!
const baseText=Array.from(text.querySelectorAll('p'),p=>p.textContent!).join('\n')
// A document may include inert paragraphs for this page only.
// Reading them as text keeps source markup out of the rendered DOM.
const neighbors=new Map<number,string>()
for(const node of document.querySelectorAll<HTMLTemplateElement>('template[data-neighbor]')){
  const paragraphs=node.content.querySelectorAll('p')
  if(paragraphs.length)neighbors.set(Number(node.dataset.neighbor),Array.from(paragraphs,p=>p.textContent!).join('\n'))
  node.remove()
}
const requested=Number(location.pathname.match(/\/(\d{6})\.html$/)?.[1])
// A single AWS object serves every result within the page. Keep the section
// in the URL, not the first one in the object, as the scroll target.
const base=Number(article.dataset.pageStart||requested)
if(base!==requested)neighbors.set(base,baseText)
const original=base===requested?baseText:neighbors.get(requested)??''
const first=base-progress.value+1
let groups:Uint32Array|undefined
const total=progress.max
const bookTitle=document.querySelector('h1')!.textContent!
const initialTitle=document.title
const kicker=document.querySelector('.kicker')!
const credit=kicker.textContent!.split('／')[0].trim()
const originalNav=nav.cloneNode(true) as HTMLElement
const initialProgress=progress.value
const initialLabel=document.querySelector('.progress span')!.textContent!
const originalCount=kicker.textContent!
type Page={start:number,end:number,part:number}
type Section={id:number,body:string}
let revision=0

function path(id:number) {
  const n=String(id).padStart(6,'0')
  return '/texts/'+n.slice(0,3)+'/'+n+'.html'
}

// Resolve just this work. A page stops at the next positive byte or work end.
function pagesForBook(){
  const map=decodePages(packed.slice(8,-1))
  if(document.documentElement.dataset.grouped==='1')groups??=groupNumbers(map)
  if(!Number.isSafeInteger(first)||first<1||first+total-1>map.length||!map[first-1])throw Error()
  const pages:Page[]=[]
  for(let id=first;id<first+total;){
    const count=map[id-1]
    let end=id+1
    while(end<first+total && !map[end-1])end++
    if(!count || end-id>8 || (count>1&&end!==id+1))throw Error()
    for(let part=0;part<count;part++)pages.push({start:id,end,part})
    id=end
  }
  return pages
}

async function load(id:number,signal:AbortSignal):Promise<Section>{
  if(id===requested)return {id,body:original}
  const inline=neighbors.get(id)
  if(inline)return {id,body:inline}
  const res=await fetch(path(id),{signal,redirect:'error',credentials:'omit'})
  if(!res.ok)throw Error()
  const doc=new DOMParser().parseFromString(await res.text(),'text/html')
  const status=doc.querySelector('progress')
  if(!status||status.value!==id-first+1||status.max!==total||
    doc.querySelector('h1')?.textContent!==bookTitle||
    doc.querySelector('.intro p')?.textContent!==document.querySelector('.intro p')?.textContent||
    doc.querySelector('aside')?.textContent!==document.querySelector('aside')?.textContent)throw Error()
  const body=Array.from(doc.querySelectorAll('#text p'),p=>p.textContent!).join('\n')
  if(!body)throw Error()
  return {id,body}
}

function appendBody(fragment:DocumentFragment,section:Section,regex:RegExp|null){
  const start=fragment.childNodes.length
  for(const paragraph of section.body.split('\n')){
    const p=document.createElement('p')
    p.dataset.section=String(section.id)
    if(!regex)p.textContent=paragraph
    else paragraph.split(regex).forEach((piece,i)=>{
      if(i%2===0)p.append(piece)
      else{
        const mark=document.createElement('mark')
        mark.textContent=piece
        p.append(mark)
      }
    })
    fragment.append(p)
  }
  return fragment.childNodes[start] as HTMLElement
}

function link(page:Page|undefined,label:string,params:URLSearchParams,home=false){
  if(!page)return document.createElement('span')
  const a=document.createElement('a')
  a.className='turn'
  a.textContent=label
  a.href=readingLink(path(page.start),groups)
  const hash=new URLSearchParams(params)
  // User-initiated page turns carry an explicit part so a search hit doesn't
  // pull the reader back to the same part of a long section.
  if(page.part||hash.has('q'))hash.set('read',String(page.part+1))
  a.hash=hash.toString()
  if(home&&page.start===first&&page.part===0)a.setAttribute('aria-label','作品の冒頭へ')
  return a
}

let active:AbortController|undefined
async function render(){
  const run=++revision
  active?.abort()
  const controller=active=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),8000)
  const hash=new URLSearchParams(location.hash.slice(1))
  const read=Number(hash.get('read'))
  const manual=Number.isSafeInteger(read)&&read>=1
  for(const key of [...hash.keys()])if(!['q','author','page'].includes(key))hash.delete(key)
  const terms=parseTerms((hash.get('q')||'').slice(0,120)).sort((a,b)=>b.length-a.length)
  const pattern=terms.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')
  const regex=pattern?new RegExp('('+pattern+')','gu'):null
  back.href=hash.size?'/?'+hash.toString():'/'
  back.textContent=hash.size?'← 検索結果へ':'← 本文検索へ'
  article.dataset.reading='loading'
  article.setAttribute('aria-busy','true')
  const fragment=document.createDocumentFragment()
  let target:HTMLElement|undefined
  try{
    const pages=pagesForBook()
    if(article.dataset.pageStart&&(!original||!groups?.[requested-1]||
      groups[requested-1]!==groups[base-1]||readingLink(path(requested),groups)!==location.pathname+location.search))throw Error()
    // Match the result excerpt: first exact occurrence inside the selected
    // search section, even if an earlier section also contains the term.
    const match=regex?original.search(regex):-1
    const cuts=splitOffsets(original)
    if(regex && cuts.length>1){
      // Keep a matching phrase together when it straddles a reading break.
      for(const m of original.matchAll(regex)){
        const end=m.index!+m[0].length
        for(let i=1;i<cuts.length;i++)if(cuts[i]>m.index!&&cuts[i]<end)cuts[i]=end
      }
    }
    const part=manual?Math.min(read,cuts.length)-1:Math.max(0,cuts.findLastIndex(x=>x<=match))
    const index=pages.findIndex(p=>p.start<=requested&&requested<p.end&&p.part===part)
    if(index<0)throw Error()
    const page=pages[index]
    const sections=await Promise.all(Array.from({length:page.end-page.start},(_,i)=>load(page.start+i,controller.signal)))
    if(run!==revision)return
    let chars=0
    for(const section of sections){
      const body=section.id===requested?section.body.slice(cuts[part],cuts[part+1]):section.body
      chars+=Array.from(body).length
      const p=appendBody(fragment,{id:section.id,body},regex)
      if(section.id===requested&&!manual){
        target=fragment.querySelector<HTMLElement>('p[data-section="'+requested+'"] mark')??
          (requested!==page.start?p:undefined)
      }
    }
    kicker.textContent=credit+'　／　'+chars.toLocaleString('ja-JP')+' 字'
    document.querySelector('.progress span')!.textContent=(index+1)+' / '+pages.length+' ページ'
    progress.max=pages.length
    progress.value=index+1
    document.title=bookTitle+'　'+(index+1)+'ページ'+initialTitle.slice(initialTitle.indexOf(' ｜ '))
    nav.replaceChildren(link(pages[index-1],'← 前へ',hash),link(pages[0],'冒頭へ',hash,true),link(pages[index+1],'次へ →',hash))
    article.dataset.reading='ready'
  }catch{
    if(run!==revision)return
    // A stale page number (e.g. an old bookmark after an edit) must not
    // display a different work. The original section URL is always valid.
    if(article.dataset.pageStart&&location.search){
      location.replace(location.pathname+location.hash)
      return
    }
    // The original standalone HTML and section links remain usable offline.
    fragment.replaceChildren()
    appendBody(fragment,{id:requested,body:original},regex)
    target=fragment.querySelector('mark')??undefined
    nav.replaceChildren(...Array.from(originalNav.cloneNode(true).childNodes))
    for(const a of nav.querySelectorAll('a'))a.hash=hash.toString()
    kicker.textContent=originalCount
    progress.max=total
    progress.value=initialProgress
    document.querySelector('.progress span')!.textContent=initialLabel
    document.title=initialTitle
    article.dataset.reading='section'
  }finally{clearTimeout(timeout)}
  text.replaceChildren(fragment)
  article.removeAttribute('aria-busy')
  if(target?.matches('mark'))target.classList.add('reading-hit')
  if(target||manual||run>1)requestAnimationFrame(()=>{
    if(run!==revision)return
    if(target)target.scrollIntoView({block:'center',behavior:'instant'})
    else window.scrollTo(0,0)
  })
}
window.addEventListener('hashchange',()=>void render())
void render()
