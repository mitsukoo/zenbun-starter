// The release ID only appears in the origin URI, never in public links.
// Reuse the Terraform gate to guarantee both routing modes enforce the same allowlist.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import type { AwsConfig, Release, Remote } from './contract.ts'

export type Gate=Pick<Release,'id'|'articles'|'version'|'js'|'css'|'groups'>&{dataId?:string}
const validId=(id:string)=>typeof id==='string'&&/^[\da-f]{24}$/.test(id)
export const uiFiles=(g:Gate)=>['index.html','reader.js','reader.css','assets/'+g.js,'assets/'+g.css]
const template=readFileSync(new URL('../../deploy/public/gate.js.tftpl',import.meta.url),'utf8')
export const check:(value:unknown,message:string)=>asserts value=(value,message)=>{
  if(!value)throw Error(message)
}
// The immutable base is always a full release, never another UI overlay.
export function uiOverlay(current:Gate,release:Gate):Gate{
  const dataId=current.dataId??current.id
  check(validId(current.id)&&validId(dataId)&&validId(release.id)&&release.id!==current.id,
    '画面の更新には公開済みのデータ版と新しい画面が必要です。')
  check(current.version===release.version&&current.articles===release.articles&&
    current.js===release.js&&current.css===release.css,
    '公開中の本文・検索索引の版または画面ファイル名が異なります。')
  const {id,version,articles,js,css,groups}=release
  return {id,version,articles,js,css,dataId,...(groups?{groups}:{})}
}
// The reader and the search engine need distinct cache keys. The viewer function
// runs after the path allowlist and rewrites only an explicit grouped page request.
// Keep the legacy source byte-identical for site checks and rollback.
export function groupPrefix(g:Gate){
  const groups=g.groups
  check(groups&&validId(g.id)&&validId(groups.id)&&Number.isSafeInteger(groups.count)&&
    groups.count>0&&groups.count<=g.articles&&groups.count<524288,'読書ページの版・件数が不正です。')
  return 'releases/pages-'+groups.id+'/'
}
export function* groupFiles(g:Gate){
  groupPrefix(g)
  for(let i=1;i<=g.groups!.count;i++)yield String(i).padStart(6,'0')+'.html'
}
function pageRoute(g:Gate){
  if(!g.groups)return ''
  const prefix=groupPrefix(g)
  return `
    var p = r.querystring && r.querystring.p;
    if (p !== undefined) {
        if (r.uri.slice(0, 7) !== '/texts/' || !p || p.multiValue || typeof p.value !== 'string' ||
            Object.keys(r.querystring).length !== 1 || !/^\\d{6}$/.test(p.value) ||
            +p.value < 1 || +p.value > ${g.groups.count}) return deny(404);
        r.uri = '/${prefix}' + p.value + '.html';
        r.querystring = {};
        return r;
    }
    `
}
export function renderGate(domain:string,release:Gate){
  const {id,version,js,css,articles,dataId}=release
  check(/^[a-z0-9][a-z0-9.-]+\.[a-z]+$/.test(domain)&&
    /^p2-[\da-f]{16}$/.test(version)&&/^[\w-]+\.js$/.test(js)&&/^[\w-]+\.css$/.test(css)&&
    Number.isSafeInteger(articles)&&articles>0&&articles<524288&&
    (id===''||validId(id))&&(dataId===undefined||(validId(id)&&validId(dataId))),
    '配信用の版・ホスト名・パスを確認してください。')
  const params:Record<string,string>={domain,version,js,css,total:String(articles)}
  const source=template.replace(/\$\{(\w+)\}/g,(_,key)=>params[key])
  const pages=pageRoute(release)
  if(!id)return source
  check(source.split('return r;').length===6,'配信関数の書式が変わりました。')
  const routed=source.replaceAll('return r;','return route(r);')
  if(!dataId)return routed+"function route(r) { "+pages+"r.uri = '/releases/"+id+"' + r.uri; return r; }\n"
  const condition=uiFiles(release).map(k=>"r.uri === '/"+k+"'").join(' || ')
  return routed+"function route(r) { "+pages+"var ui = "+condition+"; r.uri = (ui ? '/releases/ui-"+id+
    "' : '/releases/"+dataId+"') + r.uri; return r; }\n"
}
export function parseGate(domain:string,source:string):Gate{
  const key=(pattern:RegExp)=>source.match(pattern)?.[1]??''
  const full=key(/'\/releases\/([\da-f]{24})'/)
  const ui=key(/'\/releases\/ui-([\da-f]{24})'/)
  const pages=key(/'\/releases\/pages-([\da-f]{24})\/'/)
  const gate={
    id:ui||full,...(ui?{dataId:full}:{}),
    ...(pages?{groups:{id:pages,count:Number(key(/\+p\.value > (\d+)/))}}:{}),
    version:key(/(p2-[\da-f]{16})/),
    articles:Number(key(/\+m\[2\] <= (\d+)/)),
    js:key(/'\/assets\/([\w-]+\.js)'/),css:key(/'\/assets\/([\w-]+\.css)'/)
  }
  check(renderGate(domain,gate).trimEnd()===source.trimEnd(),'このサイト専用の公開パス制限関数を確認できません。')
  return gate
}
export const hash=(source:string)=>createHash('sha256').update(source).digest('hex')
export function remoteFor(c:AwsConfig,source:string):Remote{
  const gate=parseGate(c.domain,source)
  const scope=[c.account,c.region,c.bucket,c.distribution,c.functionName,c.domain]
  return {key:gate.id||'root-'+hash(source).slice(0,24),state:JSON.stringify({scope,source})}
}
export function checkedSource(c:AwsConfig,ref:Remote):string{
  const {source}=JSON.parse(ref.state)
  const expected=remoteFor(c,source)
  check(ref.key===expected.key&&ref.state===expected.state,'公開先が保存済みの配信記録と異なります。')
  return source
}
export const prefixOf=(id:string)=>id?'releases/'+id+'/':''
export const uiPrefix=(id:string)=>{
  check(validId(id),'配信する画面の版番号が不正です。')
  return prefixOf('ui-'+id)
}
export function* publicFiles(g:Gate) {
  yield* ['index.html','catalog.json','books.json','reader.js','reader.css','robots.txt','sitemap.xml',
    'mark.svg','kappa.webp','kokoro.webp','koya.webp','tono.webp','valley.webp','ngram/engine.js',
    'assets/'+g.js,'assets/'+g.css]
  for(let i=1;i<=g.articles;i++){
    const id=String(i).padStart(6,'0')
    yield 'texts/'+id.slice(0,3)+'/'+id+'.html'
  }
  const root='ngram/'+g.version+'/'
  yield root+'filters/author.ngz'
  for(const [type,count,width] of [['uni',1024,3],['bi',32768,4],['joins',65536,4],['routes',4096,3]] as const){
    for(let i=0;i<count;i++)yield root+type+'/'+i.toString(16).padStart(width,'0')+'.ngz'
  }
}
