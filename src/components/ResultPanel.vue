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
const image = shallowRef('')

const top = shallowRef(0)
const bottom = shallowRef(0)
const trim = shallowRef(false)
const busy = shallowRef(false)
const error = shallowRef('')
const viewer = useTemplateRef<HTMLDivElement>('viewer')
const previewImg = useTemplateRef<HTMLImageElement>('previewImg')

const side = computed(() => (trim.value ? Math.round(width.value * 0.018) : 0))
const finalWidth = computed(() => Math.max(1, width.value - side.value * 2))
const finalHeight = computed(() =>
  Math.max(1, height.value - top.value - bottom.value)
)
const maxTop = computed(() => Math.max(0, height.value - bottom.value - 80))
const maxBottom = computed(() => Math.max(0, height.value - top.value - 80))
const hasCrop = computed(() => top.value > 0 || bottom.value > 0 || side.value > 0)
const cropKey = computed(() => `${top.value}:${bottom.value}:${side.value}`)
const downloadName = computed(
  () => (props.filename.replace(/\.[^.]+$/, '') || 'scrollshot') + '-长图.png'
)

const supportsShare = (() => {
  try {
    return !!navigator.canShare?.({
      files: [new File([''], 'preview.png', { type: 'image/png' })],
    })
  } catch {
    return false
  }
})()

let cachedCrop: { key: string; blob: Blob } | undefined
let cropVersion = 0
let prebakeTimer: ReturnType<typeof setTimeout> | undefined

function clearCropCache() {
  cropVersion++
  cachedCrop = undefined
  if (prebakeTimer !== undefined) {
    clearTimeout(prebakeTimer)
    prebakeTimer = undefined
  }
}

watch(
  () => props.result.blob,
  (blob, _prev, onCleanup) => {
    const url = URL.createObjectURL(blob)
    image.value = url
    top.value = 0
    bottom.value = 0
    trim.value = false
    error.value = ''
    clearCropCache()
    onCleanup(() => URL.revokeObjectURL(url))
  },
  { immediate: true }
)

onBeforeUnmount(clearCropCache)

async function buildCroppedBlob() {
  const key = cropKey.value
  if (cachedCrop?.key === key) return cachedCrop.blob
  const version = ++cropVersion
  const source = previewImg.value ?? image.value
  const output = await crop(source, top.value, bottom.value, side.value)
  if (version === cropVersion && cropKey.value === key) {
    cachedCrop = { key, blob: output }
  }
  return output
}

// Pre-encode cropped PNG shortly after the user releases a slider so clicking
// "Share" can invoke navigator.share() synchronously within the user gesture.
function schedulePrebake() {
  if (prebakeTimer !== undefined) {
    clearTimeout(prebakeTimer)
    prebakeTimer = undefined
  }
  if (!supportsShare || !hasCrop.value) {
    cachedCrop = undefined
    return
  }
  const key = cropKey.value
  if (cachedCrop?.key === key) return
  prebakeTimer = setTimeout(() => {
    prebakeTimer = undefined
    if (cropKey.value !== key || busy.value) return
    buildCroppedBlob().catch(() => {
      // Ignore background prebake failure; explicit save/share will surface errors.
    })
  }, 350)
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
  clearCropCache()
  jump(false)
}

async function save(share: boolean) {
  busy.value = true
  error.value = ''
  const hadSyncOutput =
    !hasCrop.value || cachedCrop?.key === cropKey.value
  try {
    const output = !hasCrop.value
      ? props.result.blob
      : cachedCrop?.key === cropKey.value
        ? cachedCrop.blob
        : await buildCroppedBlob()

    if (share) {
      await navigator.share({
        files: [
          new File([output], downloadName.value, {
            type: output.type || 'image/png',
          }),
        ],
      })
    } else {
      const href = URL.createObjectURL(output)
      const a = document.createElement('a')
      a.href = href
      a.download = downloadName.value
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(href), 30000)
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return
    if (
      share &&
      !hadSyncOutput &&
      err instanceof DOMException &&
      err.name === 'NotAllowedError'
    ) {
      error.value = '裁剪图已准备好，请再点一次「分享」。'
      return
    }
    error.value = share
      ? '无法分享，请直接下载 PNG。'
      : '保存失败，请检查浏览器的下载权限或可用内存。'
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <main class="result-page">
    <header class="result-head">
      <button
        class="back"
        aria-label="返回导入"
        :disabled="busy"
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
            ref="previewImg"
            :src="image"
            alt="拼接后的长图预览"
            :style="{
              width: (width / finalWidth) * 100 + '%',
              left: (-side / finalWidth) * 100 + '%',
              top: (-top / finalHeight) * 100 + '%',
            }"
          />
        </div>
      </div>
      <div class="result-info">
        <strong>{{ finalWidth }} × {{ finalHeight }} px</strong>
        <span>{{ result.slices.length }} 段画面 · 上下滚动查看</span>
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
          @input="jump(false)"
          @change="schedulePrebake"
        /><output>{{ top }} px</output></label
      >
      <label
        >底部
        <input
          v-model.number="bottom"
          type="range"
          min="0"
          :max="maxBottom"
          @input="jump(true)"
          @change="schedulePrebake"
        /><output>{{ bottom }} px</output></label
      >
      <label
        ><input
          v-model="trim"
          type="checkbox"
          @change="schedulePrebake"
        />裁去两侧窄边，隐藏滚动条</label
      >
    </section>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <div class="actions">
      <button class="primary large" :disabled="busy" @click="save(false)">
        <Icon name="save" /> 下载 PNG
      </button>
      <button
        v-if="supportsShare"
        class="secondary large"
        :disabled="busy"
        @click="save(true)"
      >
        <Icon name="share" /> 分享
      </button>
    </div>
  </main>
</template>
