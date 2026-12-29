<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  shallowRef,
  useTemplateRef,
  nextTick,
} from 'vue'
import Icon from './Icon.vue'
import { crop, type Result } from '../lib/video'

const props = defineProps<{ result: Result; filename: string }>()
const emit = defineEmits<{ reset: [] }>()
const { width, height, blob } = props.result
const image = URL.createObjectURL(blob)
const top = shallowRef(0)
const bottom = shallowRef(0)
const trim = shallowRef(false)
const busy = shallowRef(false)
const error = shallowRef('')
const viewer = useTemplateRef<HTMLDivElement>('viewer')
const side = computed(() => (trim.value ? Math.round(width * 0.018) : 0))
const finalWidth = computed(() => width - side.value * 2)
const finalHeight = computed(() => height - top.value - bottom.value)
const downloadName = props.filename.replace(/\.[^.]+$/, '') + '-长图.png'
const supportsShare = !!navigator.canShare?.({
  files: [new File([blob], downloadName, { type: blob.type })],
})
onBeforeUnmount(() => URL.revokeObjectURL(image))

async function jump(end: boolean) {
  await nextTick()
  const view = viewer.value
  if (view) view.scrollTop = end ? view.scrollHeight : 0
}
function restore() {
  top.value = bottom.value = 0
  trim.value = false
  jump(false)
}
async function save(share: boolean) {
  busy.value = true
  error.value = ''
  try {
    const output =
      top.value || bottom.value || side.value
        ? await crop(image, top.value, bottom.value, side.value)
        : blob
    if (share) {
      await navigator.share({
        files: [new File([output], downloadName, { type: output.type })],
      })
    } else {
      const href = URL.createObjectURL(output)
      const a = document.createElement('a')
      a.href = href
      a.download = downloadName
      a.click()
      setTimeout(() => URL.revokeObjectURL(href), 30000)
    }
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError')) {
      error.value = share
        ? '无法分享，请直接下载 PNG。'
        : '保存失败，请检查浏览器的下载权限或可用内存。'
    }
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
          :max="height - bottom - 80"
          @input="jump(false)"
        /><output>{{ top }} px</output></label
      >
      <label
        >底部
        <input
          v-model.number="bottom"
          type="range"
          min="0"
          :max="height - top - 80"
          @input="jump(true)"
        /><output>{{ bottom }} px</output></label
      >
      <label
        ><input
          v-model="trim"
          type="checkbox"
          @change="jump(bottom > 0)"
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
