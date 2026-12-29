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
const justCropped = shallowRef(false)
const error = shallowRef('')

const activeEdge = shallowRef<'top' | 'bottom'>('top')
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

const currentValue = computed(() =>
  activeEdge.value === 'top' ? top.value : bottom.value
)
const currentMax = computed(() =>
  activeEdge.value === 'top' ? maxTop.value : maxBottom.value
)
const sliderPercent = computed(() =>
  currentMax.value > 0
    ? ((currentValue.value / currentMax.value) * 100).toFixed(2) + '%'
    : '0%'
)

const hasCrop = computed(
  () => top.value > 0 || bottom.value > 0 || side.value > 0
)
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

const STEP_PX = 10
let cropVersion = 0
let cropTimer: ReturnType<typeof setTimeout> | undefined
let toastTimer: ReturnType<typeof setTimeout> | undefined
let holdDelayTimer: ReturnType<typeof setTimeout> | undefined
let holdRepeatTimer: ReturnType<typeof setInterval> | undefined
let decodedRawImg: HTMLImageElement | undefined
let decodedRawSrc = ''

function clearHoldTimers() {
  if (holdDelayTimer !== undefined) {
    clearTimeout(holdDelayTimer)
    holdDelayTimer = undefined
  }
  if (holdRepeatTimer !== undefined) {
    clearInterval(holdRepeatTimer)
    holdRepeatTimer = undefined
  }
}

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
  justCropped.value = false
  clearHoldTimers()
  if (cropTimer !== undefined) {
    clearTimeout(cropTimer)
    cropTimer = undefined
  }
  if (toastTimer !== undefined) {
    clearTimeout(toastTimer)
    toastTimer = undefined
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
    activeEdge.value = 'top'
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

// Materialize the real cropped PNG right after adjusting so long-pressing the
// preview image always saves the cropped result.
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
  justCropped.value = false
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
      justCropped.value = true
      if (toastTimer !== undefined) clearTimeout(toastTimer)
      toastTimer = setTimeout(() => {
        justCropped.value = false
        toastTimer = undefined
      }, 2200)
    } catch {
      if (version === cropVersion) {
        error.value = '裁剪生成失败，请调小裁剪范围重试'
      }
    } finally {
      if (version === cropVersion) cropping.value = false
    }
  }, delay)
}

async function jump(end: boolean, smooth = false) {
  await nextTick()
  const view = viewer.value
  if (!view) return
  const target = end ? view.scrollHeight : 0
  if (smooth && typeof view.scrollTo === 'function') {
    view.scrollTo({ top: target, behavior: 'smooth' })
  } else {
    view.scrollTop = target
  }
}

function selectEdge(edge: 'top' | 'bottom') {
  activeEdge.value = edge
  jump(edge === 'bottom', true)
}

function setCurrentEdgeValue(next: number, applyDelay: number) {
  const clamped = Math.max(0, Math.min(currentMax.value, Math.round(next)))
  if (activeEdge.value === 'top') top.value = clamped
  else bottom.value = clamped
  error.value = ''
  if (croppedKey.value && croppedKey.value !== cropKey.value) {
    revokeCropped()
  }
  jump(activeEdge.value === 'bottom')
  scheduleApplyCrop(applyDelay)
}

function onSliderInput(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  setCurrentEdgeValue(value, 360)
}

function stepAdjust(delta: number) {
  setCurrentEdgeValue(currentValue.value + delta, 260)
}

function startHold(delta: number) {
  clearHoldTimers()
  stepAdjust(delta)
  holdDelayTimer = setTimeout(() => {
    holdRepeatTimer = setInterval(() => {
      const next = currentValue.value + delta
      if (next < 0 || next > currentMax.value) {
        clearHoldTimers()
        return
      }
      setCurrentEdgeValue(next, 260)
    }, 65)
  }, 320)
}

function stopHold() {
  if (holdDelayTimer !== undefined || holdRepeatTimer !== undefined) {
    clearHoldTimers()
    if (hasCrop.value) scheduleApplyCrop(100)
  }
}

