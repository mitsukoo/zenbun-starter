// Public cost model, independent of any account, plan or billing API.
const rate=160
const monthlyVisits=10000
const visits=10000*30
// Same five journeys per provider. Round billable calls up once per visit.
const searchCalls=37.4
const readerCalls=5
const staticCalls=26
const measuredCalls=searchCalls+readerCalls
const measuredHttp=measuredCalls+staticCalls
const awsCalls=Math.ceil(measuredHttp)
const requests=visits*awsCalls/1e6
const transfer=visits*620_000/2**30 // measured encoded payload rounded to 10 KB
const hit=.9
const storage=.025*.75 // one active copy including the grouped pages, in GiB
const readCost=(count:number)=>count*awsCalls*(1-hit)*.37/1e6
const s3=readCost(visits)
const waf=6+requests*.6
const callsPerVisit=Math.ceil(measuredCalls)
const cfCalls=visits*callsPerVisit/1e6
const smallCalls=monthlyVisits*callsPerVisit
const paidExtra=(cfCalls-10)*.3
const wan=(millions:number)=>Math.round(millions*100).toLocaleString('ja-JP')+'万'
const breakdown=[
  ['AWS WAF',waf,waf],
  ['HTTPSリクエスト',Math.max(0,requests-10)*1.2,requests*1.2],
  ['データ転送',Math.max(0,transfer-1024)*.114,transfer*.114],
  ['CloudFront Functions',Math.max(0,requests-2)*.1,requests*.1],
  ['S3の保存・読み取り',s3+storage,s3+storage]
] as const
const yen=(dollars:number)=>Math.round(dollars*rate).toLocaleString('ja-JP')+'円'
const aws=(col:1|2)=>yen(breakdown.reduce((sum,item)=>sum+item[col],0))
const withFree=aws(1), withoutFree=aws(2), cloudflare=yen(5+paidExtra)
// For the smaller example CloudFront Free covers the CDN, WAF and S3 storage.
const small=yen(readCost(monthlyVisits))
const ref=(url:string,label:string)=>'<a target="_blank" rel="noopener noreferrer" href="'+url+'">'+label+' ↗</a>'

export function subtitle(cf:boolean) {
  const low=cf?'月0円':'月約'+small
  const high='月約'+(cf?cloudflare:withFree)
  return `<button type="button" class="estimate ${cf?'cf-fee':'aws-fee'}" aria-haspopup="dialog"
      aria-label="5,000万字の例での試算。月1万訪問で${low}、1日1万人訪問で${high}${cf?'':'から'}。運用費の内訳と料金比較を開く">
    <span class="fee-visits"><span>試算</span>5,000万字の例で <b>${low}</b>（月1万訪問）</span>
    <span class="fee-amounts">1日1万人訪問で <b>${high}${cf?'':'〜'}</b><i aria-hidden="true">i</i></span>
  </button>`
}

function amazon() {
  return `<table class="monthly" aria-label="AWSの月額の内訳">
    <thead><tr><th scope="col">WAF付き従量課金</th><th scope="col">無料枠あり</th><th scope="col">無料枠なし</th></tr></thead>
    <tbody>${breakdown.map(([label,a,b])=>'<tr><th scope="row">'+label+'</th><td>'+yen(a)+'</td><td>'+yen(b)+'</td></tr>').join('')}</tbody>
    <tfoot><tr><th scope="row">月額の目安</th><td>約${withFree}</td><td>約${withoutFree}</td></tr></tfoot>
  </table>
  <p>1訪問あたり、検索と抜粋の取得が平均${searchCalls}回、読書用の本文が${readerCalls}回、画像や画面の読み込みなどが${staticCalls}回です。合計の平均${measuredHttp}回を切り上げて<b>1訪問${awsCalls}回</b>としました。</p>
  <p>日本向けに月約${wan(requests)}リクエスト、転送量は約${Math.round(transfer)} GiB（1訪問約620 KB）。どちらもWAFのウェブACL 1件とIP別のレート制限ルール1件を含みます。</p>
  <p>「無料枠あり」はCloudFrontの月間無料枠（転送1 TB、リクエスト1,000万件、関数の実行200万回）をすべて使える場合です。「無料枠なし」は他のサイトなどで使い切った場合です。</p>
  <p class="cost-model">S3は東京リージョンに公開中の1版分（約0.75 GiB）を保存する想定です。WAFは2027年1月までの単価を使用し、2月からの新料金では30日で約192円増える見込みです。</p>`
}

