import { fork, type ChildProcess } from 'node:child_process'
import { existsSync, renameSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { StaticArchive } from './archive.ts'
import { staticHost } from './static-host.ts'
import { currentProgram } from './publish/program.ts'
import { fingerprint } from './snapshot.ts'
import type { StaticStatus } from './build-info.ts'
import type { Library } from './store.ts'
import { AdminError } from './types.ts'

type Hosted=Awaited<ReturnType<typeof staticHost>>
export class BuildManager {
  private archivePath:string
  private hosted?:Hosted
  private busy=false
  private error=''
  private stage=''
  private startedAt=0
  private elapsedMs=0
  private child?:ChildProcess
  private closed=false
  constructor(private library:Library,private source:string){
    this.archivePath=join(dirname(source),'preview.zip')
  }

  async load(){
    if(!existsSync(this.archivePath))return
    try{this.hosted=await this.open(this.archivePath)}
    catch{this.error='前回のプレビューが読み込めません。再生成してください。'}
  }
  private async open(path:string){
    const archive=new StaticArchive(path)
    try{return await staticHost(archive)}
    catch(e){archive.close();throw e}
  }
  get url(){return this.hosted?.url}
  status():StaticStatus{
    const info=this.hosted?.archive.info??null
    return {
      info,changed:!info||info.searchLayout!==1||!currentProgram(info.programId)||info.fingerprint!==fingerprint(this.library.db),
      archiveBytes:this.hosted?.archive.bytes??0,
      running:this.busy,stage:this.stage,startedAt:this.startedAt,
      elapsedMs:this.busy?Date.now()-this.startedAt:this.elapsedMs,error:this.error
    }
  }
  begin(){
    if(this.busy)throw new AdminError(409,'すでに生成中です。')
    if(!this.source)throw new AdminError(400,'保存済みの文庫が必要です。')
    this.busy=true;this.error='';this.stage='準備中';this.startedAt=Date.now()
    void this.generate()
    return this.status()
  }
  private async generate(){
    const temp=this.archivePath+'.'+randomUUID()+'.partial'
    try {
      await new Promise<void>((ok,fail)=>{
        const worker=this.child=fork(new URL('./generate.ts',import.meta.url),[this.source,temp],{
          execArgv:['--max-old-space-size=8192','--import','tsx'],silent:true,
        })
        let lastError=''
        worker.on('message',(m:{stage?:string;error?:string})=>{
          if(m.stage)this.stage=m.stage
          if(m.error)lastError=m.error
        })
        worker.stdout?.on('data',buf=>process.stdout.write(buf))
        worker.stderr?.on('data',buf=>process.stderr.write(buf))
        worker.once('error',fail)
        worker.once('exit',code=>code===0?ok():fail(Error(lastError||'生成を完了できませんでした。空き容量とメモリをご確認ください。')))
      })
      if(this.closed)return
      this.stage='プレビューを準備'
      const ready=await this.open(temp)
      if(this.closed){ready.close();return}
      // Windows may refuse to replace a ZIP while the previous preview
      // still holds it open. Keep serving it until the new ZIP is validated.
      const old=this.hosted
      const releaseOld=process.platform==='win32'&&!!old
      if(releaseOld){
        this.hosted=undefined
        old.close()
      }
      try{renameSync(temp,this.archivePath)}
      catch(e){
        ready.close()
        if(releaseOld&&!this.closed){
          const recovered=await this.open(this.archivePath)
          if(this.closed)recovered.close()
          else this.hosted=recovered
        }
        throw e
      }
      this.hosted=ready
      if(!releaseOld)old?.close()
    } catch(e) {
      this.error=(e as Error).message
      if(this.error.includes('ENOSPC'))this.error='空き容量が不足しています。前のプレビューを保持します。'
    } finally {
      this.busy=false;this.stage='';this.elapsedMs=Date.now()-this.startedAt;this.child=undefined
      try{if(existsSync(temp))unlinkSync(temp)}catch{console.error('一時ファイルを削除できませんでした。',temp)}
    }
  }
  close(){
    this.closed=true
    this.child?.kill('SIGTERM')
    this.hosted?.close()
  }
}
