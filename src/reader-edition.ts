import {renderEdition,manualHref,manualLabel} from './edition.ts'
// Preserve the article HTML and the original static text even without JavaScript.
declare const __CF_EDITION__:boolean
const brand=document.querySelector('header > a.brand')
if(brand){
  const masthead=document.createElement('div')
  brand.replaceWith(masthead)
  renderEdition(masthead,__CF_EDITION__)
  const p=document.createElement('p')
  p.className='manual-link'
  const link=document.createElement('a')
  link.href=manualHref
  link.target='_blank'
  link.rel='noopener noreferrer'
  link.textContent=manualLabel+'　構築・運用マニュアル ↗'
  p.append(link)
  document.querySelector('main > aside')?.append(p)
}
