<script setup lang="ts">
import { computed, shallowRef, useTemplateRef } from 'vue'
import Icon from './Icon.vue'

const props = defineProps<{
  processing: boolean
  progress: number
  name: string
  error: string
}>()
const emit = defineEmits<{ select: [file: File]; cancel: [] }>()

const input = useTemplateRef<HTMLInputElement>('picker')
const hovering = shallowRef(false)
let dragDepth = 0

const stages = ['解析画面', '拼接长图', '生成成品'] as const
const activeStage = computed(() =>
  props.progress <= 70 ? 0 : props.progress < 97 ? 1 : 2
)

function choose(files?: FileList | null) {
  dragDepth = 0
  hovering.value = false
  if (files?.[0]) emit('select', files[0])
  if (input.value) input.value.value = ''
}

function onDragEnter() {
  if (props.processing) return
  dragDepth++
  hovering.value = true
}

function onDragLeave() {
  dragDepth = Math.max(0, dragDepth - 1)
  if (dragDepth === 0) hovering.value = false
}
</script>
<template>
  <section
    class="import-card"
    :class="{ hovering }"
    @dragenter.prevent="onDragEnter"
    @dragover.prevent="hovering = !processing"
    @dragleave.prevent="onDragLeave"
    @drop.prevent="!processing && choose($event.dataTransfer?.files)"
  >
    <div v-if="processing" class="process-box" role="status" aria-live="polite">
      <div class="stage-pills">
        <span
          v-for="(label, idx) in stages"
          :key="label"
          class="stage-pill"
          :class="{
            active: idx === activeStage,
            done: idx < activeStage,
          }"
        >
          <Icon v-if="idx < activeStage" name="check" />
          <span v-else-if="idx === activeStage" class="stage-dot" />
          {{ label }}
        </span>
      </div>
      <p class="progress-number">{{ progress }}%</p>
      <div
        class="progress-track"
        role="progressbar"
        :aria-valuenow="progress"
        aria-valuemin="0"
        aria-valuemax="100"
      >
        <div class="progress-fill" :style="{ width: progress + '%' }" />
      </div>
      <p class="process-filename">{{ name }}</p>
      <button type="button" class="cancel-btn" @click="emit('cancel')">
        取消处理
      </button>
    </div>

    <template v-else>
      <div class="app-emblem" aria-hidden="true">
        <img width="56" height="56" src="/icon-192.png" alt="" />
      </div>
      <h1 class="import-title">录屏转长图</h1>
      <p class="import-subtitle">自动对齐重叠画面，跳过转场与重复帧</p>
      <input
        ref="picker"
        type="file"
        accept="video/*,.mov,.mp4"
        hidden
        @change="choose(input?.files)"
      />
      <button type="button" class="primary-btn" @click="input?.click()">
        <Icon name="upload" />
        <span>选择录屏视频</span>
      </button>
      <p class="import-meta">
        <span class="desktop-hint">支持拖放视频 · </span>MP4 / MOV · 0.4～60 秒
      </p>
      <p v-if="error" class="alert-box" role="alert">
        <Icon name="alert" />
        <span>{{ error }}</span>
      </p>
    </template>
  </section>

  <div v-if="!processing" class="tips-card" aria-label="录制建议">
    <span class="tip-item"><i class="tip-dot" />单向匀速下滑</span>
    <span class="tip-item"><i class="tip-dot" />首尾各停半秒</span>
    <span class="tip-item"><i class="tip-dot" />离线本地处理</span>
  </div>
</template>
