import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import type {Library} from '../store.ts'
import type {Change,Summary} from './contract.ts'
import type {BuildInfo} from '../build-info.ts'
export type Row={id:string,title:string,author:string,sourceUrl:string,chars:number,parts:number,version:number,bodyHash:string,originalDigest?:string}
export type Snapshot={summary:Summary,version:string,rows:Row[],fingerprint:string,indexDigest?:string}
export function digest(data:string|Buffer){return createHash('sha256').update(data).digest('hex')}

export function publications(library:Library,initial:boolean,info:BuildInfo|null=null):Snapshot{
  const raw=library.list()
  const rows:Row[]=[]
  const totals={works:0,characters:0,articles:0}
  const url=library.db.prepare('SELECT sourceUrl FROM works WHERE id=?')
  const getOriginal=library.db.prepare('SELECT title,author,version,chars,parts,sourceUrl,digest FROM history WHERE id=? AND version=1')
  for(const w of raw){
    if(initial?!w.original:w.deleted)continue
    const row=initial&&w.version>1?getOriginal.get(w.id):w
    if(!row)throw Error('初版の記録がない作品があります。公開管理の初期状態を確認してください。')
    const id=w.id,version=Number(row.version)
    const bodyHash=w.original&&version===1?'initial':digest(library.get(id).body)
    const sourceUrl=String('sourceUrl' in row?row.sourceUrl:url.get(id)!.sourceUrl)
    const chars=Number(row.chars),parts=Number(row.parts)
    const originalDigest=w.original&&version>1?String(getOriginal.get(id)?.digest||''):undefined
    rows.push({id,title:String(row.title),author:String(row.author),version,chars,parts,sourceUrl,bodyHash,originalDigest})
    totals.works++;totals.characters+=chars;totals.articles+=parts
  }
  const version=initial?JSON.parse(readFileSync('deploy/public/release.json','utf8')).version:info?.version||''
  const fingerprint=initial?'initial':info?.fingerprint||''
  return {rows,version,fingerprint,indexDigest:info?.indexDigest,summary:{...totals,...(info?.programId?{programId:info.programId,programVersion:info.programVersion}:{}),id:initial?version:fingerprint.slice(0,24),at:info?.builtAt||''}}
}
export function compare(before:Snapshot,after:Snapshot):Change[]{
  const map=new Map(before.rows.map(w=>[w.id,w]))
  const changes:Change[]=[]
  for(const row of after.rows){
    const {id,title,author,chars}=row
    const old=map.get(id)
    if(!old)changes.push({id,title,author,kind:'add',delta:chars,fields:['新規作品']})
    else{
      const fields:string[]=[]
      if(row.title!==old.title)fields.push('作品名（変更前「'+old.title+'」）')
      if(row.author!==old.author)fields.push('著者（変更前「'+old.author+'」）')
      if(row.sourceUrl!==old.sourceUrl)fields.push('出典URL')
      const beforeHash=old.bodyHash==='initial'?row.originalDigest||'initial':old.bodyHash
      const afterHash=row.bodyHash==='initial'?old.originalDigest||'initial':row.bodyHash
      if(beforeHash!==afterHash)fields.push('本文')
      if(row.parts!==old.parts)fields.push(old.parts+'節 → '+row.parts+'節')
      if(!fields.length&&row.version!==old.version)fields.push('版の更新')
      if(fields.length)changes.push({id,title,author,kind:'edit',delta:chars-old.chars,fields})
      map.delete(id)
    }
  }
  for(const {id,title,author,chars} of map.values())changes.push({id,title,author,kind:'delete',delta:-chars,fields:['公開対象から除外']})
  return changes
}
