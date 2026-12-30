<script setup lang="ts">
import { computed, ref, shallowRef, nextTick } from 'vue'
import type { Detail, Work, Hit } from './types'
import { api, num,cover } from './api'
import Icon from './Icon.vue'
import Reader from './Reader.vue'
import Marked from './Marked.vue'
import Pager from './Pager.vue'

const props=defineProps<{works:Work[]}>()
const query=ref(''), author=ref(''), searched=ref(false), error=ref(''), busy=ref(false)
const page=ref(1), results=shallowRef<Hit[]>([]), terms=ref<string[]>([])
const reader=shallowRef<Detail|null>(null)
const catalogue=computed(()=>new Map(props.works.map(w=>[w.id,w])))
const featured=computed(()=>['遠野物語','河童','こころ','高野聖'].map(name=>props.works.find(w=>w.title===name&&w.original)).filter((item):item is Work=>!!item))
const latest=computed(()=>props.works.filter(w=>w.updatedAt).slice(0,4))
const total=computed(()=>props.works.reduce((n,w)=>n+w.chars,0))
const displayed=computed(()=>results.value.slice(10*(page.value-1),page.value*10))
let lastPos=0
async function open(id:string){
  if(busy.value)return
  busy.value=true
  try{
    const work=await api.get(id)
    if(work.deleted)throw Error('この作品はごみ箱に移動されました。ページを更新してください。')
    reader.value=work
    lastPos=window.scrollY
    window.scrollTo(0,0)
  }catch(e){error.value=(e as Error).message;window.scrollTo(0,0)}
  finally{busy.value=false}
}
async function back(){
  reader.value=null
  await nextTick()
  window.scrollTo(0,lastPos)
}
async function search(){
  if(busy.value)return
  const q=query.value.trim()
  if(!q&&!author.value){reset();return}
  busy.value=true;error.value=''
  try{
    const matches=q ? await api.search(q) : props.works.map(w=>({id:w.id,excerpt:''}))
    terms.value=q?q.split(/\s+/u):[]
    results.value=matches.filter(h=>catalogue.value.has(h.id)&&(!author.value||catalogue.value.get(h.id)?.author===author.value))
    page.value=1
    searched.value=true
  }catch(e){error.value=(e as Error).message;searched.value=false}
  finally{busy.value=false}
}
function reset(){
  searched.value=false;error.value='';author.value='';query.value=''
  terms.value=[];results.value=[]
}
function go(n:number){
  page.value=n
  document.querySelector('.result-pane')?.scrollIntoView({block:'start'})
}
</script>
<template>
<Reader v-if="reader" :book="reader" :terms="terms" back="検索に戻る" @back="back"/>
<main v-else class="preview-site">
  <div class="scene">
    <h1>日本文学の全文検索</h1>
    <div class="stats"><span><b>{{ num(works.length) }}</b> 作品</span><span><b>{{ num(total) }}</b> 文字</span></div>
  </div>
  <form class="local-search card" @submit.prevent="search">
    <div class="search-line">
      <label class="input-icon"><Icon name="search" :size="21"/><input id="query" v-model="query" type="search" aria-label="本文を検索" placeholder="本文から言葉を探す" autocomplete="off" :disabled="busy"></label>
      <button class="btn green" :disabled="busy">{{ busy?'検索中…':'検索' }}</button>
    </div>
    <div class="condition">
      <label class="combo"><Icon name="person" :size="16"/><select v-model="author" aria-label="著者で絞り込み" :disabled="busy" @change="search">
        <option value="">すべての著者</option><option v-for="a in new Set(works.map(w=>w.author))" :key="a">{{ a }}</option></select><Icon name="down" :size="15"/></label>
      <button class="link" type="button" @click="reset" :disabled="busy">条件をクリア</button>
    </div>
    <p class="explain">保存済みの本文を作品単位で検索します。複数の語はスペースで区切ってください。</p>
  </form>
  <p v-if="error" class="alert" role="alert">{{error}}</p>
  <section v-if="searched" class="result-pane" aria-live="polite">
    <h2>検索結果 <span>{{ num(results.length) }} 作品</span></h2>
    <p v-if="!results.length" class="empty">該当する作品がありません。検索語や著者を変えてお試しください。</p>
    <button v-for="h in displayed" :key="h.id" class="hit" @click="open(h.id)">
      <b>{{ catalogue.get(h.id)?.title }}</b> <span>{{ catalogue.get(h.id)?.author }}</span>
      <p v-if="h.excerpt"><Marked :text="h.excerpt" :terms="terms"/></p>
      <Icon name="next"/>
    </button>
    <Pager :page="page" :max="Math.ceil(results.length/10)" @go="go"/>
  </section>
  <template v-else>
    <section v-if="latest.length" class="result-pane recent">
      <h2><Icon name="edit"/> 最近の更新</h2>
      <button v-for="w in latest" :key="w.id" class="hit" @click="open(w.id)"><b>{{w.title}}</b> <span>{{w.author}}</span><Icon name="next"/></button>
    </section>
    <section v-if="featured.length" class="result-pane">
      <h2><Icon name="book" :size="21"/>作品を読む</h2>
      <div class="shelf">
        <button v-for="w in featured" :key="w.id" @click="open(w.id)"><img :src="'/'+cover(w.title)+'.webp'" alt=""><b>{{ w.title }}</b><span>{{ w.author }}</span></button>
      </div>
    </section>
  </template>
</main>
</template>
