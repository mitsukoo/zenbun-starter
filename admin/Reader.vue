<script setup lang="ts">
import {computed, ref, onMounted, nextTick} from 'vue'
import {num,safeLink} from './api'
import type {Draft} from './types'
import Marked from './Marked.vue'
import Icon from './Icon.vue'
const props=defineProps<{book:Draft & {lengths:number[]}; terms?:string[]; back:string; unsaved?:boolean}>()
defineEmits<{back:[]}>()
const section=ref(1)
const parts=computed(()=>{
  const text=props.book.body, chunks:string[]=[]
  let start=0,at=0
  for(const len of props.book.lengths){
    for(let i=0;i<len;i++)at+=text.codePointAt(at)!>65535?2:1
    chunks.push(text.slice(start,at))
    start=at
  }
  return chunks
})
const current=computed(()=>parts.value[section.value-1]||'')
const url=computed(()=>safeLink(props.book.sourceUrl))
const sectionsWithMatches=computed(()=>parts.value.flatMap((s,i)=>props.terms?.some(t=>s.includes(t))?[i+1]:[]))
function jump(n:number){
  section.value=Math.max(1,Math.min(n||1,parts.value.length))
  window.scrollTo(0,0)
}
onMounted(async()=>{
  if(props.terms?.length) {
    const n=parts.value.findIndex(p=>p.includes(props.terms![0]))
    if(n!==-1)jump(n+1)
    // A phrase can also cross a cut in the original work.
    else if(props.book.body.includes(props.terms[0])){
      let point=props.book.body.indexOf(props.terms[0])
      for(const [i,s] of parts.value.entries()){
        if(point<s.length){jump(i+1);break}
        point-=s.length
      }
    }
    await nextTick()
    const hit=document.querySelector('#text mark')
    if(hit&&hit.getBoundingClientRect().top>innerHeight-80)hit.scrollIntoView({block:'center'})
  }
})
</script>
<template>
<div class="reader">
  <div class="reader-tools">
    <button class="link" @click="$emit('back')"><Icon name="back"/>{{ back }}</button>
    <span class="preview-tag"><Icon name="eye" :size="16"/>{{ unsaved?'保存前のプレビュー':'ローカルプレビュー' }}</span>
  </div>
  <article class="paper">
    <div class="book-heading">
      <div class="eyebrow">{{ url?.startsWith('https://www.aozora.gr.jp/')?'青空文庫より':'収蔵作品' }}　／　{{ num(book.lengths[section-1]||0) }} 字</div>
      <h1>{{ book.title || '無題' }}</h1>
      <p>{{ book.author || '著者未入力' }}</p>
    </div>
    <div class="reading-progress">
      <span>第 {{ num(section) }} 節　/　{{ num(parts.length) }} 節</span>
      <progress aria-label="作品内の位置" :value="section" :max="parts.length"></progress>
      <label v-if="parts.length>1" class="jump"><select aria-label="節を選択" :value="section" @change="jump(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="i in parts.length" :key="i" :value="i">第 {{ i }} 節</option>
      </select><Icon name="down" :size="14"/></label>
    </div>
    <div v-if="terms?.length" class="matches">
      <span>検索語　{{ terms.join(' ・ ') }}</span>
      <button v-if="sectionsWithMatches.length>1" class="link" @click="jump(sectionsWithMatches.find(n=>n>section)??sectionsWithMatches[0])">次の一致節へ<Icon name="next" :size="14"/></button>
    </div>
    <div id="text"><p v-for="(line,i) in current.split('\n')" :key="i"><Marked :text="line" :terms="terms"/></p></div>
    <nav class="reader-nav" aria-label="節を移動">
      <button :disabled="section===1" @click="jump(section-1)"><Icon name="prev"/>前の節</button>
      <button class="link" @click="$emit('back')">{{ back }}</button>
      <button :disabled="section>=parts.length" @click="jump(section+1)">次の節<Icon name="next"/></button>
    </nav>
    <a v-if="url" class="source" :href="url" rel="noopener noreferrer" target="_blank">出典を開く <Icon name="external" :size="14"/></a>
  </article>
</div>
</template>
