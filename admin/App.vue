<script setup lang="ts">
import {computed, ref, shallowRef, watch, onMounted, nextTick} from 'vue'
import type {Detail, Work} from './types'
import {api, num, shortId} from './api'
import Icon from './Icon.vue'
import Preview from './Preview.vue'
import Reader from './Reader.vue'
import Editor from './Editor.vue'
import History from './History.vue'
import Generate from './Generate.vue'
import Publish from './Publish.vue'
import Pager from './Pager.vue'

const works=shallowRef<Work[]>([]), detail=shallowRef<Detail|null>(null)
const ready=ref(false), loading=ref(false), dirty=ref(false), pending=ref(false)
const route=ref(''), page=ref(1), search=ref(''), author=ref(''), sort=ref('recent'), scope=ref('all')
const error=ref(''), message=ref('')
const dialog=ref<HTMLDialogElement>(), target=ref<Work|null>(null), dialogError=ref('')
const screen=computed(()=>route.value.split('/')[0])
const editing=computed(()=>screen.value==='new'||screen.value==='edit')
const trash=computed(()=>screen.value==='trash')
const active=computed(()=>works.value.filter(w=>!w.deleted))
const deleted=computed(()=>works.value.filter(w=>w.deleted))
const updated=computed(()=>active.value.filter(w=>w.updatedAt).length)
const authors=computed(()=>Array.from(new Set(active.value.map(w=>w.author))).sort((a,b)=>a.localeCompare(b,'ja')))
const libraryStats=computed(()=>({
  chars:active.value.reduce((sum,w)=>sum+w.chars,0),
  parts:active.value.reduce((sum,w)=>sum+w.parts,0)
}))
const authorList=computed(()=>{
  const list=new Map<string,{name:string;works:number;chars:number}>()
  for(const w of active.value){
    const item=list.get(w.author)??{name:w.author,works:0,chars:0}
    item.works++; item.chars+=w.chars
    list.set(w.author,item)
  }
  return Array.from(list.values()).sort((a,b)=>b.works-a.works)
})
const labels:Record<string,string>={works:'収蔵作品',authors:'著者一覧',trash:'ごみ箱',edit:'作品を編集',new:'作品を追加',preview:'簡易プレビュー',read:'作品プレビュー',history:'変更履歴',build:'静的プレビュー',publish:'公開管理'}
const pageSize=20
const filtered=computed(()=>{
  const terms=search.value.trim().normalize('NFKC').toLowerCase().split(/\s+/u)
  const result=(trash.value?deleted.value:active.value).filter(w=>{
    if(author.value&&author.value!==w.author)return false
    if(!trash.value&&scope.value==='changed'&&!w.updatedAt)return false
    const row=(w.title+' '+w.author+' '+w.id).normalize('NFKC').toLowerCase()
    return terms.every(t=>row.includes(t))
  })
  if(sort.value==='title')result.sort((a,b)=>a.title.localeCompare(b.title,'ja'))
  if(sort.value==='author')result.sort((a,b)=>a.author.localeCompare(b.author,'ja'))
  if(sort.value==='length')result.sort((a,b)=>b.chars-a.chars)
  return result
})
watch([search,author,sort,scope],()=>page.value=1)
const maxPage=computed(()=>Math.max(1,Math.ceil(filtered.value.length/pageSize)))
watch(maxPage,v=>page.value=Math.min(v,page.value))
const visible=computed(()=>filtered.value.slice((page.value-1)*pageSize,page.value*pageSize))
const changed=computed(()=>!!(search.value||author.value||scope.value!=='all'))
let notification=0, previousScroll=0,serial=0
function notify(s:string){
  message.value=s
  clearTimeout(notification)
  notification=window.setTimeout(()=>message.value='',2800)
}
function reset(){
  search.value='';author.value='';page.value=1;scope.value='all';sort.value='recent'
}
function jump(n:number){
  page.value=n
  document.querySelector('.controls')?.scrollIntoView({block:'start'})
}
async function load(){
  const list=await api.list()
  works.value=list.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt))
  ready.value=true
}
function canLeave(){
  return !pending.value&&(!dirty.value||confirm('保存していない変更があります。変更を破棄して移動しますか？'))
}
async function render(next:string){
  const ticket=++serial
  message.value=''
  if(dialog.value?.open)dialog.value.close()
  dirty.value=false;error.value='';loading.value=true;detail.value=null
  const [name,id]=next.split('/')
  route.value=next
  document.title=labels[name]+' ｜ 文庫管理室'
  window.scrollTo(0,0)
  try{
    if(!ready.value||name==='preview'||name==='build')await load()
    if(name==='edit'||name==='read'||name==='history'){
      const work=await api.get(id)
      if(ticket!==serial)return
      if(work.deleted&&name==='edit')throw Error('ごみ箱の作品を復元してから編集してください。')
      detail.value=work
    }
  }catch(e){if(ticket===serial)error.value=(e as Error).message}
  finally{if(ticket===serial)loading.value=false}
}
function selectedRoute(){
  const r=location.hash.slice(1)
  return /^(works|preview|build|publish|authors|trash|new|(edit|read|history)\/[A-Za-z0-9_-]+)$/.test(r)?r:'works'
}
function navigate(to:string, fresh=false){
  if(!canLeave())return
  if(fresh)reset()
  if(/^(read|edit|history)\//.test(to))previousScroll=window.scrollY
  if(route.value!==to)history.pushState({},'','#'+to)
  void render(to)
}
function fromHistory(){
  if(route.value===selectedRoute())return
  if(!canLeave()){history.replaceState({},'','#'+route.value);return}
  if(screen.value==='trash'||selectedRoute()==='trash')reset()
  void render(selectedRoute())
}
function chooseWriter(name:string){
  if(!canLeave())return
  navigate('works',true)
  author.value=name
}
async function goBack(){
  navigate(detail.value?.deleted?'trash':'works')
  await nextTick()
  if(!editing.value)window.scrollTo(0,previousScroll)
}
function saved(work:Detail){
  const restored=screen.value==='history'
  pending.value=false
  updateSummary(work)
  reset()
  history.replaceState({},'','#works')
  void render('works')
  notify('「'+work.title+'」を'+(restored?'新しい版として復元しました':'このPCに保存しました'))
}
function updateSummary(work:Work){
  const {id,title,author,chars,parts,version,updatedAt,deleted,original}=work
  works.value=[{id,title,author,chars,parts,version,updatedAt,deleted,original},...works.value.filter(w=>w.id!==id)]
}
function confirmTrash(w:Work){
  target.value=w
  dialogError.value=''
  dialog.value?.showModal()
}
async function toggleTrash(w:Work){
  if(pending.value)return
  pending.value=true;error.value='';dialogError.value=''
  try{
    const result=await api.trash(w,!w.deleted)
    updateSummary(result)
    if(dialog.value?.open)dialog.value.close()
    if(author.value&&!authors.value.includes(author.value))author.value=''
    notify('「'+w.title+'」を'+(w.deleted?'復元しました':'ごみ箱に移動しました'))
  }catch(e){
    if(dialog.value?.open)dialogError.value=(e as Error).message
    else error.value=(e as Error).message
  }finally{pending.value=false}
}
onMounted(()=>{
  void render(selectedRoute())
  window.addEventListener('hashchange',fromHistory)
  window.addEventListener('beforeunload',e=>{
    if(dirty.value||pending.value){e.preventDefault();e.returnValue=true}
  })
  window.addEventListener('focus',()=>{
    if(ready.value&&!editing.value&&!pending.value&&!loading.value)
      void load().catch(e=>{error.value=e.message})
  })
})
</script>

<template>
<header class="mast">
  <div class="wrap">
    <button class="brand" @click="navigate('works',true)"><img src="/mark.svg" width="38" height="38" alt="">
      {{ screen==='preview'?'DBサーバーのない文庫':'文庫管理室' }}</button>
    <nav v-if="screen!=='preview'" aria-label="管理メニュー">
      <button v-for="item in [['works','library','作品管理'],['authors','people','著者一覧'],['trash','trash','ごみ箱'],['publish','upload','公開管理']]" :key="item[0]"
        :class="{chosen:item[0]===screen||(item[0]==='works'&&(editing||screen==='read'||screen==='history'))}"
        @click="navigate(item[0],true)">
        <Icon :name="item[1]"/>{{ item[2] }}<small v-if="item[0]==='trash'&&deleted.length">{{ deleted.length }}</small>
      </button>
    </nav>
    <div class="utils">
      <span class="local"><i></i>ローカル限定</span>
      <button v-if="screen==='preview'" class="btn" @click="navigate('works',true)"><Icon name="back"/>管理室へ</button>
      <button v-else class="btn" :class="{green:screen==='build'}" @click="navigate('build')"><Icon name="layers"/>静的プレビュー</button>
    </div>
  </div>
</header>
<p role="status" v-if="message" class="toast"><Icon name="check"/>{{message}}</p>
<div class="wrap" v-if="error"><p role="alert" class="alert">{{error}} <button class="link" @click="navigate('works',true)">一覧に戻る</button></p></div>
<p v-if="loading" class="empty" role="status">文庫を開いています…</p>
<template v-else-if="ready">
  <Editor v-if="editing&&(screen==='new'||detail)" :key="route" :book="detail" :authors="authors" @dirty="v=>dirty=v" @pending="v=>pending=v" @back="goBack" @saved="saved"/>
  <History v-else-if="screen==='history'&&detail" :book="detail" @back="goBack" @restored="saved" @pending="v=>pending=v"/>
  <Generate v-else-if="screen==='build'" :works="active" @back="navigate('works',true)" @publish="navigate('publish')"/>
  <Publish v-else-if="screen==='publish'" @back="navigate('works',true)" @build="navigate('build')" @pending="v=>pending=v"/>
  <Reader v-else-if="screen==='read'&&detail" :book="detail" :back="detail.deleted?'ごみ箱に戻る':'一覧に戻る'" @back="goBack"/>
  <Preview v-else-if="screen==='preview'" :works="active"/>
  <main v-else-if="['works','trash','authors'].includes(screen)" class="wrap dashboard">
    <div class="banner">
      <div class="sun"></div>
      <div class="caption">DBサーバーのない文庫</div>
      <h1>{{ labels[screen] }}</h1>
      <div v-if="!trash" class="stats">
        <span><b>{{ num(active.length) }}</b> 作品</span><span>著者 <b>{{ num(authors.length) }}</b> 名</span>
        <span><b>{{ num(libraryStats.parts) }}</b> 節</span><span><b>{{ num(libraryStats.chars) }}</b> 文字</span>
      </div>
      <p v-else>検索結果から外した作品を<br class="small-break">一覧に戻せます。</p>
    </div>
    <div v-if="screen==='authors'" class="authors">
      <button v-for="a in authorList" :key="a.name" @click="chooseWriter(a.name)" class="card">
        <Icon name="person" :size="23"/><strong>{{ a.name }}</strong><Icon name="next" :size="16"/>
        <span>{{ num(a.works) }} 作品　 {{ num(a.chars) }} 文字</span>
      </button>
    </div>
    <template v-else>
      <div class="controls">
        <label class="input-icon"><Icon name="search" :size="19"/><input v-model="search" type="search" placeholder="作品名・著者名・ID で検索" aria-label="作品を検索"></label>
        <label class="combo" v-if="!trash"><Icon name="person" :size="17"/><select aria-label="著者で絞り込み" v-model="author"><option value="">すべての著者</option><option v-for="a in authors" :key="a">{{ a }}</option></select><Icon name="down" :size="15"/></label>
        <label class="combo"><Icon name="sort" :size="17"/><select aria-label="並べ替え" v-model="sort"><option value="recent">更新順</option><option value="title">作品名順</option><option value="author">著者名順</option><option value="length">文字数順</option></select><Icon name="down" :size="15"/></label>
        <button v-if="!trash" class="btn green add" @click="navigate('new')"><Icon name="add" :size="20"/>作品を追加</button>
      </div>
      <div class="books card">
        <div class="list-tabs">
          <button :class="{current:scope==='all'}" @click="scope='all'">{{ trash?'ごみ箱':'すべての作品' }} <span>{{ num(trash?deleted.length:active.length) }}</span></button>
          <button v-if="!trash" :class="{current:scope==='changed'}" @click="scope='changed'">このPCで更新 <span>{{ num(updated) }}</span></button>
          <small v-if="filtered.length">{{ num(filtered.length) }} 件中 {{ num((page-1)*pageSize+1) }}–{{ num((page-1)*pageSize+visible.length) }} 件</small>
        </div>
        <div class="book-grid table-head" aria-hidden="true"><span>作品名</span><span>著者名</span><span>文字数</span><span>節数</span><span>操作</span></div>
        <div class="work-row book-grid" v-for="(w,i) in visible" :key="w.id">
          <button class="work-title" @click="navigate('read/'+w.id)">
            <span class="binding" :class="'c'+i%6" aria-hidden="true"></span>
            <span><strong>{{ w.title }}</strong><small>ID {{ shortId(w.id) }} <em v-if="w.updatedAt&&!w.deleted">{{ w.original?'更新済み':'追加作品' }}</em></small></span>
          </button>
          <span class="byline">{{ w.author }}</span><span class="amount">{{ num(w.chars) }}<small> 字</small></span><span class="amount">{{ num(w.parts) }}<small> 節</small></span>
          <div class="actions">
            <button aria-label="プレビュー" @click="navigate('read/'+w.id)"><Icon name="eye"/><span>プレビュー</span></button>
            <button aria-label="履歴" @click="navigate('history/'+w.id)"><Icon name="history" :size="16"/>履歴</button>
            <template v-if="!w.deleted">
              <button aria-label="編集" @click="navigate('edit/'+w.id)"><Icon name="edit" :size="16"/>編集</button>
              <button aria-label="削除" title="ごみ箱に移動" class="remove" @click="confirmTrash(w)"><Icon name="trash" :size="17"/></button>
            </template>
            <button v-else aria-label="復元" :disabled="pending" @click="toggleTrash(w)"><Icon name="undo" :size="16"/>復元</button>
          </div>
        </div>
        <div v-if="!visible.length" class="empty">
          <Icon :name="trash?'trash':'book'" :size="30"/>
          <p>{{ trash&&!deleted.length?'ごみ箱は空です':scope==='changed'&&!updated?'このPCで更新した作品はまだありません':'該当する作品がありません' }}</p>
          <button v-if="changed" class="link" @click="reset">すべて表示</button>
        </div>
      </div>
      <Pager :page="page" :max="maxPage" @go="jump"/>
    </template>
  </main>
</template>
<dialog ref="dialog" aria-labelledby="trash-title" @cancel="pending&&$event.preventDefault()">
  <h2 id="trash-title">ごみ箱に移動しますか？</h2>
  <p>「{{ target?.title }}」を作品一覧と検索プレビューから外します。後からごみ箱で復元できます。</p>
  <p v-if="dialogError" role="alert" class="alert">{{dialogError}}</p>
  <div class="row"><button class="btn" :disabled="pending" autofocus @click="dialog?.close()">キャンセル</button>
  <button class="btn red" :disabled="pending" @click="target&&toggleTrash(target)">ごみ箱に移動</button></div>
</dialog>
</template>
