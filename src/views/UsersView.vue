<template>
  <div class="stack">
    <div class="row">
      <h1 style="margin: 0">用户</h1>
      <span class="spacer" style="flex: 1"></span>
      <button @click="openCreate">新建用户</button>
    </div>

    <p v-if="error" class="error">{{ error }}</p>

    <article v-for="user in users" :key="user.id" class="card stack">
      <div class="row">
        <strong>{{ user.username }}</strong>
        <span v-if="!user.enabled" class="badge off">已停用</span>
        <span class="spacer" style="flex: 1"></span>
        <span class="muted">{{ user.grants.length }} 项授权</span>
        <button class="ghost" @click="openEdit(user)">编辑</button>
      </div>

      <div class="muted">
        {{ grantSummary(user) }}
      </div>
    </article>

    <!-- 新建 -->
    <Modal :open="creating" title="新建用户" @close="creating = false">
      <div>
        <label for="new-name">用户名</label>
        <input id="new-name" v-model.trim="draft.username" placeholder="至少 2 个字符" />
      </div>
      <div>
        <label for="new-pass">密码</label>
        <input id="new-pass" v-model="draft.password" type="password" placeholder="至少 6 位" />
      </div>
      <!-- 这里只能建普通用户：管理员是部署者，写在网关的配置文件里（Admin 段），
           不在这张表里，也就没有"新建一个管理员"这条路。 -->
      <p class="muted" style="margin: 0">
        普通用户默认看不到任何主机，需要在「编辑」里逐台授权。管理员在网关的
        appsettings.json 里配置，不在这里。
      </p>

      <template #footer>
        <button class="ghost" @click="creating = false">取消</button>
        <button :disabled="!draft.username || draft.password.length < 6" @click="create">创建</button>
      </template>
    </Modal>

    <!-- 编辑：角色、启停、密码，以及这台机器能用哪些节点 -->
    <Modal
      :open="!!editing"
      :title="editing ? `编辑 ${editing.username}` : '编辑'"
      @close="editing = null"
    >
      <template v-if="editing">
        <div class="row" style="gap: 14px">
          <div style="flex: 1">
            <label for="edit-pass">新密码</label>
            <input id="edit-pass" v-model="editPassword" type="password" placeholder="不改就留空" />
          </div>
        </div>

        <div class="row" style="gap: 8px">
          <input id="edit-enabled" v-model="editEnabled" type="checkbox" style="width: auto" />
          <label for="edit-enabled" style="margin: 0">账号启用</label>
        </div>

        <div class="stack" style="gap: 10px">
          <h2 style="margin: 6px 0 0">资源授权</h2>

          <div v-for="node in nodes" :key="node.id" class="stack" style="gap: 6px">
            <div class="row" style="gap: 10px">
              <strong style="font-size: 13px">{{ node.name }}</strong>
              <span class="muted" style="font-size: 12px">{{ node.targets.length }} 个资源</span>
            </div>

            <div
              v-for="target in node.targets"
              :key="target.id"
              class="row"
              style="gap: 10px; padding-left: 12px"
            >
              <span style="width: 200px">{{ target.name || target.id }}</span>
              <select
                :value="grantRole(editing, node.id, target.id)"
                style="width: 160px"
                @change="setGrant(editing, node.id, target.id, $event)"
              >
                <option :value="-1">无权限</option>
                <option :value="0">查看</option>
                <option :value="3">控制</option>
              </select>
            </div>

            <p
              v-if="!node.targets.length"
              class="muted"
              style="margin: 0; padding-left: 12px; font-size: 12px"
            >
              这台节点还没有上报资源
            </p>
          </div>

          <p v-if="!nodes.length" class="muted" style="margin: 0">还没有节点，先去「节点」页看看。</p>
        </div>
      </template>

      <template #footer>
        <button class="ghost" @click="editing = null">取消</button>
        <button :disabled="saving" @click="saveEdit">{{ saving ? '保存中…' : '保存' }}</button>
      </template>
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useSimApi } from '@simcu/simapi/pinia'
import Modal from '../components/Modal.vue'
import type { NodeItem, UserItem } from '../types'

const api = useSimApi()

const users = ref<UserItem[]>([])
const nodes = ref<NodeItem[]>([])
const error = ref('')

const creating = ref(false)
const draft = ref({ username: '', password: '' })

const editing = ref<UserItem | null>(null)
const editEnabled = ref(true)
const editPassword = ref('')
const saving = ref(false)

// 两档权限：查看 / 控制（旧数据的 1、2 也按"控制"显示）
const ROLE_LABEL: Record<number, string> = { 0: '查看', 1: '控制', 2: '控制', 3: '控制' }

async function load() {
  error.value = ''
  try {
    const [u, n] = await Promise.all([
      api.query<UserItem[]>('/api/users/list', {}),
      api.query<NodeItem[]>('/api/nodes/list', {}),
    ])
    users.value = u.data ?? []
    nodes.value = n.data ?? []
  } catch (err: any) {
    error.value = err?.message || '加载失败'
  }
}

/**
 * 这个用户在这张资源上是什么角色。
 *
 * `targetId === ''` 的老授权是迁移前的节点级授权，覆盖该节点的每个资源——
 * 所以它也算数，否则升级之后老用户在界面上会全部显示成"无权限"。
 */
function grantRole(user: UserItem, nodeId: string, targetId: string): number {
  const grant = user.grants.find(
    g => g.nodeId === nodeId && (g.targetId === '' || g.targetId === targetId),
  )
  return grant?.maxRole ?? -1
}

function grantSummary(user: UserItem): string {
  if (!user.grants.length) return '还没有任何资源授权。'
  return user.grants
    .map(grant => `${grant.nodeName}/${grant.targetId || '全部资源'} · ${ROLE_LABEL[grant.maxRole] ?? grant.maxRole}`)
    .join('，')
}

function openCreate() {
  draft.value = { username: '', password: '' }
  creating.value = true
}

async function create() {
  error.value = ''
  try {
    // 不传 role：后端只建普通用户，传了也会被忽略。
    await api.query('/api/users/create', { username: draft.value.username, password: draft.value.password })
    creating.value = false
    await load()
  } catch (err: any) {
    error.value = err?.message || '创建失败'
  }
}

function openEdit(user: UserItem) {
  editing.value = user
  editEnabled.value = user.enabled
  editPassword.value = ''
}

async function saveEdit() {
  const user = editing.value
  if (!user) return

  saving.value = true
  error.value = ''
  try {
    await api.query('/api/users/update', {
      id: user.id,
      enabled: editEnabled.value,
      password: editPassword.value || undefined,
    })
    editing.value = null
    await load()
  } catch (err: any) {
    error.value = err?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

/** 授权就地生效：改一次下拉就发一次请求，不必等"保存"。 */
async function setGrant(user: UserItem, nodeId: string, targetId: string, event: Event) {
  const value = Number((event.target as HTMLSelectElement).value)
  try {
    if (value < 0) await api.query('/api/users/revoke', { userId: user.id, nodeId, targetId })
    else await api.query('/api/users/grant', { userId: user.id, nodeId, targetId, maxRole: value })

    await load()

    // 重新读回来的记录才是真的，把弹窗指向新数据。
    if (editing.value) editing.value = users.value.find(u => u.id === user.id) ?? null
  } catch (err: any) {
    error.value = err?.message || '授权失败'
  }
}

onMounted(load)
</script>

