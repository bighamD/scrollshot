<script setup lang="ts">
import { shallowRef, useTemplateRef } from 'vue'
import Icon from './Icon.vue'

defineProps<{
  processing: boolean
  progress: number
  name: string
  error: string
}>()
const emit = defineEmits<{ select: [file: File]; cancel: [] }>()
const input = useTemplateRef<HTMLInputElement>('picker')
const hovering = shallowRef(false)
function choose(files?: FileList | null) {
  hovering.value = false
  if (files?.[0]) emit('select', files[0])
  if (input.value) input.value.value = ''
}
</script>
<template>
  <section class="intro">
    <h1>录屏转长图</h1>
    <p>自动跳过转场动画，将连续滚动的内容拼成一张长图</p>
  </section>
  <section
    class="drop"
    :class="{ hovering }"
    @dragover.prevent="hovering = !processing"
    @dragleave.self="hovering = false"
    @drop.prevent="!processing && choose($event.dataTransfer?.files)"
  >
    <svg class="art" viewBox="0 0 320 162" fill="none" aria-hidden="true">
      <defs>
        <filter id="shadow" x="-50%" y="-30%" width="200%" height="190%">
          <feDropShadow
            dx="0"
            dy="6"
            stdDeviation="6"
            flood-color="#0c604f"
            flood-opacity=".13"
          />
        </filter>
        <linearGradient id="cover" x2="1" y2="1">
          <stop stop-color="#b5f1d8" />
          <stop offset="1" stop-color="#5fd3aa" />
        </linearGradient>
      </defs>
      <path stroke="#add8c8" stroke-dasharray="2 4" d="M14 125h292M34 36h249" />
      <g transform="rotate(-10 90 80)" filter="url(#shadow)">
        <rect
          x="40"
          y="42"
          width="100"
          height="80"
          rx="13"
          fill="#fff"
          stroke="#a1cabe"
        />
        <rect x="47" y="49" width="86" height="52" rx="8" fill="url(#cover)" />
        <path
          d="M47 93l22-21 19 15 15-10 30 16v4l-4 4H52l-5-5"
          fill="#51bf98"
        />
        <circle cx="89" cy="75" r="16" fill="#fff" />
        <path d="M85 67l12 8-12 8z" fill="#078468" />
        <path
          d="M52 111h75"
          stroke="#d0e3db"
          stroke-width="4"
          stroke-linecap="round"
        />
        <path
          d="M52 111h30"
          stroke="#0c9877"
          stroke-width="4"
          stroke-linecap="round"
        />
        <circle cx="82" cy="111" r="4" fill="#0c9877" />
      </g>
      <path
        d="M150 80h32m-8-8 8 8-8 8"
        stroke="#229978"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <g transform="rotate(7 230 79)" filter="url(#shadow)">
        <rect
          x="198"
          y="9"
          width="73"
          height="140"
          rx="10"
          fill="white"
          stroke="#91bfae"
        />
        <path
          d="M209 22h30"
          stroke="#0b8567"
          stroke-width="5"
          stroke-linecap="round"
        />
        <g
          v-for="i in 4"
          :key="i"
          :transform="'translate(206 ' + (31 + (i - 1) * 28) + ')'"
        >
          <rect
            width="20"
            height="20"
            rx="5"
            :fill="['#7cd8b9', '#ffce80', '#99c5f2', '#7cd8b9'][i - 1]"
          />
          <path
            d="M27 5h26"
            stroke="#819d96"
            stroke-width="4"
            stroke-linecap="round"
          />
          <path
            d="M27 13h17"
            stroke="#d4e3df"
            stroke-width="4"
            stroke-linecap="round"
          />
        </g>
      </g>
      <path
        d="M281 26q0 10-10 10 10 0 10 10 0-10 10-10-10 0-10-10M31 81q0 7-7 7 7 0 7 7 0-7 7-7-7 0-7-7"
        fill="#20b28b"
      />
      <path
        d="M60 18v12m-6-6h12m214 85v10m-5-5h10"
        stroke="#f0b553"
        stroke-width="3"
        stroke-linecap="round"
      />
    </svg>
    <div v-if="processing" class="process" role="status">
      <h2>
        {{
          progress <= 70
            ? '正在匹配滚动画面'
            : progress < 97
              ? '正在拼接长图'
              : '正在导出 PNG'
        }}
        · {{ progress }}%
      </h2>
      <progress :value="progress" max="100" />
      <p class="filename">{{ name }}</p>
      <button class="plain" @click="emit('cancel')">取消处理</button>
    </div>
    <template v-else>
      <input
        ref="picker"
        type="file"
        accept="video/*,.mov,.mp4"
        hidden
        @change="choose(input?.files)"
      />
      <button class="primary" @click="input?.click()">
        <Icon name="add" />选择录屏视频
      </button>
      <p class="hint"><span>或拖放视频到这里 · </span>MP4 / MOV，最长 60 秒</p>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
    </template>
  </section>
  <div class="steps">
    <div>
      <Icon name="video" />
      <div>
        <strong>录制屏幕</strong>
        <p>从上往下浏览，保持匀速</p>
      </div>
    </div>
    <div>
      <Icon name="scan" />
      <div>
        <strong>自动拼接</strong>
        <p>匹配重叠内容，跳过重复画面</p>
      </div>
    </div>
    <div>
      <Icon name="image" />
      <div>
        <strong>保存长图</strong>
        <p>裁剪多余部分，导出 PNG</p>
      </div>
    </div>
  </div>
</template>
