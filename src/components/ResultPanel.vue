<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import Icon from './Icon.vue'
import { crop, type Result } from '../lib/video'

const props = defineProps<{ result: Result; filename: string }>()
const emit = defineEmits<{ reset: [] }>()

const width = computed(() => props.result.width)
const height = computed(() => props.result.height)
const rawUrl = shallowRef('')
const croppedUrl = shallowRef('')
const croppedKey = shallowRef('')
const cropping = shallowRef(false)
const error = shallowRef('')

const top = shallowRef(0)
const bottom = shallowRef(0)
const trim = shallowRef(false)
const viewer = useTemplateRef<HTMLDivElement>('viewer')

const side = computed(() => (trim.value ? Math.round(width.value * 0.018) : 0))
const finalWidth = computed(() => Math.max(1, width.value - side.value * 2))
const finalHeight = computed(() =>
  Math.max(1, height.value - top.value - bottom.value)
)
const maxTop = computed(() => Math.max(0, height.value - bottom.value - 80))
const maxBottom = computed(() => Math.max(0, height.value - top.value - 80))
const hasCrop = computed(() => top.value > 0 || bottom.value > 0 || side.value > 0)
const cropKey = computed(() => `${top.value}:${bottom.value}:${side.value}`)
const showingCropped = computed(
  () => hasCrop.value && !!croppedUrl.value && croppedKey.value === cropKey.value
)
const displaySrc = computed(() =>
  showingCropped.value ? croppedUrl.value : rawUrl.value
)
const imgStyle = computed(() =>
  showingCropped.value
    ? { width: '100%', left: '0%', top: '0%' }
    : {
        width: (width.value / finalWidth.value) * 100 + '%',
        left: (-side.value / finalWidth.value) * 100 + '%',
        top: (-top.value / finalHeight.value) * 100 + '%',
      }
)

let cropVersion = 0
let cropTimer: ReturnType<typeof setTimeout> | undefined
let decodedRawImg: HTMLImageElement | undefined
let decodedRawSrc = ''

function revokeCropped() {
  if (croppedUrl.value) {
    URL.revokeObjectURL(croppedUrl.value)
    croppedUrl.value = ''
  }
  croppedKey.value = ''
}

function clearCropWork() {
  cropVersion++
  cropping.value = false
  if (cropTimer !== undefined) {
    clearTimeout(cropTimer)
    cropTimer = undefined
  }
  revokeCropped()
}

async function getRawImage(): Promise<HTMLImageElement | string> {
  const src = rawUrl.value
  if (
    decodedRawImg &&
    decodedRawSrc === src &&
    decodedRawImg.complete &&
    decodedRawImg.naturalWidth > 0
  ) {
    return decodedRawImg
  }
  const img = new Image()
  img.src = src
  await img.decode()
  if (rawUrl.value === src) {
    decodedRawImg = img
    decodedRawSrc = src
  }
  return img
}

watch(
  () => props.result.blob,
  (blob, _prev, onCleanup) => {
    const url = URL.createObjectURL(blob)
    rawUrl.value = url
    decodedRawImg = undefined
    decodedRawSrc = ''
    top.value = 0
    bottom.value = 0
    trim.value = false
    error.value = ''
    clearCropWork()
    onCleanup(() => {
      clearCropWork()
      decodedRawImg = undefined
      decodedRawSrc = ''
      URL.revokeObjectURL(url)
    })
  },
  { immediate: true }
)

onBeforeUnmount(clearCropWork)

// Materialize the real cropped PNG right after the user finishes adjusting
// sliders so long-pressing the preview image always saves the cropped result.
function scheduleApplyCrop(delay = 220) {
  if (cropTimer !== undefined) {
    clearTimeout(cropTimer)
    cropTimer = undefined
  }
  error.value = ''
  if (!hasCrop.value) {
    clearCropWork()
    return
  }
  const key = cropKey.value
  if (croppedKey.value === key && croppedUrl.value) return
  const version = ++cropVersion
  cropping.value = true
  cropTimer = setTimeout(async () => {
    cropTimer = undefined
    try {
      const source = await getRawImage()
      if (version !== cropVersion) return
      const blob = await crop(source, top.value, bottom.value, side.value)
      if (version !== cropVersion) return
      const nextUrl = URL.createObjectURL(blob)
      revokeCropped()
      croppedUrl.value = nextUrl
      croppedKey.value = key
    } catch {
      if (version === cropVersion) {
        error.value = '裁剪生成失败，请调小裁剪范围或重新尝试。'
      }
    } finally {
      if (version === cropVersion) cropping.value = false
    }
  }, delay)
}

function onSliderInput(end: boolean) {
  error.value = ''
  if (croppedKey.value && croppedKey.value !== cropKey.value) {
    revokeCropped()
  }
  jump(end)
  scheduleApplyCrop(380)
}

async function jump(end: boolean) {
  await nextTick()
  const view = viewer.value
  if (view) view.scrollTop = end ? view.scrollHeight : 0
}

function restore() {
  top.value = bottom.value = 0
  trim.value = false
  error.value = ''
  clearCropWork()
  jump(false)
}
</script>
<template>
  <main class="result-page">
    <header class="result-head">
      <button
        class="back"
        aria-label="返回导入"
        @click="emit('reset')"
      >
        <Icon name="back" />
      </button>
      <h1>长图预览</h1>
      <span class="badge"><Icon name="check" /> 已拼接</span>
    </header>
    <section class="result-card">
      <div
        class="preview-wrap"
        ref="viewer"
        tabindex="0"
        aria-label="上下滚动查看长图"
      >
        <div
          class="preview-image"
          :style="{ aspectRatio: finalWidth + '/' + finalHeight }"
        >
          <img
            :src="displaySrc"
            alt="拼接后的长图预览"
            :style="imgStyle"
          />
        </div>
      </div>
      <div class="result-info">
        <strong>{{ finalWidth }} × {{ finalHeight }} px</strong>
        <span>
          {{
            cropping
              ? '正在生成裁剪图…'
              : `${result.slices.length} 段画面 · 长按图片保存相册`
          }}
        </span>
        <span v-if="result.split" class="warn"
          >部分画面无法连续匹配，仅保留最长滚动段，请核对首尾。</span
        >
      </div>
    </section>
    <section class="crop-card">
      <div class="section-title">
        <h2>裁剪长图</h2>
        <button class="plain" @click="restore">恢复原图</button>
      </div>
      <label
        >顶部
        <input
          v-model.number="top"
          type="range"
          min="0"
          :max="maxTop"
          @input="onSliderInput(false)"
          @change="scheduleApplyCrop(80)"
        /><output>{{ top }} px</output></label
      >
      <label
        >底部
        <input
          v-model.number="bottom"
          type="range"
          min="0"
          :max="maxBottom"
          @input="onSliderInput(true)"
          @change="scheduleApplyCrop(80)"
        /><output>{{ bottom }} px</output></label
      >
      <label
        ><input
          v-model="trim"
          type="checkbox"
          @change="scheduleApplyCrop(80)"
        />裁去两侧窄边，隐藏滚动条</label
      >
    </section>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </main>
</template>
