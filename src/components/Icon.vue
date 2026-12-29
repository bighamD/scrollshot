<script setup lang="ts">
const paths = {
  book: 'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-4-2-10 1v14',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 15v2',
  add: 'M5 12h14M12 5v14',
  close: 'M6 6l12 12M6 18 18 6',
  video: 'M3 5h12v14H3z M15 10l6-4v12l-6-4',
  scan: 'M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5M2 12h20',
  image: 'M3 3h18v18H3z M3 17l5-5 4 4 4-6 5 7M8 8h.1',
  save: 'M12 3v12m-5-5 5 5 5-5 M4 15v6h16v-6',
  share: 'M12 15V2m-5 5 5-5 5 5M6 10H3v12h18V10h-3',
  back: 'M20 12H4m7-7-7 7 7 7',
  cut: 'M6 2v16h16M2 6h16v16',
  check: 'M4 12l5 5L20 6',
}
defineProps<{ name: keyof typeof paths }>()
</script>
<template>
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="1.8"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
