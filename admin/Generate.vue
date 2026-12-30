<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,shallowRef,ref} from 'vue'
import { api,num } from './api'
import type {Work} from './types'
import type {StaticStatus} from './build-info'
import Icon from './Icon.vue'
import './generate.css'
const props=defineProps<{works:Work[]}>()
defineEmits<{back:[];publish:[]}>()
const stats=computed(()=>({works:props.works.length,parts:props.works.reduce((n,w)=>n+w.parts,0),
  chars:props.works.reduce((n,w)=>n+w.chars,0)}))
const status=shallowRef<StaticStatus>()
const info=computed(()=>status.value?.info)
const waiting=ref(false), error=ref('')
const label=computed(()=>status.value?.running?'生成中':!info.value?'未生成':status.value?.changed?'未反映の変更あり':'最新の保存内容を反映')
const secs=(ms:number)=>(ms/1000).toFixed(1)+' 秒'
const mb=(n:number)=>(n/1e6).toFixed(1)+' MB'
const date=(iso:string)=>new Date(iso).toLocaleString('ja-JP',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
let timer=0,closed=false
async function update(start=false){
  if(closed||waiting.value)return
  clearTimeout(timer)
  waiting.value=true
  try {
    status.value=await (start?api.build():api.status())
    error.value=''
  }catch(e){error.value=(e as Error).message}
  finally{
    waiting.value=false
    if(!closed)timer=window.setTimeout(()=>update(),status.value?.running?1100:8000)
  }
}
const refresh=()=>update()
onMounted(()=>{void update();window.addEventListener('focus',refresh)})
onBeforeUnmount(()=>{closed=true;clearTimeout(timer);window.removeEventListener('focus',refresh)})
</script>
<template>
<main class="wrap generation">
  <button class="link" @click="$emit('back')"><Icon name="back" :size="16"/>作品一覧に戻る</button>
  <div class="banner">
    <div class="sun"></div>
    <div class="caption">このPCだけで生成</div>
    <h1>静的プレビュー</h1>
    <div class="stats"><span><b>{{ num(stats.works) }}</b> 作品</span><span><b>{{ num(stats.parts) }}</b> 節</span><span><b>{{ num(stats.chars) }}</b> 文字</span></div>
  </div>
  <div class="build-layout">
    <section class="card build-main">
      <div class="heading"><h2><Icon name="layers" :size="21"/>公開版と同じ仕組みで確認</h2>
        <strong class="build-state" v-if="status" :class="{old:status.changed}">{{ label }}</strong>
      </div>
      <p>保存した作品から全節のHTMLと検索インデックスを作り直します。ごみ箱の作品と未保存の変更は含みません。公開サイトへの送信はありません。</p>
      <div class="build-steps" aria-label="生成の手順">
        <span><Icon name="library" :size="25"/>保存した作品</span><Icon name="arrow"/>
        <span><Icon name="file" :size="25"/>HTML・索引</span><Icon name="arrow"/>
        <span><Icon name="screen" :size="25"/>節ごとに検索</span>
      </div>
      <p role="alert" class="alert" v-if="error||status?.error">{{error||status?.error}}</p>
      <button class="link" v-if="error" @click="update()">状態を再確認</button>
      <div v-if="status?.running" class="build-progress">
        <progress aria-label="生成中"></progress>
        <div><span role="status">{{status.stage}}</span><span>{{secs(status.elapsedMs)}}</span></div>
      </div>
      <div v-else-if="info" class="build-time">
        <div><b>前回の生成</b> <time>{{ date(info.builtAt) }}</time></div>
        <p>{{ num(info.works) }}作品・{{ num(info.articles) }}節・{{ num(info.characters) }}文字</p>
        <dl>
          <div><dt>HTMLと目録</dt><dd>{{secs(info.pagesMs)}}</dd></div>
          <div><dt>検索索引</dt><dd>{{secs(info.indexMs)}}</dd></div>
          <div><dt>生成時間</dt><dd>{{secs(info.buildMs)}}</dd></div>
        </dl>
        <small>生成時間にはデータの読み込みを含みます。<template v-if="status!.elapsedMs && !status!.error">静的版を開けるまで {{secs(status!.elapsedMs)}}。</template>ZIPは {{mb(status!.archiveBytes)}} です。</small>
      </div>
      <div class="build-actions">
        <button type="button" :disabled="!status||status.running||waiting||!stats.works" :class="['btn',{green:!info||status?.changed}]" @click="update(true)">
          <Icon name="undo"/>{{ status?.running?'生成中…':info?'再生成する':'静的版を生成' }}
        </button>
        <a v-if="info" class="btn" :class="{green:!status?.changed}" href="/static-preview" target="_blank" rel="noopener">
          {{status?.changed||status?.running?'前回の静的版を開く':'静的版を開く'}}<Icon name="external" :size="15"/>
        </a>
      </div>
      <p class="explain" v-if="status?.running">別の画面に移動しても生成は続きます。完了したら静的版を開き直してください。</p>
      <p class="explain" v-else-if="status?.changed">保存後の変更を反映するには生成してください。生成中も前の静的版を確認できます。</p>
      <p class="explain" v-else>変更を保存した後は再生成し、静的版を開き直してください。</p>
    </section>
    <aside>
      <div class="card build-aside publish-jump">
        <h2><Icon name="upload" :size="20"/>公開するには</h2>
        <p>静的版を確認したら、公開管理で反映先を選びます。変更内容を確認してから公開できます。</p>
        <button class="link" @click="$emit('publish')">公開管理へ進む<Icon name="arrow" :size="15"/></button>
      </div>
      <div class="card build-aside">
        <h2><Icon name="search" :size="20"/>すぐに確認したいとき</h2>
        <p>簡易プレビューは、保存した本文を作品単位で検索します。静的版の生成は不要です。</p>
        <a class="link" target="_blank" rel="noopener" href="#preview">簡易プレビューを開く<Icon name="external" :size="15"/></a>
      </div>
      <div class="note"><Icon name="history"/><div><b>以前の原稿に戻すには</b>
        <p>作品一覧の「履歴」から版を選び、復元してから再生成します。復元前の版も残ります。</p></div>
      </div>
    </aside>
  </div>
</main>
</template>
