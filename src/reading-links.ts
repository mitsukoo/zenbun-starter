import {inflateSync} from 'fflate'

export function decodePages(base64:string){
  return inflateSync(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)))
}

// Only multi-section spans have separate AWS objects. Assign consecutive
// numbers in document order, so the edge needs only the upper bound.
export function groupNumbers(map:Uint8Array) {
  const numbers=new Uint32Array(map.length)
  let serial=0
  for(let start=0;start<map.length;){
    let end=start+1
    while(end<map.length&&!map[end])end++
    if(!map[start]||end-start>8||(end>start+1&&map[start]!==1))throw Error('Invalid reading map')
    if(end>start+1)numbers.fill(++serial,start,end)
    start=end
  }
  return numbers
}

export function readingLink(path:string,groups?:Uint32Array){
  if(!groups)return path
  const id=Number(path.match(/^\/texts\/\d{3}\/(\d{6})\.html$/)?.[1])
  const serial=groups[id-1]
  return serial?path+'?p='+String(serial).padStart(6,'0'):path
}
