<script setup lang="ts">
defineProps<{name:string,size?:number}>()
const paths:Record<string,string>={
  history:'M3 4v6h6M3.4 10A9 9 0 1 1 4 17M12 7v5l3 2',
  layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  library:'M3 4v16M7 4v16M11 6v14M14 5l4-1 4 15-4 1z',
  book:'M12 6C9 4 6 4 2 4v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2v15',
  people:'M14 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1M12 7.5a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM16 4a4 4 0 0 1 0 7.5M17 14q5 1 5 6',
  trash:'M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7',
  screen:'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2zM12 17v4m-5 0h10',
  add:'M12 4v16M4 12h16',
  arrow:'M5 12h14M13 6l6 6-6 6',
  back:'M20 12H4m6-6-6 6 6 6',
  next:'M9 5l7 7-7 7',
  prev:'M15 5l-7 7 7 7',
  down:'M6 9l6 6 6-6',
  close:'M6 6l12 12M6 18 18 6',
  check:'M4 12l5 5L20 6',
  eye:'M2 12q10-15 20 0Q12 27 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  edit:'M16 4l4 4m-16 8L17 3q1-1 2 0l2 2q1 1 0 2L8 20l-5 1zM13 21h8',
  search:'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  external:'M13 4h7v7M20 4 9 15M18 14v5q0 1-1 1H5q-1 0-1-1V7q0-1 1-1h5',
  sort:'M7 20V4L3 8m4-4 4 4m6-4v16l4-4m-4 4-4-4',
  person:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-1q0-6 8-6t8 6v1',
  folder:'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  undo:'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  upload:'M4 16v4h16v-4M12 15V3M7 8l5-5 5 5',
  file:'M5 3h9l5 5v13H5zM14 3v5h5M8 12h8M8 16h6',
  lock:'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 5v2',
  info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.4',
}
</script>
<template>
<svg class="ico" aria-hidden="true" :width="size||18" :height="size||18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
  <path :d="paths[name]"/>
</svg>
</template>
