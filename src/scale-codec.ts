import {Cursor} from './gram-codec.ts'
export const splitLimit=3400
// The route only selects a bucket, never decides a match.
export function slot(a:number,b:number,kind:'bi'|'joins'){
  let h=Math.imul(a,0x9e3779b1)^Math.imul(b,0x85ebca77)
  h=Math.imul(h^(h>>>16),0xc2b2ae35)
  return (h^(h>>>13))&(kind==='bi'?32767:65535)
}
export const fileFor=(kind:'bi'|'joins',i:number)=>kind+'/'+i.toString(16).padStart(4,'0')+'.ngz'
export function list(c:Cursor,end:number,capacity:number){
  const dst=new Uint32Array(Math.min(capacity,end-c.at))
  let n=0,last=0
  while(c.at<end){last+=c.next();dst[n++]=last}
  if(c.at!==end||n>dst.length||last>capacity)throw Error('記事番号が規格外です')
  return dst.subarray(0,n)
}
export function lookup(bytes:Uint8Array,cap:number,a:number,b?:number,route=-1){
  const c=new Cursor(bytes)
  while(c.at<bytes.length){
    const left=c.next(),right=b===undefined?undefined:c.next(),size=c.next(),end=c.at+size
    if(end>bytes.length)throw Error('索引ブロックの長さが不正です')
    if(left===a&&right===b){
      const token=b===undefined?0:c.next(),ids=list(c,end,cap)
      return {token,ids,inherit:size<=splitLimit?route:-1}
    }
    c.at=end
  }
  return {token:0,ids:new Uint32Array(0),inherit:-1}
}
export function common(groups:Uint32Array[]){
  const rows=[...new Set(groups)].sort((a,b)=>a.length-b.length)
  if(rows.length===1||!rows[0].length)return rows[0]
  // Preserve the postings arrays. Only one temporary intersection is needed.
  const left=rows[0].slice()
  let n=left.length
  for(const right of rows.slice(1)){
    let j=0,k=0
    for(let i=0;i<n&&j<right.length;i++){
      const id=left[i]
      while(j<right.length&&right[j]<id)j++
      if(right[j]===id)left[k++]=id
    }
    n=k
    if(!n)break
  }
  return left.subarray(0,n)
}