function restore() {
  top.value = bottom.value = 0
  trim.value = false
  error.value = ''
  clearCropWork()
  jump(activeEdge.value === 'bottom', true)
}
</script>
<template>
  <main class="editor-page">
    <header class="editor-header">
      <div class="editor-header-inner">
        <button
          type="button"
          class="icon-btn"
          aria-label="返回重新选择"
          @click="emit('reset')"
        >
          <Icon name="back" />
        </button>
        <div class="editor-meta">
          <strong class="editor-dims">{{ finalWidth }} × {{ finalHeight }}</strong>
          <span class="editor-sub">{{ result.slices.length }} 段画面</span>
        </div>
        <button
          type="button"
          class="header-action"
          :disabled="!hasCrop"
          @click="restore"
        >
          还原
        </button>
      </div>
    </header>

    <div v-if="result.split" class="split-banner" role="status">
      <Icon name="alert" />
      <span>部分画面无法连续匹配，仅保留最长滚动段，请核对首尾</span>
    </div>

    <section class="canvas-stage">
      <div
        ref="viewer"
        class="preview-wrap"
        tabindex="0"
        aria-label="上下滚动查看长图"
      >
        <div
          class="preview-image"
          :style="{ aspectRatio: finalWidth + '/' + finalHeight }"
        >
          <img :src="displaySrc" alt="拼接后的长图预览" :style="imgStyle" />
        </div>
      </div>

      <div
        class="floating-pill"
        :class="{ error: !!error }"
        role="status"
        aria-live="polite"
      >
        <template v-if="error">
          <span>{{ error }}</span>
        </template>
        <template v-else-if="cropping">
          <span class="spinner" aria-hidden="true" />
          <span>正在更新裁剪图…</span>
        </template>
        <template v-else-if="justCropped">
          <Icon name="check" />
          <span>裁剪已生效 · 长按保存相册</span>
        </template>
        <template v-else>
          <span>长按图片即可保存到相册</span>
        </template>
      </div>
    </section>

    <section class="crop-dock" aria-label="裁剪控制">
      <div class="crop-dock-inner">
        <div class="dock-row-top">
          <div class="segmented" role="tablist" aria-label="裁剪位置">
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: activeEdge === 'top' }"
              :aria-selected="activeEdge === 'top'"
              @click="selectEdge('top')"
            >
              <span>顶部</span>
              <i v-if="top > 0" class="seg-dot" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="tab"
              class="seg-btn"
              :class="{ active: activeEdge === 'bottom' }"
              :aria-selected="activeEdge === 'bottom'"
              @click="selectEdge('bottom')"
            >
              <span>底部</span>
              <i v-if="bottom > 0" class="seg-dot" aria-hidden="true" />
            </button>
          </div>

          <label class="toggle-label">
            <span>去白边</span>
            <span class="toggle-switch">
              <input
                v-model="trim"
                type="checkbox"
                @change="scheduleApplyCrop(80)"
              />
              <span class="toggle-track" aria-hidden="true" />
            </span>
          </label>
        </div>

        <div class="dock-row-slider">
          <button
            type="button"
            class="step-btn"
            :aria-label="activeEdge === 'top' ? '减少顶部裁剪' : '减少底部裁剪'"
            :disabled="currentValue <= 0"
            @pointerdown.prevent="startHold(-STEP_PX)"
            @pointerup="stopHold"
            @pointerleave="stopHold"
            @pointercancel="stopHold"
            @keydown.enter.space.prevent="stepAdjust(-STEP_PX)"
          >
            <Icon name="minus" />
          </button>

          <div class="slider-wrap">
            <input
              type="range"
              class="crop-slider"
              :aria-label="activeEdge === 'top' ? '裁剪顶部像素' : '裁剪底部像素'"
              min="0"
              :max="currentMax"
              :value="currentValue"
              :style="{ '--pct': sliderPercent }"
              @input="onSliderInput"
              @change="scheduleApplyCrop(80)"
            />
          </div>

          <button
            type="button"
            class="step-btn"
            :aria-label="activeEdge === 'top' ? '增加顶部裁剪' : '增加底部裁剪'"
            :disabled="currentValue >= currentMax"
            @pointerdown.prevent="startHold(STEP_PX)"
            @pointerup="stopHold"
            @pointerleave="stopHold"
            @pointercancel="stopHold"
            @keydown.enter.space.prevent="stepAdjust(STEP_PX)"
          >
            <Icon name="plus" />
          </button>

          <output class="slider-readout">{{ currentValue }} px</output>
        </div>
      </div>
    </section>
  </main>
</template>
