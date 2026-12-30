<script setup lang="ts">
import {ref,computed,reactive,watch,nextTick} from 'vue'
import {api,num,size,safeLink,shortId} from './api'
import type {Draft,Detail} from './types'
import {sectionLengths} from './sections'
import Icon from './Icon.vue'
import Reader from './Reader.vue'
const props=defineProps<{book:Detail|null; authors:string[]}>()
const emit=defineEmits<{back:[]; saved:[work:Detail]; dirty:[flag:boolean]; pending:[flag:boolean]}>()
const before:Draft={title:props.book?.title??'',body:props.book?.body??'',author:props.book?.author??'',sourceUrl:props.book?.sourceUrl??''}
const draft=reactive({...before})
const dirty=computed(()=>Object.keys(before).some(k=>draft[k as keyof Draft]!==before[k as keyof Draft]))
const preview=ref(false), busy=ref(false),error=ref('')
const file=ref<HTMLInputElement>()
const chars=computed(()=>size(draft.body))
const lengths=computed(()=>props.book&&props.book.body===draft.body ? props.book.lengths : sectionLengths(draft.body))
let scroll=0
watch(dirty,v=>emit('dirty',v),{flush:'sync'})
function warn(message:string){
  error.value=message
  window.scrollTo(0,0)
}
async function readFile(){
  const f=file.value?.files?.[0]
  if(!f)return
  file.value!.value=''
  if(f.size>16000000)return warn('テキストファイルは16MB以内にしてください。')
  if(draft.body&&!confirm('編集中の本文をファイルの内容で置き換えますか？'))return
  try{
    const text=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer()).replace(/\r\n?/g,'\n')
    if(!text.trim()||text.includes('\0')||size(text)>4000000)return warn('1〜400万文字のテキストを選択してください。')
    if(!draft.title)draft.title=f.name.replace(/\.txt$/i,'')
    draft.body=text
    error.value=''
  } catch{warn('UTF-8のテキストファイルを選んでください。')}
}
function check(){
  if(!draft.title.trim()||!draft.author.trim()||!draft.body.trim())return '作品名、著者名、本文を入力してください。'
  if(draft.sourceUrl.trim() && !safeLink(draft.sourceUrl.trim()))return '出典には http または https から始まるURLを入力してください。'
  if(chars.value>4000000)return '本文は400万文字までです。'
  return ''
}
function showPreview(){
  const invalid=check()
  if(invalid)return warn(invalid)
  error.value=''
  scroll=window.scrollY
  preview.value=true
  window.scrollTo(0,0)
}
async function returnToForm(){
  preview.value=false
  await nextTick()
  window.scrollTo(0,scroll)
}
async function save(){
  if(busy.value)return
  const invalid=check()
  if(invalid)return warn(invalid)
  error.value=''
  busy.value=true
  emit('pending',true)
  try{
    const result=await api.save({...draft,sourceUrl:draft.sourceUrl.trim()},props.book)
    emit('dirty',false)
    emit('saved',result)
  }catch(e){warn((e as Error).message)}
  finally{busy.value=false;emit('pending',false)}
}
</script>
<template>
<Reader v-if="preview" :book="{...draft,lengths}" :unsaved="dirty" back="編集に戻る" @back="returnToForm"/>
<main v-show="!preview" class="wrap editor">
  <button class="link" @click="emit('back')" :disabled="busy"><Icon name="back" :size="17"/>作品一覧に戻る</button>
  <form @submit.prevent="save" novalidate>
    <div class="editor-title">
      <div><h1>{{ book?'作品を編集':'作品を追加' }}</h1><small v-if="dirty" class="dirty">未保存</small></div>
      <div class="row">
        <button type="button" class="btn" :disabled="busy" @click="showPreview"><Icon name="eye"/>プレビュー</button>
        <button class="btn green" type="submit" :disabled="busy||(!dirty&&!!book)"><Icon name="check"/>{{ busy?'保存中…':'保存する' }}</button>
      </div>
    </div>
    <p class="alert" role="alert" v-if="error">{{ error }}</p>
    <div class="workspace">
      <section class="card form-info">
        <h2><Icon name="book" :size="21"/>作品情報</h2>
        <label for="title">作品名 <span>必須</span></label>
        <input id="title" v-model="draft.title" required :disabled="busy" placeholder="作品名を入力" autocomplete="off">
        <label for="author">著者名 <span>必須</span></label>
        <input id="author" v-model="draft.author" required :disabled="busy" list="writers" placeholder="選択または入力" autocomplete="off">
        <datalist id="writers"><option v-for="a in authors" :key="a" :value="a"/></datalist>
        <label for="sourceUrl">出典URL <span class="optional">任意</span></label>
        <input id="sourceUrl" v-model="draft.sourceUrl" :disabled="busy" type="url" placeholder="https://" autocomplete="off">
        <div class="work-meta" v-if="book">
          <p>作品ID<strong :title="book.id">{{ shortId(book.id) }}</strong></p>
          <p>登録元<strong>{{ book.original?'青空文庫':'このPC' }}</strong></p>
        </div>
        <div class="note"><Icon name="lock" :size="17"/><div><b>このPCにのみ保存</b><p>公開サイトの内容は変わりません。</p></div></div>
      </section>
      <section class="card manuscript">
        <div class="topline"><h2><Icon name="edit" :size="19"/><label for="body">本文</label></h2>
          <input ref="file" type="file" accept=".txt,text/plain" hidden @change="readFile">
          <button type="button" class="link" :disabled="busy" @click="file?.click()"><Icon name="upload" :size="16"/>テキストを読み込む</button>
        </div>
        <textarea id="body" v-model="draft.body" :disabled="busy" required spellcheck="false" placeholder="本文を入力、またはUTF-8のテキストファイルを読み込んでください。"></textarea>
        <p class="counter"><span>本文の変更時に自動で節分け</span><strong>{{ num(chars) }} 文字</strong><span>{{ num(lengths.length) }} 節</span></p>
      </section>
    </div>
  </form>
</main>
</template>
