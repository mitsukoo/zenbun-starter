import test from 'node:test'
import assert from 'node:assert/strict'
import {latestProgram} from './program.ts'
import {shellDigest} from './verify.ts'

test('latest version check reads a fixed public manifest without credentials, rejects invalid tags',async t=>{
  let tag='v1.1.0'
  t.mock.method(globalThis,'fetch',async(url:string,options:RequestInit)=>{
    assert.equal(url,'https://mitsukoo.github.io/zenbun-manual/versions.json')
    assert.equal(options.credentials,'omit')
    assert.equal(options.redirect,'error')
    assert.equal(options.body,undefined)
    return Response.json({starter:{repository:'https://github.com/mitsukoo/zenbun-starter',tag}})
  })
  assert.deepEqual(await latestProgram(),{version:'1.1.0'})
  tag='v1.1.0/other'
  await assert.rejects(latestProgram(),{status:502})
})

test('program verification detects partial rollouts and recognizes restored assets',async()=>{
  const home='<script src="/assets/index-x.js"></script><link href="/assets/index-y.css">'
  const read=(change='')=>shellDigest(async path=>Buffer.from(path==='/'?home:path+(change===path?'new':'')))
  const before=await read()
  for(const path of ['/assets/index-x.js','/reader.css','/reader.js','/mark.svg','/valley.webp','/ngram/engine.js']){
    assert.notEqual(await read(path),before)
  }
  assert.equal(await read(),before)
  await assert.rejects(shellDigest(async()=>Buffer.from('invalid')))
})
