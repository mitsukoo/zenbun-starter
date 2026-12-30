import {test} from 'node:test'
import assert from 'node:assert/strict'
import {wranglerCommand} from './wrangler.ts'

test('Wrangler uses an argv array on Windows and supports non-ASCII paths',()=>{
  const base='C:\\本の作業 & test\\tools\\node_modules\\'
  const args=['pages','deploy','site','--commit-message','Example 1 & 2']
  for(const ext of ['','.cmd']){
    assert.deepEqual(wranglerCommand(base+'.bin\\wrangler'+ext,args,'win32'),
      {exe:process.execPath,args:[base+'wrangler\\bin\\wrangler.js',...args]})
  }
  const unix='/tmp/My books/node_modules/.bin/wrangler'
  assert.deepEqual(wranglerCommand(unix,args,'darwin'),{exe:unix,args})
})
