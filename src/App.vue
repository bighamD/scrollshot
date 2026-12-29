<script setup lang="ts">
import { useStitch } from './composables/useStitch'
import ImportPanel from './components/ImportPanel.vue'
import ResultPanel from './components/ResultPanel.vue'
import Icon from './components/Icon.vue'

const { processing, progress, name, error, result, start, reset } = useStitch()
</script>
<template>
  <Transition name="fade" mode="out-in">
    <div v-if="!result" key="home" class="home-shell">
      <header class="topbar">
        <div class="brand">
          <img width="26" height="26" src="/icon-192.png" alt="" />
          <span>ScrollShot</span>
        </div>
        <div class="privacy-pill">
          <Icon name="lock" />
          <span>纯本地处理</span>
        </div>
      </header>
      <main class="home-main">
        <ImportPanel
          :processing
          :progress
          :name
          :error
          @select="start"
          @cancel="reset"
        />
      </main>
    </div>
    <ResultPanel v-else key="editor" :result :filename="name" @reset="reset" />
  </Transition>
</template>
