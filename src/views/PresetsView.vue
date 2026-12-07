<template>
  <div class="stack">
    <div class="row">
      <h1 style="margin: 0">预设</h1>
      <span class="spacer" style="flex: 1"></span>
      <button @click="openCreate">新建预设</button>
    </div>

    <p v-if="error" class="error">{{ error }}</p>

    <article v-for="preset in presets" :key="preset.id" class="card stack">
      <div class="row">
        <strong>{{ preset.name }}</strong>
        <span class="spacer" style="flex: 1"></span>
        <button class="ghost" @click="openEdit(preset)">编辑</button>
        <button class="danger" @click="askRemove(preset)">删除</button>
      </div>
      <div class="muted mono">{{ summary(preset) }}</div>
    </article>

    <Modal :open="dialog" :title="form.id ? '编辑预设' : '新建预设'" @close="dialog = false">
      <div>
        <label for="p-name">名字</label>
        <input id="p-name" v-model.trim="form.name" placeholder="例如：家里 1080p60" />
      </div>

      <div class="row" style="gap: 12px; flex-wrap: wrap; align-items: flex-end">
        <div style="width: 140px">
          <label for="p-codec">编码器</label>
          <select id="p-codec" v-model="form.codec">
            <option value="">自动</option>
            <option value="h264">H.264</option>
            <option value="hevc">HEVC</option>
            <option value="av1">AV1</option>
          </select>
        </div>
        <div style="width: 130px">
          <label for="p-height">分辨率</label>
          <select id="p-height" v-model.number="form.height">
            <option :value="0">原生</option>
            <option :value="2160">2160p</option>
            <option :value="1440">1440p</option>
            <option :value="1080">1080p</option>
            <option :value="720">720p</option>
          </select>
        </div>
        <div style="width: 130px">
          <label for="p-fps">帧率</label>
          <select id="p-fps" v-model.number="form.fps">
            <option :value="0">跟随屏幕</option>
            <option :value="30">30</option>
            <option :value="60">60</option>
            <option :value="90">90</option>
            <option :value="120">120</option>
            <option :value="144">144</option>
            <option :value="240">240</option>
          </select>
        </div>
        <div style="width: 140px">
          <label for="p-bitrate">码率 (kbps)</label>
          <input id="p-bitrate" v-model.number="form.bitrateKbps" type="number" min="1000" max="150000" step="1000" />
        </div>
      </div>

      <div class="row" style="gap: 12px; flex-wrap: wrap; align-items: flex-end">
        <div style="width: 120px">
          <label for="p-hdr">HDR</label>
          <select id="p-hdr" v-model="form.hdr">
            <option :value="false">关闭</option>
            <option :value="true">开启</option>
          </select>
        </div>
      </div>

      <div>
        <label for="p-start">启动命令（可选）</label>
        <input id="p-start" v-model.trim="form.startCommand" class="mono" />
      </div>

      <div>
        <label for="p-stop">结束命令（可选）</label>
        <input id="p-stop" v-model.trim="form.stopCommand" class="mono" />
      </div>

      <template #footer>
        <button class="ghost" @click="dialog = false">取消</button>
        <button :disabled="!form.name || saving" @click="save">{{ saving ? '保存中…' : '保存' }}</button>
      </template>
    </Modal>

    <Modal :open="!!pendingRemove" title="删除预设" @close="pendingRemove = null">
      <p style="margin: 0">确定删除「{{ pendingRemove?.name }}」吗？删除后不能恢复。</p>

      <template #footer>
        <button class="ghost" @click="pendingRemove = null">取消</button>
        <button class="danger" @click="confirmRemove">删除</button>
      </template>
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useSimApi } from '@simcu/simapi/pinia'
import Modal from '../components/Modal.vue'
import { presets, refreshPresets } from '../presets'
import type { PresetItem } from '../types'

const api = useSimApi()
const error = ref('')
const loading = ref(false)
const dialog = ref(false)
const saving = ref(false)
const pendingRemove = ref<PresetItem | null>(null)

const blank = () => ({
  id: '',
  name: '',
  codec: '',
  height: 0,
  fps: 0,
  bitrateKbps: 20000,
  hdr: false,
  startCommand: '',
  stopCommand: '',
})

const form = ref(blank())

async function load() {
  loading.value = true
  await refreshPresets(api)
  loading.value = false
}

function summary(preset: PresetItem): string {
  return [
    preset.codec || '自动',
    preset.height ? `${preset.height}p` : '原生',
    preset.fps ? `${preset.fps} fps` : '跟随屏幕',
    `${preset.bitrateKbps} kbps`,
    preset.hdr ? 'HDR' : '',
  ]
    .filter(Boolean)
    .join(' · ')
}

function openCreate() {
  form.value = blank()
  dialog.value = true
}

function openEdit(preset: PresetItem) {
  form.value = { ...blank(), ...preset }
  dialog.value = true
}

async function save() {
  saving.value = true
  error.value = ''
  try {
    await api.query('/api/presets/save', { ...form.value, id: form.value.id || undefined })
    dialog.value = false
    await load()
  } catch (err: any) {
    error.value = err?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

/** 删除先问一句：window.confirm 在 WebView 里容易被吞，也看不出删的是哪条。 */
function askRemove(preset: PresetItem) {
  pendingRemove.value = preset
}

async function confirmRemove() {
  const preset = pendingRemove.value
  if (!preset) return

  try {
    await api.query('/api/presets/delete', { id: preset.id })
    pendingRemove.value = null
    await load()
  } catch (err: any) {
    error.value = err?.message || '删除失败'
  }
}

onMounted(load)
</script>





