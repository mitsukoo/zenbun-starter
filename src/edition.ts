import {pricing,subtitle} from './price.ts'
// Shared between the Vue header and the static reader. No metering or third-party JS.
export const titleBase = '私の文庫'
if (!titleBase.trim() || /[<>&$\x00-\x1f]/u.test(titleBase)) throw Error('文庫名はプレーンテキストで指定してください。')
export const manualHref = 'https://mitsukoo.github.io/zenbun-manual/'
export const manualLabel = 'この文庫の作り方'
export const titleFor = (cf:boolean) => titleBase + (cf ? '（クラウドフレア版）' : '（AWS版）')

const icon=(shapes:string)=>`<svg aria-hidden="true" width="32" height="32" viewBox="0 0 32 32" fill="none"
  stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${shapes}</svg>`

// Show the request path for article and index reads, not the public UI assets.
function deliveryPath(cf:boolean, explain=true) {
  return `<div><ol class="delivery-path" role="list" aria-label="本文と索引の取得経路">
    <li>${icon('<rect x="2.5" y="4" width="26" height="22" rx="3"/><path d="M3 10h25M6 7h1m3 0h1"/><circle cx="14" cy="17" r="4"/><path d="m17 20 4 4"/>')}
      <b>ブラウザ</b><span>端末で検索</span></li>
    <li>${icon('<path d="M11 22H8a6 6 0 0 1-1-12 9 9 0 0 1 17.4 1A5.6 5.6 0 0 1 26 22h-3"/><path fill="var(--path-bg)" d="M17 12l7 3v5q0 5-7 9-7-4-7-9v-5z"/><path d="m14 20 2 2 4-4"/>')}
      ${cf?'<b>Pages</b><span>Functions</span>':'<b>CloudFront</b><span>AWS WAF</span>'}</li>
    <li>${icon('<path d="M12 25H5q-2 0-2-2V7q0-2 2-2h7l3 4h11q2 0 2 2v3M3 12h25"/><rect x="15" y="18" width="14" height="11" rx="2"/><path d="M18 18v-2a4 4 0 0 1 8 0v2m-4 5v2"/>')}
      <b>非公開の${cf?'R2':'S3'}</b><span>本文・索引</span></li>
  </ol>
  ${explain?'<p class="delivery-intent">端末で検索するので、検索用のDBサーバーは不要です。本文と索引は必要な分だけ取得し、配信拠点のキャッシュで読み取り費用を抑えます。</p>':''}</div>`
}

function publishing(cf:boolean) {
  return `<div><ol class="delivery-path" role="list" aria-label="原稿の編集から公開まで">
    <li>${icon('<path d="M5 23V7q0-2 2-2h12M27 14v9M2 23h28l-2 4H4z"/><path d="m14 15 11-11a2.1 2.1 0 0 1 3 3L17 18l-4 1zM22 7l3 3"/>')}
      <b>運営者のPC</b><span>原稿を編集</span></li>
    <li>${icon('<path d="M13 28H5V4h15l6 6v4M20 4v6h6M9 11h6M9 16h6M9 21h3"/><circle cx="22" cy="22" r="7"/><path d="m19 22 2 2 4-4"/>')}
      <b>本文と索引</b><span>作成・確認</span></li>
    <li>${icon('<path d="M10 24H8a6.5 6.5 0 0 1-1-13 9 9 0 0 1 17.5 1A6 6 0 0 1 24 24h-2M16 28V14m-5 5 5-5 5 5"/>')}
      ${cf?'<b>Cloudflare</b><span>R2・Pages</span>':'<b>AWS</b><span>S3に保存</span>'}</li>
  </ol>
  <p class="delivery-intent">公開サイトに管理画面はありません。運営者は手元のPCで変更内容と公開先を確認して公開します。公開後はPCの電源を切っても検索・閲覧できます。</p></div>
  <div class="publish-fit">
    <h3>どんなサイトに向いている？</h3>
    <p>電子図書館や辞書など、閲覧者が多く、更新担当者が少ないサイトに向いています。リアルタイムの更新が不要なら、変更をまとめて公開できます。</p>
  </div>
  <ol class="publish-steps" role="list" aria-label="更新の手順">
    <li><h3>原稿を追加・修正する</h3>
      <p>作品名や著者、出典も確認します。編集中も読者には公開済みの版が表示されます。</p></li>
    <li><h3>手元で検索と表示を試す</h3>
      <p>本文のHTMLと検索索引を作り直します。変更した語句を検索し、該当箇所が開くか確かめます。</p></li>
    <li><h3>確認した版を公開する</h3>
      <p>新しい版に合わせて検証条件や配信設定を更新します。${cf
        ? '非公開のR2に本文と索引を保存します。どの節を1ページにまとめるかをあらかじめ決め、検索画面と一緒にPagesへ反映します。'
        : '検索用の短い節と、読書用に1ページずつまとめたHTMLを非公開のS3に保存し、CloudFrontを通じて届けます。'}</p></li>
  </ol>
  <div class="publish-plan"><h3>PC専用の管理画面<span>運営者のみ</span></h3>
    <p>作品の追加・編集・削除は手元のPCで行います。保存した履歴から過去の版を復元し、公開前に検索と本文をプレビューできます。原稿を保存しただけでは公開されません。</p>
  </div>`
}

