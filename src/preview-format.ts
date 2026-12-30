// Every eligible literal has a file. This rule is shared by the static builder
// and client; there is no vocabulary tailored to individual benchmark inputs.
export function eligible(term:string,df:number){
  return df>=64&&/^[\p{L}\p{N}々ー]{1,2}$/u.test(term)
}
export function previewPath(term:string){
  const hex=Array.from(term,c=>c.codePointAt(0)!.toString(16))
  return 'preview/'+hex[0].slice(-2)+'/'+hex.join('-')+'.ngz'
}
export const recordSize=10
// Sorted fixed-size directory; only materialize the selected excerpt.
const decoder=new TextDecoder()
export function lookup(bytes:Uint8Array,id:number) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const n=view.getUint16(0,true)
  let l=0,r=n
  while(l<r){
    const i=(l+r)>>>1
    const at=2+recordSize*i
    const key=view.getUint32(at,true)
    if(key<id)l=i+1
    else if(key>id)r=i
    else{
      const start=i?view.getUint32(at-4,true):2+n*recordSize
      const end=view.getUint32(at+6,true)
      if(start>end||end>bytes.length)throw Error('抜粋ファイルの破損')
      return {first:view.getUint16(at+4,true),text:()=>decoder.decode(bytes.subarray(start,end))}
    }
  }
}
