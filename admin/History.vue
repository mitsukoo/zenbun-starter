<script setup lang="ts">
import {computed, onMounted, ref, shallowRef} from 'vue'
import {api,num,shortId} from './api'
import type {Detail,HistoryAction,Revision} from './types'
import Icon from './Icon.vue'
import './history.css'

const props=defineProps<{book:Detail}>()
const emit=defineEmits<{back:[];restored:[book:Detail];pending:[active:boolean]}>()
const entries=shallowRef<Revision[]>([])
const selected=shallowRef<Detail|null>(null)
const pending=ref(false), loading=ref(true)
const error=ref(''), problem=ref('')
const dialog=ref<HTMLDialogElement>()
const labels: Record<HistoryAction,string>={
  import:'青空文庫から取り込み',add:'新規登録',baseline:'記録開始時の版',edit:'作品を編集',
  trash:'ごみ箱に移動',undelete:'ごみ箱から復元',restore:'履歴から復元'
}
function dateText(iso:string){
  if(!iso)return '初回取り込み'
  return new Date(iso).toLocaleString('ja-JP',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})
}
const comparing=computed(()=>selected.value&&selected.value.version!==props.book.version)
const fields=computed(()=>{
  const v=selected.value
  if(!v)return []
  return [
    ['作品名',v.title,props.book.title],
    ['著者名',v.author,props.book.author],
    ['出典URL',v.sourceUrl||'未設定',props.book.sourceUrl||'未設定'],
    ['収蔵状態',v.deleted?'ごみ箱':'収蔵中',props.book.deleted?'ごみ箱':'収蔵中'],
    ['節数',num(v.parts),num(props.book.parts)]
  ].filter(([,a,b])=>a!==b)
})
// Bound work even for multi-million character manuscripts. Only the first change
// is shown in context. Compare Unicode scalar values, not UTF-16 half-surrogates.
const differences=computed(()=>{
  if(!selected.value||selected.value.body===props.book.body)return null
  const older=selected.value.body, now=props.book.body
  let start=0
  while(start<older.length && older.codePointAt(start)===now.codePointAt(start)){
    start+=older.codePointAt(start)!>65535?2:1
  }
  let left=Math.max(0,start-25)
  if(left>0&&/[\uDC00-\uDFFF]/.test(older[left]))left--
  return [older,now].map(text=>{
    let end=Math.min(text.length,start+52)
    if(end<text.length&&/[\uDC00-\uDFFF]/.test(text[end]))end++
    const here=String.fromCodePoint(text.codePointAt(start)??0)
    const prefix=(left?'…':'')+text.slice(left,start)
    if(start===text.length)return {prefix,focus:'（文末）',suffix:''}
    return {prefix,focus:here==='\n'?'↵':here,suffix:text.slice(start+here.length,end)+(end<text.length?'…':'')}
  })
})
let seq=0
async function select(version:number){
  const token=++seq
  error.value=''
  loading.value=true
  try{
    const next=version===props.book.version ? props.book : await api.revision(props.book.id,version)
    if(token===seq)selected.value=next
  }catch(e){if(token===seq)error.value=(e as Error).message}
  finally{if(token===seq)loading.value=false}
}
onMounted(async()=>{
  try{
    const rows=await api.history(props.book.id)
    if(rows[0]?.version!==props.book.version)throw Error('別の操作で変更されました。再読み込みしてください。')
    entries.value=rows
    await select((rows[1]??rows[0]).version)
  }catch(e){error.value=(e as Error).message;loading.value=false}
})
async function restore(){
  if(!selected.value||!comparing.value||pending.value||loading.value)return
  pending.value=true;emit('pending',true)
  try{
    const saved=await api.restore(props.book,selected.value.version)
    dialog.value?.close()
    emit('restored',saved)
  }catch(e){problem.value=(e as Error).message}
  finally{pending.value=false;emit('pending',false)}
}
</script>

