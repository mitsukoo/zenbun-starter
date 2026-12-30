// Invert the exact <p> encoding of scripts/html.ts without constructing a
// detached document for each row. Decode only one layer of escaped text.
export function articleText(html:string){
  const head='<div id="text"><p>',tail='</p></div></div></article>'
  const start=html.indexOf(head),end=html.indexOf(tail,start+head.length)
  if(start<0||end<0)throw Error('記事テンプレートが不正')
  return html.slice(start+head.length,end).replaceAll('</p><p>','\n')
    .replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')
}
// Find the excerpt boundaries without expanding thousands of characters into
// one JS string per character. Move both boundaries by Unicode code points.
function move(text:string,at:number,count:number){
  while(count<0&&at>0){
    const c=text.charCodeAt(--at)
    if(c>=0xdc00&&c<=0xdfff&&at>0)at--
    count++
  }
  while(count>0&&at<text.length){
    at+=text.codePointAt(at)!>0xffff?2:1
    count--
  }
  return at
}
export function highlight(terms:string[]){
  const width=Math.max(108,...terms.map(t=>Array.from(t).length+48))
  const pattern=terms.slice().sort((a,b)=>b.length-a.length).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')
  const regex=pattern?new RegExp('('+pattern+')','gu'):null
  return (body:string,clipped=false)=>{
    if(!regex)return [{mark:false,text:body.slice(0,move(body,0,width))}]
    let first=Infinity
    for(const t of terms){
      const i=body.indexOf(t)
      if(i!==-1)first=Math.min(first,i)
    }
    if(!Number.isFinite(first))throw Error('本文と索引の不一致')
    const start=clipped?0:move(body,first,-38),end=clipped?body.length:move(body,start,width)
    const parts=body.slice(start,end).split(regex)
    if(start)parts[0]='…'+parts[0]
    if(end<body.length)parts[parts.length-1]+='…'
    return parts.map((text,i)=>({mark:i%2===1,text})).filter(p=>p.text)
  }
}
