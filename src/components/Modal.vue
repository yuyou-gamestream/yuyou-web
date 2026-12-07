<template>
  <!-- 刻意不监听遮罩点击：表单填到一半误点外面就全丢了，只好走 × 或 Esc。 -->
  <!--
    Teleport 到 body 是必须的：页面容器上只要有 transform（main 的入场动画
    fadeUp、卡片的 hover 位移都会产生），position: fixed 的参照就不再是视口，
    而是那个容器 —— 遮罩会只盖住内容区，露出页面边缘。
  -->
  <Teleport to="body">
    <div v-if="open" class="modal-mask">
      <section class="modal">
        <header>
          <h2 style="margin: 0">{{ title }}</h2>
          <span class="spacer" style="flex: 1"></span>
          <button class="modal-x" aria-label="关闭" @click="emit('close')">×</button>
        </header>
        <div class="modal-body"><slot /></div>
        <footer v-if="$slots.footer"><slot name="footer" /></footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onUnmounted, watch } from 'vue'

const props = defineProps<{ open: boolean; title: string }>()
const emit = defineEmits<{ close: [] }>()

// 弹窗打开时它是最上面那层，Esc 该关的是它，而不是触发下面的快捷键。
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onKey)
    else window.removeEventListener('keydown', onKey)
  },
  { immediate: true },
)

onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>
