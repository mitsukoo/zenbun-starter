import {Cursor,biShard} from './gram-codec.ts'

// A common prefix/suffix pair has an exact, non-positional document list.
// Sparse tails are checked against at most one result page of public articles.
export const verificationLimit=10
export const joinPath=(a:number,b:number)=>'joins/'+biShard(a,b).toString(16).padStart(3,'0')+'.ngz'
export type Match={ids:number[],token:number}
export function readSet(bytes:Uint8Array,left:number,right:number):Match{
  const c=new Cursor(bytes)
  while(c.at<bytes.length){
    const a=c.next(),b=c.next(),length=c.next(),end=c.at+length
    if(end>bytes.length)throw Error('文書リストの破損')
    if(left===a&&right===b){
      const token=c.next(),ids:number[]=[]
      let doc=0
      while(c.at<end){doc+=c.next();ids.push(doc)}
      if(c.at!==end)throw Error('文書リストの破損')
      return {ids,token}
    }
    c.at=end
  }
  return {ids:[],token:0}
}
