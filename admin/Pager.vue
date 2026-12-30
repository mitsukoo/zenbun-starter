<script setup lang="ts">
import {computed} from 'vue'
import Icon from './Icon.vue'
const props=defineProps<{page:number; max:number}>()
defineEmits<{go:[p:number]}>()
const pages=computed(()=>Array.from(new Set([1,props.page-1,props.page,props.page+1,props.max])).filter(n=>n>0&&n<=props.max))
</script>
<template>
<nav v-if="max>1" class="pager" aria-label="ページ切り替え">
  <button :disabled="page===1" aria-label="前のページ" @click="$emit('go',page-1)"><Icon name="prev" :size="16"/></button>
  <template v-for="(n,i) in pages" :key="n">
    <span v-if="i && n>pages[i-1]+1">…</span>
    <button :aria-current="n===page?'page':undefined" @click="$emit('go',n)">{{ n }}</button>
  </template>
  <button :disabled="page===max" aria-label="次のページ" @click="$emit('go',page+1)"><Icon name="next" :size="16"/></button>
</nav>
</template>
