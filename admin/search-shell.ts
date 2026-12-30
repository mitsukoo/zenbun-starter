// Both the local preview and hosted editions use the same index generation.
// Only the non-positional author column is inlined, never excerpts or bodies.
export function bindSearch(html:string,version:string,articles:number,authors:Buffer){
  const marker='<meta name="search-layout" content="1">'
  if(!html.includes(marker))throw Error('画面を更新してください。管理室を終了し、npm run admin:refresh の後に静的版を再生成します。')
  const inline=authors.length<=65536?'<meta name="search-authors" content="'+authors.toString('base64')+'">':''
  return html.replace(marker,'<meta name="search-snapshot" content="'+version+'/'+articles+'">'+inline)
}
