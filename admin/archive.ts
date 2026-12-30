// Local static hosting with one standard ZIP64 directory instead of 255,000
// filesystem entries. Only the entry count needs ZIP64. All files are prebuilt.
import { openSync, readSync, fstatSync, writeSync, closeSync, fsyncSync } from 'node:fs'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import { strict as assert } from 'node:assert'
import type { BuildInfo } from './build-info.ts'

const MAX = 0xffffffff
const valid = (path:string)=>/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) && !path.split('/').some(x=>x==='.'||x==='..')
export class ZipWriter {
  private fd: number
  private written=0
  private directory:Buffer[]=[]
  private names=new Set<string>()
  private block=Buffer.allocUnsafe(1024*1024)
  private used=0
  constructor(path:string){this.fd=openSync(path,'wx',0o600)}
  private flush(){
    let at=0
    while(at<this.used) {
      const n=writeSync(this.fd,this.block,at,this.used-at)
      if(!n)throw Error('静的ファイルを書き込めません。')
      at+=n
    }
    this.used=0
  }
  private append(data:Uint8Array){
    for(let at=0;at<data.length;){
      const n=Math.min(data.length-at,this.block.length-this.used)
      this.block.set(data.subarray(at,at+n),this.used)
      this.written+=n;this.used+=n;at+=n
      if(this.used===this.block.length)this.flush()
    }
    if(this.written>=MAX)throw Error('プレビューの保存容量が4 GBを超えました。')
  }
  add(key:string,data:Uint8Array){
    assert(valid(key)&&!this.names.has(key),'不正または重複したファイル名 '+key)
    this.names.add(key)
    const name=Buffer.from(key)
    const compress=!/\.(ngz|webp)$/.test(key)
    const buf=compress?deflateRawSync(data,{level:2}):data
    const local=Buffer.alloc(30+name.length)
    local.writeUInt32LE(0x04034b50,0)
    local.writeUInt16LE(20,4)
    local.writeUInt16LE(0x800,6)
    local.writeUInt16LE(compress?8:0,8)
    local.writeUInt16LE(0x21,12)
    local.writeUInt32LE(crc32(data),14)
    local.writeUInt32LE(buf.length,18)
    local.writeUInt32LE(data.length,22)
    local.writeUInt16LE(name.length,26)
    name.copy(local,30)
    const header=Buffer.alloc(46+name.length)
    header.writeUInt32LE(0x02014b50,0)
    header.writeUInt16LE(45,4)
    local.copy(header,6,4,30)
    header.writeUInt32LE(this.written,42)
    name.copy(header,46)
    this.directory.push(header)
    this.append(local);this.append(buf)
  }
  finish(meta:BuildInfo){
    const offset=this.written,count=this.directory.length
    assert.equal(count,meta.files)
    for(const header of this.directory)this.append(header)
    const size=this.written-offset
    const note=Buffer.from(JSON.stringify(meta))
    const end=Buffer.alloc(56+20+22)
    end.writeUInt32LE(0x06064b50,0)
    end.writeBigUInt64LE(44n,4)
    end.writeUInt16LE(45,12);end.writeUInt16LE(45,14)
    for(const [i,n] of [count,count,size,offset].entries())end.writeBigUInt64LE(BigInt(n),24+i*8)
    end.writeUInt32LE(0x07064b50,56)
    end.writeBigUInt64LE(BigInt(this.written),64)
    end.writeUInt32LE(1,72)
    end.writeUInt32LE(0x06054b50,76)
    end.writeUInt16LE(Math.min(count,65535),84);end.writeUInt16LE(Math.min(count,65535),86)
    end.writeUInt32LE(size,88);end.writeUInt32LE(offset,92)
    end.writeUInt16LE(note.length,96)
    this.append(end);this.append(note)
    this.flush();fsyncSync(this.fd)
  }
  close(){closeSync(this.fd)}
}

type Entry={offset:number;packed:number;size:number;crc:number;method:number}
export class StaticArchive {
  private fd:number
  private files=new Map<string,Entry>()
  readonly bytes:number
  readonly info:BuildInfo
  constructor(path:string){
    this.fd=openSync(path,'r')
    try{
      this.bytes=fstatSync(this.fd).size
      const tail=this.range(Math.max(this.bytes-65557,0),Math.min(this.bytes,65557))
      const p=tail.lastIndexOf(Buffer.from('504b0506','hex'))
      assert(p>=76 && tail.readUInt32LE(p-76)===0x06064b50)
      assert.equal(tail.length,p+22+tail.readUInt16LE(p+20))
      this.info=JSON.parse(tail.subarray(p+22).toString())
      const count=Number(tail.readBigUInt64LE(p-44))
      const dir=this.range(tail.readUInt32LE(p+16),tail.readUInt32LE(p+12))
      let at=0
      while(at<dir.length){
        assert.equal(dir.readUInt32LE(at),0x02014b50)
        const length=dir.readUInt16LE(at+28),key=dir.toString('utf8',at+46,at+46+length)
        assert(valid(key))
        this.files.set(key,{
          offset:dir.readUInt32LE(at+42)+30+length,
          packed:dir.readUInt32LE(at+20),size:dir.readUInt32LE(at+24),
          crc:dir.readUInt32LE(at+16),method:dir.readUInt16LE(at+10)
        })
        at+=46+length
      }
      assert.equal(at,dir.length)
      assert.equal(count,this.files.size)
      assert.equal(count,this.info.files)
      for(const key of ['index.html','ngram/engine.js','catalog.json','books.json','texts/000/000001.html']){
        assert(this.read(key)?.length,'必須ファイルを確認できません。'+key)
      }
    }catch(e){this.close();throw e}
  }
  private range(offset:number,length:number){
    assert(offset>=0&&length>=0&&length<=128*1024*1024&&length+offset<=this.bytes)
    const data=Buffer.allocUnsafe(length)
    for(let at=0;at<length;){
      const n=readSync(this.fd,data,at,length-at,offset+at)
      if(!n)throw Error('静的ファイルの読み出しに失敗しました。')
      at+=n
    }
    return data
  }
  read(path:string):Buffer|undefined{
    const file=this.files.get(path)
    if(!file)return
    const raw=this.range(file.offset,file.packed)
    const bytes=file.method===8?inflateRawSync(raw,{maxOutputLength:128*1024*1024}):raw
    assert.equal(bytes.length,file.size)
    assert.equal(crc32(bytes),file.crc)
    return bytes
  }
  close(){closeSync(this.fd);this.files.clear()}
}
