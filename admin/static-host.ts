import {createServer} from 'node:http'
import {extname} from 'node:path'
import {StaticArchive} from './archive.ts'

const mime:Record<string,string>={
  '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8',
  '.json':'application/json; charset=utf-8','.webp':'image/webp','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8',
}
// A fresh origin for each completed build prevents old tabs mixing document IDs.
// The handler has no data source other than prebuilt members of a single archive.
export async function staticHost(archive:StaticArchive) {
  const server=createServer((req,res)=>{
    const host='127.0.0.1:'+req.socket.localPort
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    res.setHeader('X-Robots-Tag','noindex, nofollow')
    if(req.headers.host!==host){res.writeHead(403).end();return}
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return}
    const path=(req.url||'').split('?')[0]
    const key=path==='/'?'index.html':path.slice(1)
    try {
      const data=archive.read(key)
      if(!data){res.writeHead(404).end('Not found');return}
      res.writeHead(200,{'Content-Type':mime[extname(key)]||'application/octet-stream','Content-Length':data.length})
      res.end(req.method==='HEAD'?undefined:data)
    }catch{res.writeHead(500).end('Invalid archive')}
  })
  await new Promise<void>((ok,fail)=>{
    server.once('error',fail)
    server.listen(0,'127.0.0.1',()=>{server.off('error',fail);ok()})
  })
  const address=server.address()
  if(!address||typeof address==='string')throw Error('プレビューを開始できません。')
  return {url:'http://127.0.0.1:'+address.port,archive,close(){
    server.close();server.closeAllConnections();archive.close()
  }}
}
