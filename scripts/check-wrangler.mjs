import {runWrangler} from '../admin/publish/wrangler.ts'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const {stdout}=await runWrangler(resolve('data/local-admin/tools/node_modules/.bin/wrangler'),['--version'],{timeout:30000})
assert.match(stdout,/4\.177\.0/)
console.log('PASS Wrangler launch')
