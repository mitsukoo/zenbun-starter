// Unicode code points never exceed 21 bits. Arithmetic uses exact 42-bit keys.
export const radix = 0x200000
export const stride = 8192
export const uniBuckets = 1024
export const biBuckets = 4096
export const uniShard = (cp:number) => (Math.imul(cp,0x9e3779b1)>>>0) % uniBuckets
export function biShard(a:number,b:number) {
  let h = Math.imul(a,0x9e3779b1)^Math.imul(b,0x85ebca77)
  h = Math.imul(h^(h>>>16),0xc2b2ae35)
  return (h^(h>>>13)) & (biBuckets-1)
}
export const pathFor = (kind:'uni'|'bi',shard:number)=>kind+'/'+shard.toString(16).padStart(3,'0')+'.ngz'
export function put(out:number[],v:number){
  while(v>=128){out.push((v&127)|128);v>>>=7}
  out.push(v)
}
export class Cursor {
  at=0
  constructor(readonly bytes:Uint8Array){}
  next(){
    let n=0
    for(let shift=0;shift<35;shift+=7){
      const b=this.bytes[this.at++]
      if(b===undefined)throw Error('truncated shard')
      n|=(b&127)<<shift
      if(b<128)return n>>>0
    }
    throw Error('invalid varint')
  }
}

// Each block carries its full key, so hash collisions never count as matches.
export function postings(bytes:Uint8Array,a:number,b?:number) {
  const c=new Cursor(bytes)
  const out:number[]=[]
  while(c.at<bytes.length) {
    const first=c.next(),second=b===undefined?undefined:c.next()
    const size=c.next(),end=c.at+size
    if(end>bytes.length)throw Error('broken block')
    if(first===a && second===b){
      let doc=0
      while(c.at<end) {
        const code=c.next()
        if(b===undefined){doc+=code;out.push(doc);continue}
        doc+=code>>>1
        const n=code&1?c.next():1
        let pos=0
        for(let i=0;i<n;i++){pos+=c.next();out.push(doc*stride+pos)}
      }
      if(c.at!==end)throw Error('broken posting list')
      break
    }
    c.at=end
  }
  return out
}

// Ordered intersection, optionally aligning the RHS at a known position offset.
export function intersect(left:number[],right:number[],offset=0) {
  const ans:number[]=[]
  let i=0,j=0
  while(i<left.length && j<right.length){
    const d=left[i]+offset-right[j]
    if(d<0)i++
    else if(d>0)j++
    else {
      if(!offset || Math.floor(left[i]/stride)===Math.floor(right[j]/stride)) ans.push(left[i])
      i++;j++
    }
  }
  return ans
}
export function phrase(lists:number[][]){
  if(!lists.length)return []
  let starts=lists[0]
  for(let i=1;i<lists.length&&starts.length;i++)starts=intersect(starts,lists[i],i)
  const ids:number[]=[]
  for(const n of starts){
    const doc=Math.floor(n/stride)
    if(ids[ids.length-1]!==doc)ids.push(doc)
  }
  return ids
}
export function parseTerms(q:string|null) {
  const text=(q??'').normalize('NFC').trim()
  if(!text)return []
  if(text.length>1&&text.startsWith('"')&&text.endsWith('"'))return [text.slice(1,-1)]
  return [...new Set(text.split(/\s+/u))]
}
