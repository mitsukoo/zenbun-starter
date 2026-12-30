import test from 'node:test'
import assert from 'node:assert/strict'
import {pageSpans, partCount, splitOffsets} from '../src/reading-plan.ts'
import {pageStarts,readingMap} from './reading-map.ts'
import {deflateRawSync} from 'node:zlib'

test('配信用のページ開始フラグは作品の境界をまたがず、古いリーダーには追加配信しない',()=>{
  const map=readingMap([[240,245,250,245],[5000,240,250,255,235]])
  const reader='data-neighbor ~pages1:'+map+'~'
  assert.equal(pageStarts('~pages1:'+map+'~',9,[[1,'A'],[5,'B']]),'')
  assert.deepEqual([...Buffer.from(pageStarts(reader,9,[[1,'A'],[5,'B']]),'base64')],[49,0])
  assert.throws(()=>pageStarts(reader,9,[[1,'A'],[4,'B']]))
  assert.throws(()=>pageStarts(reader,10,[[1,'A']]))
  for(const bad of [[0],[3,0],[1,0,0,0,0,0,0,0,0]]){
    const slot=deflateRawSync(Buffer.from(bad)).toString('base64')
    assert.throws(()=>pageStarts('data-neighbor ~pages1:'+slot+'~',bad.length,[[1,'A']]))
  }
})

test('『遠野物語』の冒頭を984字と923字の2ページにまとめる', () => {
  const sections = Object.freeze([243,257,238,246,233,211,253,226])
  assert.deepEqual(pageSpans(sections), [{start:0,end:4},{start:4,end:8}])
})

test('短い末尾を均し、長い節は独立させる', () => {
  assert.deepEqual(pageSpans([]), [])
  assert.deepEqual(pageSpans([38]), [{start:0,end:1}])
  assert.deepEqual(pageSpans([330,330,330,330,1401,250,250,250,250,250,250]), [
    {start:0,end:4}, {start:4,end:5}, {start:5,end:8}, {start:8,end:11}
  ])
  assert.deepEqual(pageSpans([350,350,350,350,350]), [{start:0,end:2},{start:2,end:5}])
  assert.throws(() => pageSpans([0]))
})

test('作品ごとに先頭から末尾まで、重複・欠落なしで最大8節ずつ表示', () => {
  const lengths = [...Array(29).fill(12),1400,1401,5430,...Array(77).fill(245)]
  let previousEnd = 0
  for (const {start,end} of pageSpans(lengths)) {
    assert.equal(start, previousEnd)
    assert(end > start && end - start <= 8 && end <= lengths.length)
    const n = lengths.slice(start, end).reduce((a,b) => a+b, 0)
    assert(end === start+1 || n <= 1400)
    previousEnd = end
  }
  assert.equal(previousEnd, lengths.length)
})

function parts(body: string) {
  const starts = splitOffsets(body)
  assert.equal(starts.length, partCount([...body].length))
  const pieces = starts.map((start, i) => body.slice(start, starts[i+1]))
  assert(pieces.every(part => part && !/[\uD800-\uDFFF]/u.test(part)))
  assert.equal(pieces.join(''), body)
  return pieces
}

test('長い節は段落・句点・閉じ括弧を優先し、改行と空白も残す', () => {
  const first = '𠮷'.repeat(994)+'。」\n'
  const second = '　'+'い'.repeat(993)+'。」'
  const last = 'ろ'.repeat(1007)
  assert.deepEqual(parts(first+second+last), [first, second, last])
  const comma = 'は'.repeat(986)+'、'
  assert.equal(parts(comma+'に'.repeat(1000))[0], comma)
})

test('句読点のない長い節でもUTF-16の切断位置とページ数が一致する', () => {
  for (const n of [0,1,1400,1401,1500,2000,2499,2500,5000,5311,10007]) {
    const pieces = parts('𠮷'.repeat(n))
    if (n > 1400) {
      const expected = Math.max(2,Math.round(n/1000))
      assert.equal(pieces.length, expected)
      for (const p of pieces) assert(Math.abs([...p].length - n / expected) <= 1)
    } else assert.equal(pieces.length, n ? 1 : 0)
  }
})
