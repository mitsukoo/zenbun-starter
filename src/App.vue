<script setup lang="ts">
import { ref, shallowRef, reactive, computed, onMounted, onUnmounted, nextTick } from 'vue'
import Icon from './Icon.vue'
import {renderEdition,manualHref,manualLabel} from './edition'
import {decodePages,groupNumbers,readingLink} from './reading-links'
import { keys as devKeys,getEngine,pageSize,startNetwork,excerpt,type EngineName,type Catalog,type Hits,type Filters,type Detail,type Metrics,type Book } from './search'
const publication = import.meta.env.MODE === 'publication'
const bundles=document.querySelector<HTMLMetaElement>('meta[name="reading-groups"]')?.content
const groups=publication&&bundles?groupNumbers(decodePages(bundles)):undefined
const keys = publication ? ['author'] as const : devKeys
const devBrand = publication ? '' : '言の葉文庫'
const masthead=ref<HTMLElement>()
// Keep all ten links, marks and excerpts in the DOM. Japanese line layout
// only runs for excerpts near the viewport. Focus and print always reveal them.
const nearView=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(entries=>{
  for(const item of entries)item.target.classList.toggle('offscreen',!item.isIntersecting)
},{rootMargin:'120px 0px'})
const vProximity={
  mounted(el:HTMLElement){
    if(!nearView)return
    el.classList.add('offscreen')
    nearView.observe(el)
  },
  unmounted(el:HTMLElement){nearView?.unobserve(el)}
}
const compact=matchMedia('(max-width:720px)')
const narrow=ref(compact.matches)
compact.addEventListener('change',()=>narrow.value=compact.matches)
const fmt=(n:number)=>n.toLocaleString('ja-JP')
const names=publication?{author:'著者'}:{author:'著者',prefecture:'都道府県',category:'カテゴリー'}
const icons=(publication ? {author:'user'} as const : {author:'user',prefecture:'pin',category:'grid'} as const)
const pictures=['tono','kappa','kokoro','koya']
const catalog=shallowRef<Catalog>()
const engines={
  ngram:{label:'部分一致',name:'1-gram・2-gram',hint:'一文字や単語の途中でも探せます。'},
  pagefind:{label:'単語検索',name:'Pagefind',hint:'単語のまとまりで探します。'}
} as const
function engineFromUrl():EngineName{
  return 'ngram'
}
const engine=ref<EngineName>(engineFromUrl())
const form=ref<HTMLFormElement>(),input=ref<HTMLInputElement>(),resultTop=ref<HTMLElement>()
const q=ref(''),active=ref(''),busy=ref(false),panel=ref(false),page=ref(1),count=ref(0),hasSearch=ref(false)
import {noticeFor,readSearch,restriction,SearchFailure} from './search-request'
const error=ref<(ReturnType<typeof noticeFor>&{missing:number})>()
const waitSeconds=ref(0)
let timer:number|undefined
let retryPage=1,retryInput=''
function clearNotice(){
  window.clearInterval(timer)
  waitSeconds.value=0
  error.value=undefined
}
onUnmounted(clearNotice)
function warn(reason:unknown,target=1,missing=0,inputValue=q.value){
  clearNotice()
  const notice=noticeFor(restriction()??reason)
  error.value={...notice,missing}
  retryPage=target
  retryInput=inputValue
  if(notice.until>Date.now()){
    const tick=()=>{
      waitSeconds.value=Math.max(0,Math.ceil((notice.until-Date.now())/1000))
      if(!waitSeconds.value)window.clearInterval(timer)
    }
    timer=window.setInterval(tick,250)
    tick()
  }
}
function retry(){
  if(busy.value||waitSeconds.value||!error.value)return
  if(!catalog.value){void loadCatalog();return}
  const same=q.value===retryInput
  void search(same?retryPage:1,false,same&&!!error.value.missing,true)
}
const filters=reactive<Partial<Filters>>(publication ? {author:''} : {author:'',prefecture:'',category:''})
const metrics=ref<Metrics>(),rows=shallowRef<(Detail&{pieces:ReturnType<typeof excerpt>;missing?:boolean})[]>([])
let hits:Hits=[], serial=0, composing=false, lastIME=-Infinity
const dialog=ref<HTMLDialogElement>(),mode=ref<'books'|'help'>('help'),books=ref<Book[]>([]),bookAuthor=ref(''),bookQuery=ref(''),bookError=ref(false)
const library=computed(()=>books.value.filter(b=>(!bookAuthor.value||b.author===bookAuthor.value)&&b.title.includes(bookQuery.value.trim())))
const filtered=computed(()=>keys.some(k=>filters[k]))
const pages=computed(()=>Math.ceil(count.value/pageSize))
const visiblePages=computed(()=>{
  const n=pages.value,mid=page.value
  if(n<6)return Array.from({length:n},(_,i)=>i+1)
  return [1,mid-1,mid,mid+1,n].filter((p,i,arr)=>p>0&&p<=n&&arr.indexOf(p)===i)
})
const currentParams=ref('')
const bytesLabel=computed(()=>{
  const m=metrics.value
  if(!m||m.unknown)return '—'
  const s=m.bytes<1000?m.bytes+' B':m.bytes<1e6?(m.bytes/1000).toFixed(1)+' KB':(m.bytes/1e6).toFixed(2)+' MB'
  return (m.estimated?'約 ':'')+s
})
async function openDialog(type:'books'|'help'){
  mode.value=type
  await nextTick()
  if(dialog.value?.open)dialog.value.scrollTop=0
  else dialog.value?.showModal()
  if(type==='books'&&!books.value.length){
    bookError.value=false
    try{books.value=await (await fetch('/books.json')).json()}catch{bookError.value=true}
  }
}
// In the reader edition a link carries only a search term, author and page.
// Replace legacy URLs in place so the back button never restores demo filters.
function setAddress(params:URLSearchParams,restore:boolean){
  const query=params.toString()
  const url=query?'/?'+query:'/'
  if(location.pathname+location.search===url)return
  if(!restore)history.pushState({},'',url)
  else if(publication)history.replaceState({},'',url)
}
function restore(){
  const p=new URLSearchParams(location.search)
  engine.value=engineFromUrl()
  q.value=(p.get('q')||'').slice(0,120)
  for(const k of keys){const v=p.get(k)||'';filters[k]=catalog.value?.[k].includes(v)?v:''}
  void search(Math.max(1,Math.floor(Number(p.get('page'))||1)),true)
}
function reset(){
  q.value=''
  for(const k of keys)filters[k]=''
  void search()
  input.value?.focus()
}
function example(word:string){
  q.value=word
  void search()
}
function ime(on:boolean){composing=on;if(!on)lastIME=performance.now()}
function enter(e:KeyboardEvent){if(e.isComposing||e.keyCode===229)lastIME=performance.now()}
function submit(){
  if(!composing && performance.now()-lastIME>80)void search()
}
async function search(target=1,restore=false,paging=false,retrying=false){
  if(!catalog.value||composing)return
  if(waitSeconds.value&&(q.value.trim()||filtered.value))return
  const inputValue=q.value
  const seq=++serial
  const method=engine.value
  const raw=(paging?active.value:q.value).trim().normalize('NFC')
  const term=method==='ngram'&&raw.startsWith('"')&&raw.endsWith('"')?raw:raw.replace(/\s+/g,' ')
  const selected=Object.fromEntries(keys.filter(k=>filters[k]).map(k=>[k,filters[k]!]))
  const params=new URLSearchParams(publication ? undefined : {engine:method})
  if(term)params.set('q',term)
  for(const [k,v] of Object.entries(selected))params.set(k,v)
  clearNotice()
  if(!term&&!filtered.value){
    hasSearch.value=busy.value=false;hits=[];rows.value=[];count.value=0;metrics.value=undefined
    setAddress(params,restore)
    return
  }
  if(new URLSearchParams(currentParams.value).get('engine')!==method)metrics.value=undefined
  const start=performance.now(),network=startNetwork(catalog.value,method)
  busy.value=true
  try{
    if(!paging){
      const backend=await getEngine(method)
      if(seq!==serial)return
      const response=await backend.search(term||null,{filters:selected})
      if(seq!==serial)return
      hits=response.results
    }
    const ms=performance.now()-start
    target=Math.min(target,Math.ceil(hits.length/pageSize)||1)
    const from=(target-1)*pageSize
    const visible=hits.slice(from,from+pageSize)
    const series=catalog.value.series
    const decorate=(d:Detail)=>{
      const id=Number(d.url.match(/(\d+)\.html$/)?.[1])
      let low=0,high=series.length
      while(low+1<high){
        const mid=(low+high)>>>1
        if(series[mid][0]<=id)low=mid
        else high=mid
      }
      const [first,title]=series[low]
      const meta:Record<string,string>={title,part:String(id-first+1),author:d.filters.author[0]}
      if(!publication){
        meta.prefecture=d.filters.prefecture[0]
        meta.category=d.filters.category[0]
      }
      return {...d,meta,pieces:d.pieces??excerpt(d.excerpt)}
    }
    const publish=()=>{
      if(target>1)params.set('page',String(target))
      currentParams.value=params.toString()
      setAddress(params,restore)
      active.value=term;page.value=target;count.value=hits.length
      hasSearch.value=true
    }
    const painted=()=>new Promise<number>(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(performance.now()-start))))
    // Surface links as soon as the index resolves. Keep excerpt failures
    // isolated so that a single failed GET cannot erase a confirmed count.
    const summaries=visible.length>0&&visible.every(h=>h.summary)
    let listPaint:Promise<number>|undefined
    if(summaries){
      publish()
      if(!retrying||!paging)rows.value=visible.map(h=>decorate(h.summary!()))
      listPaint=nextTick().then(painted)
    }
    const failures:unknown[]=[]
    const loaded=await Promise.all(visible.map(async(h,i)=>{
      if(retrying&&paging&&!rows.value[i]?.missing)return rows.value[i]
      try{
        const row=decorate(await h.data())
        if(seq===serial&&summaries){
          const next=rows.value.slice()
          next[i]=row
          rows.value=next
        }
        return row
      }catch(e){
        if(!h.summary)throw e
        failures.push(e)
        return {...decorate(h.summary()),missing:true}
      }
    }))
    if(seq!==serial)return
    if(!listPaint)publish()
    rows.value=loaded
    if(failures.length){
      const limited=failures.find(e=>e instanceof SearchFailure&&(e.code===403||e.code===401||e.until>Date.now()))
      warn(limited??failures[0],target,failures.length,inputValue)
    }
    busy.value=false
    await nextTick()
    if(paging&&!retrying)(error.value?document.querySelector('.search-notice'):resultTop.value)?.scrollIntoView({block:'start'})
    const dom=performance.now()-start
    const paint=await painted()
    const list=listPaint?await listPaint:paint
    if(seq!==serial)return
    metrics.value={ms,dom,paint,list,...network(),count:hits.length,serial:seq}
    window.dispatchEvent(new CustomEvent('search-complete',{detail:{...metrics.value}}))
  }catch(e){
    if(seq!==serial)return
    hits=[];rows.value=[];count.value=0;hasSearch.value=false;metrics.value=undefined
    busy.value=false
    warn(e,target,0,inputValue)
  }
}
async function loadCatalog(){
  clearNotice()
  busy.value=true
  try{
    catalog.value=await readSearch('/catalog.json',async response=>{
      const c:Catalog=await response.json()
      if(!Array.isArray(c.author)||!Array.isArray(c.series)||!Array.isArray(c.shelves))throw Error()
      const snapshot=document.querySelector<HTMLMetaElement>('meta[name="search-snapshot"]')?.content
      if(snapshot&&Number(snapshot.split('/')[1])!==c.articles)throw Error('目録と索引の不一致')
      return c
    })
    busy.value=false
    window.addEventListener('popstate',restore)
    if(q.value)void search()
    else restore()
  }catch(e){busy.value=false;warn(e)}
}
onUnmounted(()=>window.removeEventListener('popstate',restore))
onMounted(()=>{
  if(publication && masthead.value) renderEdition(masthead.value)
  if(engine.value==='ngram')void getEngine('ngram').then(m=>m.prepare?.()).catch(()=>{})
  void loadCatalog()
})
</script>
<template>
  <header class="site-header" :class="{publication}">
    <div class="wide bar">
      <div v-if="publication" ref="masthead" class="edition"></div>
      <a v-else class="brand" href="/"><img src="/mark.svg" width="44" height="44" alt="">{{devBrand}}</a>
      <nav>
        <button class="help" aria-label="検索の使い方" @click="openDialog('help')"><Icon name="help"/><span>検索の使い方</span></button>
        <button v-if="publication && hasSearch" class="books-shortcut" aria-label="収録作品一覧" @click="openDialog('books')"><Icon name="book"/><span>収録作品一覧</span></button>
        <button v-if="!publication" class="bench-btn" aria-controls="metrics" :aria-expanded="panel" @click="panel=!panel"><Icon name="chart"/>計測情報<Icon name="down"/></button>
      </nav>
    </div>
  </header>
  <section v-if="!publication" v-show="panel" class="meters" id="metrics">
    <div class="wide">
      <dl>
        <div><dt>検索処理</dt><dd>{{ metrics ? metrics.ms.toFixed(1)+' ms' : '—' }}</dd></div>
        <div><dt>描画まで</dt><dd>{{ metrics ? metrics.paint.toFixed(1)+' ms' : '—' }}</dd></div>
        <div><dt>検索時の通信量</dt><dd>{{ bytesLabel }}</dd></div>
        <div><dt>リクエスト数</dt><dd>{{ metrics&&!metrics.unknown ? (metrics.estimated?'約 ':'')+metrics.requests+' 件':'—' }}</dd></div>
      </dl>
      <p>{{engines[engine].label}}（{{engines[engine].name}}）の直近の検索またはページ移動を計測します。最初に著者情報など一部の分類を読み込みます。この先読み分は検索時の通信量には含みません。通信量は索引・抜粋などの転送サイズです。ブラウザによっては推定値になります。</p>
    </div>
  </section>
  <main :class="{searching:hasSearch,publication}">
    <section class="hero">
      <div class="landscape"></div>
      <div class="intro">
        <h1>日本文学の全文検索</h1>
        <p v-if="catalog" class="numbers">{{publication?'収蔵作品':'青空文庫より'}}<span><b>{{fmt(catalog.works)}}</b> 作品</span><span><b>{{fmt(catalog.articles)}}</b> {{publication?'節':'記事'}}</span><span><b>{{fmt(catalog.total)}}</b> 文字</span></p>
        <p v-else class="numbers">青空文庫の作品を読み込み中…</p>
      </div>
      <div class="box">
        <form ref="form" role="search" @submit.prevent="submit">
          <div v-if="!publication" class="method">
            <div class="method-switch" role="radiogroup" aria-label="検索方式" aria-describedby="method-hint">
              <label v-for="(item,key) in {ngram:engines.ngram}" :key="key">
                <input v-model="engine" type="radio" name="engine" :value="key" :disabled="!catalog" @change="search()">
                <span>部分一致 ・ 保護重視版</span>
              </label>
            </div>
            <p id="method-hint" aria-live="polite">{{engines[engine].hint}}</p>
          </div>
          <div class="line">
            <label class="query">
              <Icon name="search"/>
              <input ref="input" v-model="q" type="text" aria-label="検索キーワード" placeholder="キーワードを入力" maxlength="120" autocomplete="off" enterkeyhint="search"
                @compositionstart="ime(true)" @compositionend="ime(false)"
                @keydown.enter="enter">
              <button v-if="q" class="clear" type="button" aria-label="キーワードを消す" @click.prevent="q='';input?.focus();search()"><Icon name="close"/></button>
            </label>
            <button type="submit" class="go" :disabled="!catalog||waitSeconds>0">{{busy&&catalog?'検索中':'検索'}}</button>
          </div>
          <div class="filters">
            <label v-for="k in keys" :key="k" v-memo="[filters[k],narrow,catalog,waitSeconds>0]" :class="{selected:!!filters[k]}">
              <Icon :name="icons[k]!"/>
              <select :disabled="waitSeconds>0" v-model="filters[k]" :aria-label="names[k]" :id="k" @change="search()">
                <option value="">{{narrow&&!publication?'':'すべての'}}{{names[k]}}</option>
                <option v-for="v in catalog?.[k]" :key="v" :value="v">{{v}}</option>
              </select>
              <Icon name="down"/>
            </label>
          </div>
          <p v-if="publication" class="tip">一文字から検索できます。複数の言葉はスペースで区切ってください。</p>
        </form>
        <div class="suggest">
          <span>検索例</span>
          <button v-for="term in ['河童','天狗','遠野','山 神様','東京 神社']" :key="term" :disabled="waitSeconds>0" @click="example(term)">{{term}}</button>
          <button v-if="hasSearch||filtered" class="reset" @click="reset">条件をクリア</button>
        </div>
        <p v-if="!publication && filtered" class="disclaimer">都道府県・カテゴリーは性能検証用の架空の分類です。</p>
      </div>
    </section>
    <div v-if="error" class="search-notice wide" role="alert">
      <div>
        <strong>{{error.missing?'抜粋を'+error.missing+'件表示できません。作品名から本文を開けます。':catalog?'検索を完了できませんでした。':'作品目録を読み込めませんでした。'}}</strong>
        <p>{{error.message}}</p>
        <small>{{error.detail}}</small>
      </div>
      <button type="button" aria-live="off" :disabled="busy||waitSeconds>0" @click="retry">
        {{waitSeconds?'再試行まで '+waitSeconds+' 秒':error.missing?'抜粋を再試行':'再試行'}}
      </button>
    </div>
    <section v-if="!hasSearch" class="shelf wide">
      <div class="section-head">
        <h2><Icon name="book"/>作品を読む</h2><span class="rule"></span>
        <button class="more" @click="openDialog('books')">収録作品一覧<Icon name="right"/></button>
      </div>
      <div class="book-grid">
        <a v-for="book in catalog?.shelves" :key="book.url" class="card" :href="readingLink(book.url,groups)">
          <div class="print"><img :src="'/'+pictures[book.index]+'.webp'" alt="" width="480" height="246"></div>
          <div class="caption"><div><h3>{{book.title}}</h3><p>{{book.author}}</p></div><Icon name="right"/></div>
        </a>
      </div>
    </section>
    <section v-else ref="resultTop" class="results" :aria-busy="busy" :class="{linked:rows.some(r=>!r.pieces.length)}">
      <div class="section-head">
        <h2 aria-live="polite">検索結果 <strong>{{fmt(count)}}</strong><small>件</small></h2>
        <span v-if="count" class="range">{{fmt((page-1)*pageSize+1)}} 〜 {{fmt((page-1)*pageSize+rows.length)}} 件を表示</span>
      </div>
      <div v-if="!count" class="empty">
        <p>{{publication?'一致する箇所が見つかりませんでした。':'一致する記事はありませんでした。'}}</p>
        <p>別の表記や短いキーワードでお試しください。</p>
        <button class="more" @click="reset">検索条件をクリア</button>
      </div>
      <a class="result" v-proximity v-for="(r,index) in rows" :key="index" :href="readingLink(r.url,groups)+'#'+currentParams">
        <div class="result-head"><h3>{{r.meta.title}}</h3><span>第{{r.meta.part}}節</span><span>{{r.meta.author}}</span><Icon name="right"/></div>
        <p v-if="r.missing" class="excerpt unavailable">抜粋を取得できませんでした。本文を開く →</p>
        <p v-else-if="!r.pieces.length" class="excerpt" aria-hidden="true">本文を読み込んでいます…</p>
        <p v-else class="excerpt"><template v-for="(p,i) in r.pieces" :key="i"><mark v-if="p.mark">{{p.text}}</mark><template v-else>{{p.text}}</template></template></p>
        <div v-if="!publication" class="tags"><span>検証用</span>{{r.meta.prefecture}}　/　{{r.meta.category}}</div>
      </a>
      <nav v-if="pages>1" class="pagination" aria-label="検索結果のページ">
        <button :disabled="page<=1||busy||waitSeconds>0" @click="search(page-1,false,true)" aria-label="前のページ">‹</button>
        <template v-for="(p,i) in visiblePages" :key="p">
          <span v-if="i&&p-visiblePages[i-1]>1">…</span>
          <button :aria-current="p===page?'page':undefined" :disabled="busy||waitSeconds>0" @click="search(p,false,true)">{{p}}</button>
        </template>
        <button :disabled="page>=pages||busy||waitSeconds>0" @click="search(page+1,false,true)" aria-label="次のページ">›</button>
      </nav>
    </section>
  </main>
  <footer class="wide">
    <p v-if="publication" class="manual-link"><a :href="manualHref" target="_blank" rel="noopener noreferrer">{{manualLabel}}　<span>構築・運用マニュアル ↗</span></a></p>
    <p>出典　<a href="https://www.aozora.gr.jp/">青空文庫</a>　／　書誌情報は <a href="https://creativecommons.org/licenses/by/4.0/deed.ja">CC BY 4.0</a> に基づき加工</p>
    <p v-if="publication">作品を検索用の節に分けています。青空文庫から収録した作品の出典は、各節の末尾で確認できます。</p>
    <p v-else>都道府県・カテゴリー・タグ・座標は性能検証用の架空データです。</p>
  </footer>
  <dialog ref="dialog" @click.self="dialog?.close()" aria-labelledby="dialog-title">
    <div class="modal">
      <div class="section-head"><h2 id="dialog-title">{{mode==='help'?'検索の使い方':'収録作品一覧'}}</h2><button aria-label="閉じる" @click="dialog?.close()"><Icon name="close"/></button></div>
      <div v-if="mode==='help'" class="guide">
        <template v-if="publication">
          <h3>本文の一節を探す</h3>
          <p>一文字でも、言葉の途中でも検索できます。スペースで区切ると、すべての言葉が同じ節にある箇所を探せます。</p>
          <button @click="dialog?.close();example('河童 川')">河童 川</button>
          <h3>文字の並びをそのまま探す</h3>
          <p>半角の二重引用符で囲むと、間のスペースも含めて検索できます。「国」と「國」、「かっぱ」と「カッパ」はそれぞれ別の表記として扱います。</p>
          <button @click="dialog?.close();example('&quot;遠野物語&quot;')">"遠野物語"</button>
          <h3>著者や作品名から探す</h3>
          <p>検索欄の著者を選ぶと、その著者の作品だけに絞り込めます。作品名で探すには、一覧を開いてください。</p>
          <button @click="openDialog('books')">収録作品一覧を開く</button>
          <h3>本文と出典について</h3>
          <p>青空文庫のテキストからルビ・注記・底本情報を分け、本文を検索用の節に区切りました。節は原作の章立てとは異なります。節をまたぐ表現は検索できません。</p>
        </template>
        <template v-else>
          <h3>本文を探す</h3><p>キーワードを入力して「検索」を押します。空白で区切ると、両方の語を含む記事を探せます。</p>
          <button @click="dialog?.close();example('河童 川')">河童 川</button>
          <h3>保護重視版</h3><p>1-gram・2-gram で本文中の文字の並びを探します。3 文字以上の語では、候補の照合に最大 10 件の記事を読むことがあります。表示用の抜粋は記事から生成します。</p><h3>語順を指定する</h3><p>半角の二重引用符で囲むと、空白を含む文字の並びで探します。旧字体、新字体や仮名の違いは自動変換されません。</p>
          <button @click="dialog?.close();example('&quot;遠野物語&quot;')">"遠野物語"</button>
          <h3>条件を絞り込む</h3><p>絞り込みは選択時に実行します。都道府県やカテゴリーは架空の検証用データです。作品名で探すときは収録作品一覧をご利用ください。</p>
          <p>本文は青空文庫の原文からルビ・注記・底本情報を分け、記事単位に区切っています。節をまたぐ表現は検索できません。</p>
        </template>
      </div>
      <div v-else>
        <div class="library"><input v-model="bookQuery" type="search" placeholder="作品名で絞り込む" aria-label="作品名"><select aria-label="作品一覧の著者" v-model="bookAuthor"><option value="">すべての著者</option><option v-for="name in catalog?.author" :key="name">{{name}}</option></select></div>
        <p v-if="bookError">一覧を読み込めませんでした。</p>
        <p v-else>{{fmt(library.length)}} 作品</p>
        <div class="library-list"><a v-for="b in library" :key="b.url" :href="readingLink(b.url,groups)">{{b.title}}<span>{{b.author}}</span></a></div>
      </div>
    </div>
  </dialog>
