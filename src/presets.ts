import { ref, watch } from 'vue'
import type { PresetItem } from './types'

/**
 * 预设是全局的一份状态：下拉在顶栏，串流设置只在主机页，两处看的是同一条记录。
 */

export const presets = ref<PresetItem[]>([])

/** 选中的那条记在本地：刷新页面、从串流页回来，还是刚才选的那个。 */
const ACTIVE_KEY = 'yuyou-preset'
export const activePreset = ref(localStorage.getItem(ACTIVE_KEY) ?? '')

watch(activePreset, (id) => {
  if (id) localStorage.setItem(ACTIVE_KEY, id)
  else localStorage.removeItem(ACTIVE_KEY)
})

export const presetManager = ref(false)

export async function refreshPresets(api: { query<T>(url: string, body: unknown): Promise<{ data?: T }> }) {
  try {
    const res = await api.query<PresetItem[]>('/api/presets/list', {})
    presets.value = res.data ?? []
  } catch {
    // 预设是便利，读不到不该拦住串流
  }
}

export function presetNameOf(id: string): string {
  return presets.value.find(preset => preset.id === id)?.name ?? '预设'
}

/** 一条预设 → 主机页那套设置。字段一一对应，缺的用默认值补。 */
export function presetToOptions(preset: PresetItem) {
  return {
    codec: preset.codec,
    height: preset.height,
    fps: preset.fps,
    bitrateKbps: preset.bitrateKbps,
    hdr: preset.hdr,
    startCommand: preset.startCommand,
    stopCommand: preset.stopCommand,
  }
}


