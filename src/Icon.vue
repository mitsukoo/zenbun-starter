<script setup lang="ts">
const icons={
  chart:'M4 3v17h17 M9 15V9m5 6V5m5 10v-4',
  down:'M6 9l6 6 6-6',
  right:'M5 12h14m-6-6 6 6-6 6',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
  pin:'M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  book:'M12 6c-3-2-6-2.5-10-1v14c4-1.5 7-1 10 1 3-2 6-2.5 10-1V5c-4-1.5-7-1-10 1v14',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9.1 9a3 3 0 1 1 4.4 2.7c-1.5.8-1.5 1.1-1.5 2.3M12 17h.01',
  close:'m5 5 14 14M5 19 19 5',
  list:'M3 5h2m4 0h12M3 12h2m4 0h12M3 19h2m4 0h12',
  tag:'M3 4h8l10 10-7 7L3 10zM7 7h.01'
}
defineProps<{name:keyof typeof icons}>()
</script>
<template><svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="icons[name]"/></svg></template>