</template>

<style>
.search-notice[role=alert]{display:flex;align-items:center;justify-content:space-between;gap:14px;max-width:900px;margin:24px auto;padding:18px 22px;text-align:left;line-height:1.65;font-size:15px;color:#563b22;background:#fff9e9;border:1px solid #ddcaa1;border-radius:12px}
.search-notice p{margin:4px 0}
.search-notice small{font:12px/1.5 ui-monospace,monospace;color:#735a40;overflow-wrap:anywhere}
.search-notice button{flex-shrink:0;min-height:44px;border-radius:7px;padding:8px 20px;background:#17503d;color:#fff;font-weight:600}
.search-notice button:disabled{background:#e9e4d7;color:#514c42;cursor:wait}
.search-notice button:hover:not(:disabled){background:#103e2f;color:#fff}
.result .excerpt.unavailable{color:#765027}
@media(max-width:600px){.search-notice[role=alert]{align-items:stretch;flex-direction:column;padding:16px}}
/* The button already indicates progress. Avoid compositing a full-page layer
   on every keystroke and allow navigation while a new excerpt is arriving. */
section.results[aria-busy=true]{opacity:1}
section.results.linked{pointer-events:auto}
@media screen{
  .result.offscreen:not(:focus-within) .excerpt{
    content-visibility:hidden;
    contain-intrinsic-block-size:auto 5.7em;
  }
}
@media screen and (max-width:720px){
  .result.offscreen:not(:focus-within) .excerpt{contain-intrinsic-block-size:auto 11.4em}
}
</style>
