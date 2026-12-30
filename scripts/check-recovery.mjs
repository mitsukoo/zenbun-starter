// One fresh document per failure. Never forward a request to a real site.
import assert from 'node:assert/strict'

const term='河童'
const index=/^\/ngram\/p2-[a-f\d]{16}\/bi\/[a-f\d]{4}\.ngz$/
const snippet=/^\/texts\/\d{3}\/\d{6}\.html$/
const cases=[
  {name:'disconnect once',target:index,once:true},
  {name:'temporary 503',target:index,status:503,once:true},
  {name:'truncated index',target:index,once:true,invalid:true},
  {name:'stale article',target:snippet,once:true,invalid:true},
  {name:'persistent disconnect',target:index},
  {name:'access denied',target:index,status:403},
  {name:'rate limit',target:index,status:429},
  {name:'missing excerpt',target:snippet,status:503}
]

export async function checkRecovery(browser,origin,deliver){
  for(const test of cases){
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'})
    page.setDefaultTimeout(12000)
    const alert=page.locator('.search-notice[role=alert]')
    const button=alert.getByRole('button',{name:/再試行/})
    const count=page.locator('.results strong')
    const errors=[]
    let attempts=0,documents=0,lookups=0,restored=false,limitedAt=0
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',async route=>{
      const request=route.request(),url=new URL(request.url()),path=url.pathname
      if(url.origin!==origin||path==='/ngram/engine.js'||path.endsWith('/filters/author.ngz')){
        errors.push('Unexpected dependency: '+path)
        return route.abort()
      }
      if(request.resourceType()==='document')documents++
      if(index.test(path))lookups++
      if(!test.target.test(path))return deliver(route)
      attempts++
      if(restored||(test.once&&attempts>1))return deliver(route)
      if(test.invalid){
        if(test.target===snippet)return route.fulfill({
          contentType:'text/html; charset=utf-8',
          body:'<div id="text"><p>古い本文</p></div></div></article>'
        })
        return route.fulfill({contentType:'application/octet-stream',body:Buffer.from([31,139,8,0])})
      }
      if(!test.status)return route.abort('failed')
      const headers={'Cache-Control':'no-store'}
      if(test.status===429){
        headers['Retry-After']='2'
        limitedAt=performance.now()
      }
      return route.fulfill({status:test.status,headers,body:''})
    })
    try{
      await page.goto(origin+'/?q='+encodeURIComponent(term))
      assert.equal(await page.locator('meta[name="search-authors"]').count(),1)
      assert.match(await page.locator('meta[name="search-snapshot"]').getAttribute('content'),/^p2-[\da-f]{16}\/1$/)
      if(!test.once){
        await alert.waitFor()
        assert.equal(await page.locator('.results .empty').count(),0)
        assert.equal(await page.locator('.query input').inputValue(),term)
        const message=await alert.innerText()
        if(test.target===snippet){
          // The only result is still a usable link even without its excerpt.
          assert.equal(await count.textContent(),'1')
          assert.equal(await page.locator('a.result .unavailable').count(),1)
          assert.match(await page.locator('a.result').getAttribute('href'),/^\/texts\/\d{3}\/\d{6}\.html#/)
          assert.match(message,/抜粋/)
        }else assert.equal(await count.count(),0)
        if(test.status)assert(message.includes('HTTP '+test.status))
        else assert.match(message,/通信/)
        if(test.status===429||test.status===403){
          assert.match(message,/制限/)
          assert.equal(attempts,1)
          if(test.status===429){
            assert(await button.isDisabled())
            assert(await page.locator('button.go').isDisabled())
            await alert.locator('button:enabled').waitFor()
            assert(performance.now()-limitedAt>=1800,'Retry-After expired early')
            assert.equal(attempts,1)
          }
        }else assert.equal(attempts,3,'Expected at most two automatic retries')
        restored=true
        await button.click()
      }
      await page.locator('.results[aria-busy=false] a.result mark').first().waitFor()
      assert.equal(await count.textContent(),'1')
      assert.equal(await alert.count(),0)
      assert.equal(await page.locator('a.result mark').first().textContent(),term)
      assert.equal(documents,1,'Search recovery reloaded the document')
      assert.equal(attempts,test.once?2:test.status===403||test.status===429?2:4)
      if(test.target===snippet)assert.equal(lookups,1,'Excerpt recovery repeated the index request')
      assert.deepEqual(errors,[])
      console.log('PASS',browser.browserType().name(),origin,test.name)
    }finally{await page.close()}
  }
}
