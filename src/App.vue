<script setup lang="ts">
import { useStitch } from './composables/useStitch'
import ImportPanel from './components/ImportPanel.vue'
import ResultPanel from './components/ResultPanel.vue'
import Icon from './components/Icon.vue'
const { processing, progress, name, error, result, start, reset } = useStitch()
</script>
<template>
  <div class="shell">
    <template v-if="!result">
      <header class="topbar">
        <div class="brand">
          <img width="35" height="35" src="/mark.svg" alt="" />ScrollShot
        </div>
        <div class="privacy"><Icon name="lock" /> 本地处理 · 视频不上传</div>
      </header>
      <main>
        <ImportPanel
          :processing
          :progress
          :name
          :error
          @select="start"
          @cancel="reset"
        />
      </main>
      <footer>适合订单列表、聊天记录和长网页</footer>
    </template>
    <ResultPanel v-else :result :filename="name" @reset="reset" />
  </div>
</template>