function edge() {
  return `<table class="monthly" aria-label="Cloudflareの月額の内訳">
    <thead><tr><th scope="col">R2 ＋ Workers Paid</th><th scope="col">月額</th></tr></thead>
    <tbody>
      <tr><th scope="row">Workers Paid 基本料金（5ドル）</th><td>${yen(5)}</td></tr>
      <tr><th scope="row">リクエスト超過分（約290万回）</th><td>約${yen(paidExtra)}</td></tr>
      <tr><th scope="row">R2の保存・読み取り、CPU超過分</th><td>0円</td></tr>
    </tbody>
    <tfoot><tr><th scope="row">月額の目安</th><td>約${cloudflare}</td></tr></tfoot>
  </table>
  <p>参考サイトで5通りの使い方を試すと、課金対象の通信は1訪問平均${measuredCalls}回でした。検索の準備と3回の検索で${searchCalls}回、5ページの閲覧で${readerCalls}回です。</p>
  <p>試算では端数を切り上げて<b>1訪問${callsPerVisit}回</b>、月約${wan(cfCalls)}回としました。基本料金に含まれる1,000万回を超えた分は、100万回あたり0.30ドルです。長い検索語をよく使うと、通信回数が増えて月1,000円を超えることもあります。</p>
  <p class="cost-model">Pagesの静的ファイル配信は無料です。R2の読み取りは月約129万回で、無料枠の1,000万回以内。保存容量は10 GB以内、WorkersのCPU使用量は月3,000万ミリ秒以内としています。</p>`
}

export function pricing(cf:boolean) {
  return `<div class="price-lead"><h3>月1万訪問なら${cf?'月0円':'月約'+small}</h3><button type="button" class="compare-jump" aria-controls="plan-comparison">料金比較を見る ↓</button></div>
    <p class="price-assumptions">${cf
      ? `Workers FreeとR2で配信する例です。月約${smallCalls/10000}万回の通信を見込み、混雑する日も1日10万回以内で、CPU時間とR2の利用も無料枠内なら月0円です。`
      : `今の蔵書をCloudFrontの定額Freeで配信する例です。月約69万リクエストなら、配信・WAF・S3の保存はプランに含まれます。S3の読み取り約6.9万回分が月約${small}です。`}</p>
    <div class="reading-delivery">
      <h3>1ページ約1,000字をまとめて配信</h3>
      <p>検索結果の抜粋には短い節を使います。読書用には${cf?'配信時':'公開前'}に複数の節をまとめ、1ページ分の本文を1回の通信で届けます。</p>
      <div><span>5ページ分の本文の取得</span><span>平均16.2回 → <b>5回</b></span></div>
    </div>
    <h3>1日1万訪問の月額内訳</h3>
    <p class="price-assumptions">${cf?'Workers Paidを使う例です。':'こちらはWAF付き従量課金の例です。'}アクセスが増えても自動でプランが変わることはありません。</p>
    <p class="price-assumptions">30日で30万訪問。1訪問につき3回検索・5ページ閲覧、キャッシュヒット率90%、1ドル＝160円で試算しました。</p>
    ${cf?edge():amazon()}
    <table id="plan-comparison" class="monthly" tabindex="-1">
      <caption>サービス別の料金比較</caption>
      <thead><tr><th scope="col">サービス</th><th scope="col"><span>1日1万訪問時</span>の月額</th></tr></thead>
      <tbody>
        <tr${cf?' class="featured"':''}><th scope="row">Cloudflare R2 ＋ Workers Paid</th><td>約${cloudflare}</td></tr>
        <tr${cf?'':' class="featured"'}><th scope="row">AWS 従量課金・無料枠あり</th><td>約${withFree}</td></tr>
        <tr${cf?'':' class="featured"'}><th scope="row">AWS 従量課金・無料枠なし</th><td>約${withoutFree}</td></tr>
        <tr><th scope="row">AWS 定額Pro</th><td>約${yen(15+s3)}<small>利用目安超過</small></td></tr>
        <tr><th scope="row">AWS 定額Business</th><td>約${yen(200+s3)}</td></tr>
      </tbody>
    </table>
    <p>どちらも1日1万訪問、1訪問で3回検索し、約1,000字のページを5ページ読む想定です。参考サイトで5通りの使い方を試し、1訪問の平均を切り上げました。</p>
    <p>料金の差は、通信の数え方にもあります。AWSでは画像などを含む全通信（${awsCalls}回）、Cloudflareでは静的ファイルの無料配信を除く処理（${callsPerVisit}回）を数えます。</p>
    <p>AWSはすべてWAF付きです。定額プランにはS3の読み取り費用も加えています。今回の月約${wan(requests)}件は、CloudFront Proの利用目安（月1,000万件）の約2倍です。</p>
    <p>Proの超過料金はなく、自動でBusinessに切り替わることもありません。大幅な超過や継続的な超過で配信性能が調整される場合があります。</p>
    <div class="rate-sources">
      ${ref('https://docs.aws.amazon.com/ja_jp/AmazonCloudFront/latest/DeveloperGuide/flat-rate-pricing-plan.html','AWS定額プランの仕様')}
      ${ref('https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/','CloudFront従量料金')}
      ${ref('https://aws.amazon.com/waf/pricing/','WAF')}
      ${ref('https://aws.amazon.com/jp/s3/pricing/','S3')}
      ${ref('https://developers.cloudflare.com/workers/platform/pricing/','Workers')}
      ${cf?ref('https://developers.cloudflare.com/pages/functions/pricing/','Pages Functions'):''}
      ${ref('https://developers.cloudflare.com/r2/pricing/','R2')}
    </div>
    <p class="scope">2026年12月の料金に基づく通常利用の試算です。税金、ドメイン、DNS、更新費用、攻撃時の追加通信は含みません。合計は端数処理前の金額で計算しています。</p>`
}
