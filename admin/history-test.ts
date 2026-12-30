import test from 'node:test'
import assert from 'node:assert/strict'
import { Library } from './store.ts'
import { historyRoute } from './history-routes.ts'
import type { Detail, Revision } from './types.ts'

const draft={title:'初版',author:'編集部',sourceUrl:'https://example.org/',body:'📗旧版の文章。\n旅の始まり。'}
test('immutable revisions, exact cuts, restore after deletion, reusable compressed text',()=>{
  const db=new Library(':memory:')
  try{
    const {id}=db.save(draft)
    // Simulate legacy cuts that differ from the local editor's rules.
    db.db.prepare("UPDATE works SET original=1,parts=2,lengths=?,updatedAt='' WHERE id=?")
      .run(JSON.stringify([3,Array.from(draft.body).length-3]),id)
    const route='/api/history/'+id
    const first=db.get(id)
    assert.equal(db.history(id)[0].action,'import')
    assert.equal(db.db.prepare('SELECT count(*) n FROM history_text').get()?.n,0)
    const second=db.save({...draft,body:'本文を変更。',title:'新版',author:'著者名',sourceUrl:''},id,1)
    db.trash(id,2,true)
    assert.equal(db.history(id)[0].deleted,true)
    const fourth=historyRoute(db,'POST',route+'/1',{version:3}) as Detail
    assert.equal(fourth.version,4)
    assert(!fourth.deleted)
    assert.deepEqual(fourth,{...first,version:4,updatedAt:fourth.updatedAt})
    assert.deepEqual(historyRoute(db,'GET',route+'/1'),first)
    assert.deepEqual(historyRoute(db,'GET',route+'/2'),second)
    const revisions=historyRoute(db,'GET',route) as Revision[]
    assert.deepEqual(revisions.map(item=>[item.version,item.action,item.restoredFrom]),[
      [4,'restore',1],[3,'trash',null],[2,'edit',null],[1,'import',null]
    ])
    assert(!revisions.some(item=>'body' in item))
    assert.equal(db.db.prepare('SELECT count(*) n FROM history_text').get()?.n,2)
    assert.equal(db.restore(id,4,3).deleted,false)
    assert.equal(db.get(id).body,second.body)
    db.trash(id,5,true)
    db.trash(id,6,false)
    assert.equal(db.history(id)[0].action,'undelete')
    assert.deepEqual(db.revision(id,1),first)
    assert.deepEqual(db.revision(id,4),fourth)
  }finally{db.close()}
})

test('stale saves, malformed or wrong targets and failed transactions never alter history',()=>{
  const db=new Library(':memory:')
  try{
    const initial=db.save(draft)
    const {id}=initial
    const route='/api/history/'+id
    const updated=db.save({...draft,title:'追記',body:'別の本文'},id,1)
    assert.throws(()=>db.save(draft,id,1),{status:409})
    assert.throws(()=>db.trash(id,1,true),{status:409})
    assert.throws(()=>db.trash(id,2,false),{status:409})
    assert.throws(()=>db.restore(id,3,1),{status:409})
    assert.throws(()=>db.restore(id,2,2),{status:400})
    assert.throws(()=>historyRoute(db,'POST',route+'/1',{version:'2'}),{status:400})
    assert.throws(()=>historyRoute(db,'GET',route+'/999'),{status:404})
    assert.throws(()=>historyRoute(db,'GET',route+'x'),{status:404})
    assert.equal(historyRoute(db,'GET',route+'/1x'),undefined)
    db.db.exec("CREATE TRIGGER prevent BEFORE UPDATE ON works BEGIN SELECT RAISE(ABORT,'stop'); END;")
    assert.throws(()=>db.restore(id,2,1),/stop/)
    assert.deepEqual(db.get(id),updated)
    assert.equal(db.db.prepare('SELECT count(*) n FROM history_text').get()?.n,1)
    assert.equal(db.db.prepare('SELECT count(*) n FROM history').get()?.n,1)
    assert.equal(db.history(id).length,2)
    assert.equal(db.history(id)[1].action,'add')
    assert.deepEqual(db.revision(id,1),initial)
  }finally{db.close()}
})
