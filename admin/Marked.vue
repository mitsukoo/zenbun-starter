<script setup lang="ts">
import { computed } from 'vue'
const props=defineProps<{text:string; terms?:string[]}>()
const pieces=computed(()=>{
  const terms=props.terms?.filter(Boolean).sort((a,b)=>b.length-a.length)
  if(!terms?.length) return [props.text]
  // Split literal text instead of accepting any HTML in the original or the query.
  const pattern=terms.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')
  return props.text.split(new RegExp('('+pattern+')','gu'))
})
</script>
<template><template v-for="(s,i) in pieces" :key="i"><mark v-if="i%2">{{ s }}</mark><template v-else>{{ s }}</template></template></template>
