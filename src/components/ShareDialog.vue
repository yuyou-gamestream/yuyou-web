<template>
  <Modal :open="open" title="分享这一路串流" @close="emit('close')">
    <template v-if="created">
      <p class="muted" style="margin: 0">把链接和 PIN 一起发给朋友。第一次打开的人会成为这台设备，链接之后只认他。</p>
      <div class="stack" style="gap: 8px">
        <div class="row cut" style="gap: 8px">
          <input :value="created.url" readonly class="mono" />
          <button class="ghost" @click="copy(created.url)">复制</button>
        </div>
        <div class="row cut" style="gap: 8px">
          <input :value="created.pin" readonly class="mono pin" />
          <button class="ghost" @click="copy(created.pin)">复制</button>
        </div>
      </div>
      <p class="muted" style="margin: 0">
        权限：{{ created.role === 'viewer' ? '查看（不能操作）' : '操作（键鼠手柄都能用）' }} ·
        有效到 {{ new Date(created.expiresAt).toLocaleString() }}
      </p>
      <button class="ghost" @click="created = null">再建一个</button>
    </template>

    <template v-else>
      <div class="row" style="gap: 12px">
        <div style="flex: 1">
          <label for="share-role">权限</label>
          <select id="share-role" v-model="role">
            <option value="viewer">查看（只能看）</option>
            <option value="full">操作（键鼠手柄）</option>
          </select>
        </div>
        <div style="flex: 1">
          <label for="share-ttl">有效期</label>
          <select id="share-ttl" v-model.number="ttl">
            <option :value="3600">1 小时</option>
            <option :value="28800">8 小时</option>
            <option :value="86400">24 小时</option>
          </select>
        </div>
      </div>

      <p v-if="error" class="error" style="margin: 0">{{ error }}</p>

      <div v-if="list.length" class="stack" style="gap: 6px">
        <div class="muted" style="font-size: 12px">已发出去的</div>
        <div v-for="item in list" :key="item.id" class="row" style="gap: 10px; font-size: 13px">
          <span class="badge" :class="item.revoked ? 'off' : 'on'">{{ item.revoked ? '已失效' : '有效' }}</span>
          <span class="mono">{{ item.role === 'viewer' ? '查看' : '操作' }}</span>
          <span class="muted">{{ new Date(item.expiresAt).toLocaleString() }}</span>
          <span class="muted">{{ item.bound ? '· 已绑定设备' : '· 还没人打开' }}</span>
          <span style="flex: 1"></span>
          <button v-if="!item.revoked" class="ghost" @click="revoke(item.id)">吊销</button>
        </div>
      </div>
      <p v-else class="muted" style="margin: 0">还没有分享。</p>
    </template>

    <template #footer>
      <button class="ghost" @click="emit('close')">关闭</button>
      <button v-if="!created" :disabled="busy" @click="create">{{ busy ? '生成中…' : '生成链接' }}</button>
    </template>
  </Modal>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { useSimApi } from '@simcu/simapi/pinia'
import Modal from './Modal.vue'
import { toastError } from '../toast'

interface Created {
  id: string
  url: string
  pin: string
  role: string
  expiresAt: string
}

interface Item {
  id: string
  role: string
  createdAt: string
  expiresAt: string
  bound: boolean
  revoked: boolean
}

const props = defineProps<{ open: boolean; sessionId: string }>()
const emit = defineEmits<{ close: [] }>()

const api = useSimApi()

const role = ref<'viewer' | 'full'>('viewer')
const ttl = ref(28800)
const created = ref<Created | null>(null)
const list = ref<Item[]>([])
const busy = ref(false)
const error = ref('')

watch(
  () => props.open,
  (open) => {
    if (!open) return
    created.value = null
    error.value = ''
    void load()
  },
  { immediate: true },
)

async function load() {
  try {
    const res = await api.query<Item[]>('/api/shares/list', { id: props.sessionId })
    list.value = res.data ?? []
  } catch (err: any) {
    error.value = err?.message || '读取失败'
  }
}

async function create() {
  busy.value = true
  error.value = ''
  try {
    const res = await api.query<Created>('/api/shares/create', {
      sessionId: props.sessionId,
      role: role.value,
      ttlSeconds: ttl.value,
    })
    if (res.data) {
      created.value = res.data
      await load()
    }
  } catch (err: any) {
    error.value = err?.message || '生成失败'
    toastError(err, '生成失败')
  } finally {
    busy.value = false
  }
}

async function revoke(id: string) {
  try {
    await api.query('/api/shares/revoke', { id })
    await load()
  } catch (err: any) {
    toastError(err, '吊销失败')
  }
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // 剪贴板被拒（非安全上下文）：用户还能自己选中复制。
  }
}
</script>

<style scoped>
/* 输入框吃掉剩余宽度、按钮不换行：链接很长，按内容撑会把"复制"挤到下一行 */
.cut {
  flex-wrap: nowrap;
}

.cut input {
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  text-overflow: ellipsis;
}

.cut button {
  flex: 0 0 auto;
  white-space: nowrap;
}

.pin {
  letter-spacing: 0.3em;
  font-size: 16px;
  text-align: center;
}
</style>
