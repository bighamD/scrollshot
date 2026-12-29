<script setup lang="ts">
const paths = {
  lock: 'M6 11h12v9a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-9zm3 0V7.5a3 3 0 0 1 6 0V11',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 17v1a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3v-1',
  back: 'M15 19l-7-7 7-7',
  check: 'M5 13l4 4L19 7',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  alert: 'M12 9v4m0 4h.01M10.3 4.8l-7.2 12.5A2 2 0 0 0 4.8 20h14.4a2 2 0 0 0 1.7-2.7L13.7 4.8a2 2 0 0 0-3.4 0z',
  reset: 'M4 12a8 8 0 1 0 2.3-5.6L4 8.7M4 4v4.7h4.7',
}
defineProps<{ name: keyof typeof paths }>()
</script>
<template>
  <svg
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="2"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