<template>
<main class="wrap versions">
  <button class="link" @click="emit('back')" :disabled="pending"><Icon name="back" :size="16"/>{{book.deleted?'ごみ箱':'作品一覧'}}に戻る</button>
  <h1>変更履歴</h1>
  <p class="version-caption"><strong>{{book.title}}</strong>　{{book.author}}　<span>ID {{shortId(book.id)}}</span></p>
  <p v-if="error" role="alert" class="alert">{{error}}</p>
  <div class="history-grid">
    <aside class="card version-list">
      <h2>保存した版 <small>{{num(entries.length)}} 件</small></h2>
      <div class="choices">
        <button v-for="entry in entries" :key="entry.version" :data-version="entry.version"
          class="version-choice" :aria-pressed="selected?.version===entry.version" @click="select(entry.version)">
          <b>第{{entry.version}}版</b><em v-if="book.version===entry.version">現在</em>
          <strong>{{entry.restoredFrom?'第'+entry.restoredFrom+'版から復元':labels[entry.action]}}</strong>
          <small>{{dateText(entry.updatedAt)}}</small>
        </button>
      </div>
      <p class="history-info">復元すると、新しい版として保存されます。これまでの履歴も残ります。</p>
    </aside>
    <section v-if="selected" class="card history-content" :aria-busy="loading">
      <div class="version-tools">
        <h2>第{{selected.version}}版<span v-if="selected.deleted">ごみ箱</span><span v-else-if="!comparing">現在</span></h2>
        <button v-if="comparing" type="button" class="btn green" :disabled="pending||loading||!!error" @click="problem='';dialog?.showModal()"><Icon name="undo" :size="17"/>この版を復元</button>
      </div>
      <section v-if="comparing" class="difference">
        <h3>現在の第{{book.version}}版との比較</h3>
        <p v-for="[name,oldValue,value] in fields" :key="name" class="metadata-diff">
          <b>{{name}}</b> {{oldValue}} <Icon name="arrow" :size="14"/> {{value}}
        </p>
        <template v-if="differences">
          <p class="diff-heading">本文で最初に違う箇所</p>
          <div class="diff-pair">
            <div v-for="(part,i) in differences" :key="i">
              <b>第{{i?book.version:selected.version}}版 · {{num(i?book.chars:selected.chars)}} 文字</b>
              <p>{{part.prefix}}<mark>{{part.focus}}</mark>{{part.suffix}}</p>
            </div>
          </div>
        </template>
        <p v-else>本文は現在の版と同じです。</p>
      </section>
      <p v-else-if="entries.length===1" class="difference">まだ変更はありません。次に保存すると、この版と比較できます。</p>
      <h3 class="history-title">{{selected.title}}</h3>
      <p class="history-byline">{{selected.author}}　{{num(selected.chars)}} 文字　{{num(selected.parts)}} 節</p>
      <p v-if="selected.sourceUrl" class="history-source">出典　{{selected.sourceUrl}}</p>
      <div :key="selected.version" class="history-body" tabindex="0" :aria-label="'第'+selected.version+'版の本文'">{{selected.body}}</div>
    </section>
    <p v-else-if="loading" role="status">履歴を読み込んでいます…</p>
  </div>
  <dialog ref="dialog" aria-labelledby="restore-title" @cancel="pending&&$event.preventDefault()">
    <h2 id="restore-title">第{{selected?.version}}版を復元しますか？</h2>
    <p>「{{selected?.title}}」の本文と作品情報を第{{book.version+1}}版として保存します。{{book.deleted?'作品一覧に戻り、再び検索できます。':''}}現在の第{{book.version}}版も履歴に残ります。</p>
    <p v-if="problem" class="alert" role="alert">{{problem}}</p>
    <div class="row">
      <button autofocus class="btn" :disabled="pending" @click="dialog?.close()">キャンセル</button>
      <button class="btn green" :disabled="pending" @click="restore">復元する</button>
    </div>
  </dialog>
</main>
</template>