// Show only two postings. Other n-grams and join records can reveal local order.
function protectedIndex() {
  return `<div class="index-guide">
    <h3><span>保護重視版</span>原文の一括取得を防ぐ</h3>
    <p>検索索引を丸ごと取得しても、そこから原文全体を復元しにくくしています。索引には語句が出てくる節を記録し、節の中での文字位置や本文の抜粋は保存しません。</p>
    <figure class="index-example" aria-label="同じ索引の2項目に当てはまる、文の順序が違う2つの例">
      <div class="index-hints">
        <b>索引の一部（例）</b>
        <span><em>花が</em> → 第7節</span>
        <span><em class="bird">鳥が</em> → 第7節</span>
      </div>
      <svg aria-hidden="true" viewBox="0 0 36 52" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">
        <path d="M2 26h6q6 0 6-6v-3q0-6 6-6h13m-5-5 5 5-5 5M8 26q6 0 6 6v3q0 6 6 6h13m-5-5 5 5-5 5"/>
      </svg>
      <div class="index-orders">
        <b>どちらも当てはまる</b>
        <span><em>花が</em>咲く。<em class="bird">鳥が</em>鳴く。</span>
        <span><em class="bird">鳥が</em>鳴く。<em>花が</em>咲く。</span>
      </div>
      <figcaption>この情報だけでは文の順序はわかりません。</figcaption>
    </figure>
    <p>文字のつながりから、原文の一部は推測できます。検索結果に表示する抜粋は、必要な節の本文からその都度作ります。</p>
  </div>`
}

function safeguards(cf:boolean) {
  return `${protectedIndex()}
    <div><h3>普段の対策</h3>
    ${deliveryPath(cf,false)}
    <p>${cf
      ? '本文と索引はPages Functionsを通して届けます。Workerが配信拠点ごとに同じIPアドレスからの集中アクセスを制限します。R2には直接アクセスできません。読書時に4節をまとめて届けるときも、制限の判定では4節分として数えます。'
      : 'S3への直接アクセスを防ぎ、CloudFrontで公開用ファイルだけを配信します。同じIPアドレスからの集中アクセスは、AWS WAFが一時的に制限します。複数の節をまとめた読書ページも、1回のリクエストとして数えます。'}</p></div>
    <div><h3>攻撃を受けたら</h3>
    <p>大量取得が続くときは、運営者が${cf?'Workerの処理':'AWS WAFのルール'}を変更し、不審な送信元を一時的に遮断できます。通常の閲覧への影響を確認し、収束後に設定を戻します。</p></div>
    <p class="retry-note"><b>「429」が表示されたら</b>1分ほど待ってから、もう一度お試しください。</p>
    <p class="scope">複数の接続元に分散した攻撃や、公開した文章の収集を完全に防ぐことはできません。</p>`
}

