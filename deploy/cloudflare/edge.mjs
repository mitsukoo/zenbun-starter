// The builder appends release and packs. Only lengths and private object keys
// are embedded. Never mount the pack directory or forward a client's Range.
export const headers = {
  'X-Robots-Tag':'noindex, nofollow',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  'Referrer-Policy':'no-referrer',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
  'Cross-Origin-Resource-Policy':'same-origin'
}
function locate(path) {
  const m=/^\/texts\/(\d{3})\/(\d{6})\.html$/.exec(path)
  if (m && m[1]===m[2].slice(0,3) && +m[2]>0 && +m[2]<=release.articles) return +m[2]-1
  const root='/ngram/'+release.version+'/'
  if (!path.startsWith(root)) return -1
  const k=path.slice(root.length)
  if (k==='filters/author.ngz') return release.articles
  const match=/^(uni|bi|joins|routes)\/([a-f\d]{3,4})\.ngz$/.exec(k)
  if (!match) return -1
  const [base,size,width]={uni:[1,1024,3],bi:[1025,32768,4],joins:[33793,65536,4],routes:[99329,4096,3]}[match[1]]
  const n=parseInt(match[2],16)
  return n<size && width===match[2].length ? release.articles+base+n : -1
}
function part(i) {
  let lo=0,hi=packs.length
  while (hi-lo>1) {
    const mid=(lo+hi)>>>1
    if (packs[mid].first<=i) lo=mid
    else hi=mid
  }
  const p=packs[lo]
  if (!p.table) {
    const s=atob(p.sizes)
    const t=new Uint32Array(s.length/2+1)
    t[0]=t.length*4
    for(let j=0;j<s.length;j+=2) t[j/2+1]=t[j/2]+s.charCodeAt(j)+256*s.charCodeAt(j+1)
    p.table=t
  }
  const j=i-p.first
  return {key:p.key,offset:p.table[j],length:p.table[j+1]-p.table[j]}
}
const fail=(status,extra={})=>new Response(null,{status,headers:{...headers,'Cache-Control':'no-store',...extra}})
let starts
function readingSpan(id) {
  if(!starts)starts=atob(release.starts)
  const begins=i=>starts.charCodeAt(i>>3)&(1<<(i&7))
  let start=id,end=id+1
  while(start>0&&!begins(start)&&id-start<8)start--
  while(end<release.articles&&!begins(end)&&end-start<=8)end++
  if(!begins(start)||end-start>8)throw Error('Invalid reading map')
  return {start,end}
}

// Contiguous slices in one private object use one R2 GET. At a pack boundary
// read only the tail of the first object and the head of the next. Client
// Range, query strings and fragments never determine an offset or a length.
async function readPage(archive,id,start,end) {
  const groups=[]
  for(let n=start;n<end;n++){
    const {key,offset,length}=part(n)
    let group=groups.at(-1)
    if(!group||group.key!==key){
      group={key,offset,length:0,sizes:[]}
      groups.push(group)
    }
    if(offset!==group.offset+group.length)throw Error('Unexpected offset')
    group.length+=length
    group.sizes.push(length)
  }
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const chunks=await Promise.all(groups.map(async({key,offset,length,sizes})=>{
    const object=await archive.get(key,{range:{offset,length}})
    if(!object||object.range?.offset!==offset||object.range?.length!==length)throw Error('Invalid range')
    const bytes=new Uint8Array(await object.arrayBuffer())
    if(bytes.length!==length)throw Error('Truncated range')
    let at=0
    return sizes.map(size=>{
      const from=at
      at+=size
      return decoder.decode(bytes.subarray(from,at))
    })
  }))
  const docs=chunks.flat()
  const base=docs[id-start]
  const pos=base.lastIndexOf('</body>')
  const progress=doc=>doc.match(/<progress [^>]*value="(\d+)" max="(\d+)"/)
  const ref=progress(base)
  if(!ref||pos<0)throw Error('Invalid document')
  let extra=''
  for(const [i,doc] of docs.entries()){
    if(start+i===id)continue
    const data=progress(doc)
    const from=doc.indexOf('<div id="text">')
    const to=doc.indexOf('</div></div></article>',from)
    if(!data||data[2]!==ref[2]||Number(data[1])-i!==Number(ref[1])-(id-start)||from<0||to<0)
      throw Error('Different work')
    const html=doc.slice(from+'<div id="text">'.length,to)
    // Generated markup only; any unescaped tag other than a plain paragraph
    // fails closed. No author metadata or navigation is repeated.
    if(!html.startsWith('<p>')||!html.endsWith('</p>')||/<(?!\/?p>)/.test(html))throw Error('Invalid paragraphs')
    extra+='<template data-neighbor="'+(start+i+1)+'">'+html+'</template>'
  }
  return base.slice(0,pos)+extra+base.slice(pos)
}

export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url)
    if(request.method!=='GET' && request.method!=='HEAD') return fail(405,{Allow:'GET, HEAD'})
    const id=locate(url.pathname)
    if(id<0) return fail(404)
    const ip=request.headers.get('CF-Connecting-IP')
    if (!ip) return fail(403)
    const html=id<release.articles
    // A navigation advertises HTML. Plain fetch() for snippets/verification
    // keeps the original byte-for-byte section, including on old clients.
    const reader=html && release.starts && /(?:^|,)\s*text\/html\s*(?=[;,]|$)/i.test(request.headers.get('accept')||'')
    const {start,end}=reader?readingSpan(id):{start:id,end:id+1}
    const grouped=end-start>1
    // Charge each source section against the existing per-IP limit, even for
    // cached responses. These are internal service bindings, not visitor calls.
    const check=()=>env.GATE.fetch('https://limit.internal/',{headers:{'x-visitor':ip}})
    const gates=grouped?await Promise.all(Array.from({length:end-start},check)):[await check()]
    if(gates.some(g=>g.status===429))return fail(429,{'Retry-After':'60'})
    if(gates.some(g=>!g.ok))return fail(503)
    const {key,offset,length}=part(id)
    const revision=release.id||release.version
    const tag=grouped?'"page1-'+revision+'-'+id+'-'+start+'-'+end+'"':'"'+key.slice(0,24)+'-'+offset+'"'
    const meta={...headers,'Content-Type':html?'text/html; charset=utf-8':'application/octet-stream',
      ...(html?{'Vary':'Accept'}:{}),
      'Cache-Control':html?'public, max-age=0, s-maxage=86400':'public, max-age=31536000, immutable',
      'ETag':tag}
    // Cloudflare may weaken the validator when it compresses the payload.
    const conditions=request.headers.get('If-None-Match')
    if(conditions && conditions.split(',').some(value=>{
      const v=value.trim()
      return v==='*' || v===tag || v==='W/'+tag
    })) return new Response(null,{status:304,headers:meta})
    if(request.method==='HEAD')return new Response(null,{headers:meta})
    // Vary by release, never by a reader's search query or URL fragment.
    url.search='?release='+release.version+'-'+revision+(grouped?'&view=page1':'')
    const cache=caches.default
    const cached=await cache.match(url.href)
    if(cached)return cached
    let data
    if(grouped){
      try{data=await readPage(env.ARCHIVE,id,start,end)}
      catch{return fail(503)}
    }else{
      const object=await env.ARCHIVE.get(key,{range:{offset,length}})
      if(!object || object.range?.offset!==offset || object.range?.length!==length) return fail(503)
      data=await object.arrayBuffer()
      if(data.byteLength!==length) return fail(503)
    }
    const res=new Response(data,{headers:meta})
    ctx.waitUntil(cache.put(url.href,res.clone()).catch(()=>{}))
    return res
  }
}
