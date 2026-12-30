// Fresh checkout and sample data only. Never build or edit an existing library.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright'
import {start} from '../admin/server.ts'
assert(!existsSync('data/local-admin/publish.json') && !existsSync('data/local-admin/preview.zip'))
const app=await start(0)
try{
  const b=await chromium.launch()
  try{
    const p=await b.newPage()
    await p.goto(app.url+'/#build')
    await p.getByRole('button',{name:'静的版を生成'}).click({timeout:15000})
    const [s]=await Promise.all([p.waitForEvent('popup',{timeout:180000}),
      p.getByRole('link',{name:'静的版を開く',exact:true}).click({timeout:180000})])
    await s.locator('form button[type=submit]:enabled').waitFor()
    await s.locator('.query input').fill('河童')
    await s.locator('.query input').press('Enter')
    const results=s.locator('.results[aria-busy=false] a.result')
    await results.first().waitFor()
    assert.equal(await results.count(),1)
    assert.match(await results.innerText(),/雨上がりの図書室/)
    await results.click()
    await s.locator('#text mark').first().waitFor()
    assert((await s.locator('#text mark').allTextContents()).includes('河童'))
    console.log('PASS local editor, build, preview, search, article')
  }finally{await b.close()}
}finally{await app.close()}