function bindCostTabs(box:HTMLDialogElement) {
  const tabs=Array.from(box.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const panels=Array.from(box.querySelectorAll<HTMLElement>('[role="tabpanel"]'))
  function select(active:number) {
    if(panels[active].hidden)box.scrollTop=0
    tabs.forEach((tab,i)=>{
      tab.setAttribute('aria-selected',String(i===active))
      tab.tabIndex=i===active ? 0 : -1
      panels[i].hidden=i!==active
    })
    tabs[active].focus({preventScroll:true})
  }
  tabs.forEach((tab,i)=>{
    tab.onclick=()=>select(i)
    tab.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return
      e.preventDefault()
      if(e.key==='Home')select(0)
      else if(e.key==='End')select(tabs.length-1)
      else select((i+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length)
    }
  })
}

export function renderEdition(masthead:HTMLElement, readerCF?:boolean) {
  const cf = readerCF ?? (document.documentElement.dataset.edition === 'cloudflare' ||
    location.hostname.endsWith('.pages.dev'))
  const brand = titleFor(cf)
  document.title = document.title.includes(' ｜ 日本文学の全文検索')
    ? brand+' ｜ 日本文学の全文検索'
    : document.title.replace(/ ｜ [^｜]+$/, ' ｜ '+brand)
  masthead.className='edition'
  // All markup and prices are fixed at build time. No URL parameters enter the HTML.
  masthead.innerHTML=`<a class="brand" href="/"><img src="/mark.svg" width="44" height="44" alt=""><span>${titleBase}<small>${brand.slice(titleBase.length)}</small></span></a>
    ${subtitle(cf)}`
  const trigger=masthead.querySelector('button')!
  trigger.addEventListener('click',()=>{
    const box=document.createElement('dialog')
    box.className='cost-note'
    box.setAttribute('aria-labelledby','cost-title')
    const path=deliveryPath(cf)
    box.innerHTML=`<div class="cost-heading">
      <h2 id="cost-title" tabindex="-1" autofocus>文庫の仕組みと運用費</h2>
      <button class="cost-close" type="button" aria-label="閉じる">×</button>
      <div class="cost-tabs" role="tablist" aria-label="運用について">
        <button type="button" id="price-tab" role="tab" aria-selected="true" aria-controls="price-panel">運用費の試算</button>
        <button type="button" id="safety-tab" role="tab" aria-selected="false" aria-controls="safety-panel" tabindex="-1">攻撃への備え</button>
        <button type="button" id="publish-tab" role="tab" aria-selected="false" aria-controls="publish-panel" tabindex="-1">更新・公開</button>
      </div>
    </div>
    <div class="cost-panels">
      <div id="price-panel" role="tabpanel" aria-labelledby="price-tab" tabindex="0">
      ${pricing(cf)}
      <p class="manual-link"><a href="${manualHref}" target="_blank" rel="noopener noreferrer">${manualLabel}　<span>構築・運用マニュアル ↗</span></a></p>
      <h3 class="route-heading">本文と索引の配信経路</h3>
      ${path}
      </div>
      <div id="safety-panel" role="tabpanel" aria-labelledby="safety-tab" tabindex="0" hidden>${safeguards(cf)}</div>
      <div id="publish-panel" role="tabpanel" aria-labelledby="publish-tab" tabindex="0" hidden>${publishing(cf)}</div>
    </div>`
    document.body.append(box)
    bindCostTabs(box)
    box.querySelector<HTMLButtonElement>('.compare-jump')!.onclick=()=>{
      const table=box.querySelector<HTMLElement>('#plan-comparison')!
      table.focus({preventScroll:true})
      box.scrollTop+=table.getBoundingClientRect().top-box.querySelector('.cost-heading')!.getBoundingClientRect().bottom-8
    }
    box.querySelector<HTMLButtonElement>('.cost-close')!.onclick=()=>box.close()
    box.onclick=e=>{if(e.target===box)box.close()}
    box.onclose=()=>{box.remove();trigger.focus({preventScroll:true})}
    box.showModal()
  })
}
