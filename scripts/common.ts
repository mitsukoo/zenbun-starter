import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

export const mkdir = (p:string) => mkdirSync(p, { recursive:true })
export const json = <T = any>(p:string):T => JSON.parse(readFileSync(p, 'utf8'))
export const save = (p:string, v:unknown) => writeFileSync(p, JSON.stringify(v,null,2)+'\n')
export const sha = (s:string|Uint8Array) => createHash('sha256').update(s).digest('hex')
export const esc = (s:string) => s.replaceAll('&', '&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
export const digits = (n:number) => String(n).padStart(6,'0')
export const urlFor = (id:string) => '/texts/'+id.slice(0,3)+'/'+id+'.html'
export const seed = 20261230
export function random(start=seed) {
  let x = start >>> 0
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296 }
}
export const prefectures = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ')
export const categories = '山里 海辺 水辺 街道 里山 森林 峠道 雪国 漁村 城下町'.split(' ').flatMap(place=>
  '伝承 説話 風習 祭礼 信仰 暮らし 四季 生き物 旅 芸能'.split(' ').map(kind=>place+'の'+kind))
export type Article = {
  id:string; title:string; body:string; author:string; originalWork:string; workId:string
  sourceUrl:string; prefecture:string; category:string; tags:string[]; latitude:number
  longitude:number; syntheticMetadata:true; part:number; kind:'short'|'long'; chars:number
}
export const records = ():Article[] => readFileSync('data/articles.ndjson','utf8').trimEnd().split('\n').map(s=>JSON.parse(s))
export const percentile = (nums:number[],p:number) => [...nums].sort((a,b)=>a-b)[Math.max(0,Math.ceil(nums.length*p)-1)]
export function stats(nums:number[]){
  const s=[...nums].sort((a,b)=>a-b)
  const n=s.length
  if(!n) throw Error('測定値がありません')
  return {median:(s[Math.floor((n-1)/2)]+s[Math.floor(n/2)])/2,p95:s[Math.ceil(n*.95)-1],max:s[n-1]}
}
