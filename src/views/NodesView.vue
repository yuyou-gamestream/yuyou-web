<template>
  <div>
    <!--
      节点的所有操作都收在这一个弹窗里：改名、节点自己声明的设置、删除。
      入口是右侧详情顶部那个"编辑"——左栏只负责选，不做动作。
    -->
    <Modal :open="!!editing" :title="editing ? '编辑节点 · ' + editing.name : '编辑节点'" @close="closeEditor">
      <div class="stack" style="gap: 4px">
        <label for="e-name">名称</label>
        <input id="e-name" v-model.trim="editName" placeholder="显示在主机页上的名字" />
      </div>

      <p v-if="!configTried" class="muted" style="margin: 0">读取节点设置…</p>

      <p v-else-if="!loaded" class="muted" style="margin: 0">
        节点不在线，设置读不到。名字要等它上线才能改，删除不受影响。
      </p>

      <template v-else>
        <!-- 字段全部由节点自己声明，网关只按 type 渲染 -->
        <p v-if="!fields.length" class="muted" style="margin: 0">
          这个节点没有可设置的项。
        </p>

        <ConfigForm :fields="fields" :values="values" :show-description="false" />
      </template>

      <template #footer>
        <!-- 删除在左下角：离"保存"远一点，误点的代价太大 -->
        <button class="ghost danger" :disabled="busyId === editing?.id" @click="askRemoveNode(editing)">
          删除
        </button>
        <span style="flex: 1"></span>
        <button class="ghost" @click="closeEditor">取消</button>
        <button :disabled="!loaded || saving" @click="saveEditor">
          {{ saving ? '保存中…' : '保存' }}
        </button>
      </template>
    </Modal>

    <!--
      资源设置：字段既可能是节点自己给的（本机资源的启动命令），也可能是插件
      经 IPC 报上来的（PS5 的主机地址、配对码）。这一页不区分两者 —— 它只知道
      有一份 schema 和一组值。
    -->
    <Modal
      :open="!!configTarget"
      :title="configTarget ? configTarget.label + ' · 设置' : '资源设置'"
      @close="closeTargetConfig"
    >
      <p v-if="!targetTried" class="muted" style="margin: 0">读取资源设置…</p>

      <p v-else-if="!targetFields.length" class="muted" style="margin: 0">
        这个资源没有可设置的项。
      </p>

      <template v-else>
        <ConfigForm :fields="targetFields" :values="targetValues" />
      </template>

      <template #footer>
        <button class="ghost" @click="closeTargetConfig">取消</button>
        <button :disabled="!targetTried || !targetFields.length || targetSaving" @click="saveTargetConfig">
          {{ targetSaving ? '保存中…' : '保存' }}
        </button>
      </template>
    </Modal>

    <!--
      添加资源：先选插件类型（这台机器装了哪些），再按那个类型的 fields 填配置。
      表单是插件自己声明的，网关和这里都只是照着渲染。
    -->
    <!-- 重命名：名字只在网关库里，改它不惊动节点和插件 -->
    <Modal :open="!!renameTarget" title="重命名资源" @close="closeRename">
      <div class="stack" style="gap: 4px">
        <label for="r-name">名称</label>
        <input
          id="r-name"
          v-model.trim="renameValue"
          placeholder="留空则显示 id"
          @keyup.enter="submitRename"
        />
      </div>
      <template #footer>
        <span style="flex: 1"></span>
        <button class="ghost" @click="closeRename">取消</button>
        <button :disabled="renaming" @click="submitRename">
          {{ renaming ? '保存中…' : '保存' }}
        </button>
      </template>
    </Modal>

    <Modal :open="addOpen" title="添加资源" @close="closeAdd">
      <template v-if="!addType">
        <p class="muted" style="margin: 0">选一种插件：</p>

        <div class="stack" style="gap: 8px">
          <button
            v-for="plugin in addablePlugins"
            :key="plugin.type"
            class="ghost add-option"
            @click="chooseAddType(plugin)"
          >
            <strong>{{ plugin.label || plugin.type }}</strong>
          </button>
        </div>
      </template>

      <template v-else>
        <!-- 字段全部来自插件 + Node 补的 id/name，一视同仁地渲染 -->
        <ConfigForm :fields="addFields" :values="addValues" />
      </template>

      <template #footer>
        <button v-if="addType" class="ghost" @click="addType = ''">返回</button>
        <span style="flex: 1"></span>
        <button class="ghost" @click="closeAdd">取消</button>
        <button v-if="addType" :disabled="!canSubmitAdd || adding" @click="submitAdd">
          {{ adding ? '添加中…' : '添加' }}
        </button>
      </template>
    </Modal>

    <!-- 删除确认。用自己的弹窗而不是 confirm()：系统对话框长得跟这个界面没关系，
         而且没法说清"配置也会一起删掉"这件事。 -->
    <Modal :open="!!pendingRemove" title="确认删除" @close="pendingRemove = null">
      <p v-if="pendingRemove" style="margin: 0">
        删除{{ pendingRemove.kind === 'node' ? '节点' : '资源' }}「{{ pendingRemove.label }}」？
      </p>
      <p class="muted" style="margin: 0">
        {{ pendingRemove?.kind === 'node'
          ? '它的授权和所有资源会一起删掉，正在进行中的会话会结束。'
          : '它的配置文件会一起删掉，正在进行中的会话会结束。' }}
      </p>

      <template #footer>
        <button class="ghost" @click="pendingRemove = null">取消</button>
        <button class="danger" :disabled="removing" @click="confirmRemove">
          {{ removing ? '删除中…' : '删除' }}
        </button>
      </template>
    </Modal>

    <!-- 左右结构：左边一台节点一张卡，选中后右边换成它的资源 -->
    <div class="split">
      <aside class="node-list">
        <article
          v-for="node in nodes"
          :key="node.id"
          class="card node-item"
          :class="{ active: node.id === selectedId }"
          @click="selectNode(node)"
        >
          <div class="row">
            <strong>{{ node.name }}</strong>
            <span style="flex: 1"></span>
            <span class="badge" :class="node.state === 'Online' ? 'on' : 'off'">
              {{ stateLabel(node.state) }}
            </span>
          </div>

          <div class="mono muted node-addr">{{ node.ip || '（未填）' }}</div>
          <!-- 0 也照写 0：空着会让人以为是没读到 -->
          <div class="muted node-meta">{{ node.targets.length }} 个资源 · {{ node.os || '—' }}</div>
        </article>

        <p v-if="!loading && !nodes.length" class="muted">
          还没有节点连上来。在节点机器上启动 yuyou-node、配好网关地址和 token，它就会出现在这里。
        </p>
      </aside>

      <!-- 右：选中节点的详情和它的资源 -->
      <section v-if="selectedNode" class="node-detail">
        <header class="detail-head">
          <div>
            <h2 style="margin: 0">{{ selectedNode.name }}</h2>
            <p class="muted" style="margin: 4px 0 0">
              {{ selectedNode.hostname || '—' }} · {{ selectedNode.os || '—' }} · 节点
              {{ selectedNode.nodeVersion || '—' }}
            </p>
          </div>
          <span style="flex: 1"></span>
          <!-- 改名、节点设置、删除都在这个弹窗里 -->
          <button class="ghost" @click="openEditor(selectedNode!)">编辑</button>
          <!-- 只能加"这台机器配了、且 exe 答得上话"的插件类型 -->
          <button class="ghost" :disabled="!addablePlugins.length" @click="openAdd">添加资源</button>
        </header>

        <div class="info">
          <div class="info-row">
            <span class="info-key">地址</span>
            <span class="mono">{{ selectedNode.ip || '（未填）' }}</span>
          </div>
          <!-- 旧节点还没有 Target 概念：退回它报的屏，至少让人看到这台机器有几块 -->
          <div v-if="!selectedNode.targets.length" class="info-row">
            <span class="info-key">显示器</span>
            <span>{{ displaySummary(selectedNode) }}</span>
          </div>
        </div>

        <!-- 一条线就够了：上面是节点本身，下面是它挂的资源 -->
        <hr class="res-divider" />

        <p v-if="!selectedNode.targets.length" class="muted" style="margin: 0">
          这台节点还没有上报任何资源。
        </p>

        <ul v-else class="res-list">
          <!-- 状态是节点自己的判断，这里只翻译；离线的节点也能看，只是每行都是离线 -->
          <li v-for="target in selectedNode.targets" :key="target.id" class="res-row">
            <div class="row" style="gap: 8px">
              <span class="badge" :class="badgeClass(target.state)">{{ targetStateLabel(target.state) }}</span>
              <strong>{{ target.name || target.id }}</strong>
              <span style="flex: 1"></span>
              <!-- 名字只在网关库里，改它不惊动节点和插件 -->
              <button
                class="ghost res-btn"
                :title="`重命名 ${target.name || target.id}`"
                @click="askRenameTarget(selectedNode!, target)"
              >
                重命名
              </button>
              <!-- 设置属于资源，不属于节点：一个节点下挂的 PS5 和本机桌面各有一套 -->
              <button class="ghost res-btn" @click="openTargetConfig(selectedNode!, target)">
                设置
              </button>
              <button
                class="ghost danger res-btn"
                :title="`删除 ${target.name || target.id}`"
                @click="askRemoveTarget(selectedNode!, target)"
              >
                删除
              </button>
            </div>
            <div class="res-meta muted">
              <span>{{ target.type }}</span>
              <span class="mono">{{ target.state }}</span>
            </div>
          </li>
        </ul>
      </section>

      <section v-else class="node-detail empty">
        <p class="muted" style="margin: 0">在左边选一台节点。</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useSimApi } from '@simcu/simapi/pinia'
import Modal from '../components/Modal.vue'
import ConfigForm from '../components/ConfigForm.vue'
import type { ConfigField, HostState, NodeItem, PluginItem, TargetBrief } from '../types'
import { toastError } from '../toast'

const api = useSimApi()

const nodes = ref<NodeItem[]>([])
const loading = ref(false)
const busyId = ref('')

/**
 * 正在编辑的节点。改名、设置、删除都挂在这一个弹窗上——它们本来就是同一个
 * 节点的三件事，拆成两个弹窗只让人多点一次。
 */
const editing = ref<NodeItem | null>(null)
const editName = ref('')
const fields = ref<ConfigField[]>([])
const values = ref<Record<string, any>>({})
const loaded = ref(false)
/**
 * 设置读过了没有（成功或失败都算）。
 *
 * 和 `loaded` 分开是因为两者回答的问题不同：`loaded` 说"有没有字段可渲染"，
 * 这个说"还要不要等"。节点离线时永远 loaded=false，但它照样可以改名和删除 ——
 * 那时候只有保存按钮该看这个标志，不然整台离线节点就动不了了。
 */
const configTried = ref(false)
const saving = ref(false)

/**
 * 资源弹窗打开的是哪个节点：只记 id，明细每轮都从 nodes 里读。
 * 记住对象的话，刷新一次列表弹窗里就是上一份快照了。
 */
/**
 * 左边选中哪台节点：只记 id，详情每轮都从 nodes 里读。
 * 记住对象的话，刷新一次列表右边就是上一份快照了。
 */
const selectedId = ref('')
const selectedNode = computed(() => nodes.value.find((node) => node.id === selectedId.value) ?? null)

function selectNode(node: NodeItem) {
  selectedId.value = node.id
}

// ── 添加资源 ─────────────────────────────────────────────────────────────────

const addOpen = ref(false)
/** 选中的插件类型，空表示还在选类型那一步。 */
const addType = ref('')
const addValues = ref<Record<string, any>>({})
const adding = ref(false)

const addPlugin = computed<PluginItem | null>(
  () => selectedNode.value?.plugins.find(item => item.type === addType.value) ?? null,
)

/** 单实例插件的身份就是类型名，不需要问 id。 */
// id 由网关生成，表单里不再有这一项。
const addNeedsId = computed(() => false)

/** 表单字段：Node 已经把 id / name 补进 fields 了，这里只滤掉单实例的 id。 */
const addFields = computed<ConfigField[]>(() => {
  const plugin = addPlugin.value
  if (!plugin) return []
  return (plugin.fields ?? []).filter(field => plugin.multiInstance || field.id !== 'id')
})

/** 拼出来的 targetId 已经存在了？只对多实例有意义。 */
const addIdConflict = computed(() => {
  if (!addNeedsId.value) return false
  const short = String(addValues.value.id ?? '').trim()
  if (!short) return false
  const targetId = `${addType.value}-${short}`
  return (selectedNode.value?.targets ?? []).some(target => target.id === targetId)
})

const canSubmitAdd = computed(() => {
  if (!addType.value) return false
  // 名字归网关库：表单里没有 name，添加时不要求它
  if (addNeedsId.value && !String(addValues.value.id ?? '').trim()) return false
  return !addIdConflict.value
})

/**
 * 这台机器上还能加什么。
 *
 * 两个筛选条件：插件得是 `--describe` 答上来的（exe 在），单实例类型还得
 * 没被加过（本机桌面只有一个）。
 */
const addablePlugins = computed<PluginItem[]>(() => {
  const node = selectedNode.value
  if (!node) return []

  return node.plugins.filter(
    plugin =>
      // available 不再上线：Node 只报能用的插件，报上来的就是可加的
      (plugin.multiInstance || !node.targets.some(target => target.id === plugin.type)),
  )
})

function openAdd() {
  addType.value = ''
  addValues.value = {}
  adding.value = false
  addOpen.value = true
}

function chooseAddType(plugin: PluginItem) {
  addType.value = plugin.type
  addValues.value = {}

  // 字段的 value 就是默认值：id 空着（用户填）、name 是插件名、其余是出厂值。
  for (const field of plugin.fields ?? []) addValues.value[field.id] = field.value
}

function closeAdd() {
  addOpen.value = false
  addType.value = ''
  addValues.value = {}
}

async function submitAdd() {
  const node = selectedNode.value
  if (!node || !addType.value || !canSubmitAdd.value) return

  // id 由网关生成：多实例 md5(guid)，单实例就是插件名。web 不算 id。

  // id 和 name 由 Node 消费，不属于插件的配置：从 values 里摘掉再发。
  const values = { ...addValues.value }
  delete values.id

  adding.value = true
  try {
    await api.query('/api/targets/add', {
      nodeId: node.id,
      type: addType.value,
      data: values,
    })

    closeAdd()
    await load()
  } catch (err: any) {
    toastError(err, '添加失败')
  } finally {
    adding.value = false
  }
}

/**
 * 正在设置的那个资源。只记 nodeId/targetId 和标题 —— 真正的值来自
 * `/api/target/get`，和节点编辑那套是两个不同的端点，因为插件资源的
 * 字段由插件自己回答（见节点侧的 forwardTargetConfigGet）。
 */
const configTarget = ref<{ nodeId: string; targetId: string; label: string } | null>(null)
const targetFields = ref<ConfigField[]>([])
const targetValues = ref<Record<string, any>>({})
const targetTried = ref(false)
const targetSaving = ref(false)

async function openTargetConfig(node: NodeItem, target: TargetBrief) {
  configTarget.value = { nodeId: node.id, targetId: target.id, label: target.name || target.id }
  await loadTargetConfig(node.state === 'Online')
}

/**
 * 读一次资源设置。
 *
 * `online` 由调用方给：节点离线时这一问必然失败，与其等一次超时换来一个红条，
 * 不如直接说"读不到"。
 */
async function loadTargetConfig(online: boolean) {
  const target = configTarget.value
  if (!target) return

  targetFields.value = []
  targetValues.value = {}
  targetTried.value = false

  if (!online) {
    targetTried.value = true
    return
  }

  try {
    const res = await api.query<{ fields: ConfigField[] }>('/api/target/get', {
      nodeId: target.nodeId,
      targetId: target.targetId,
    })
    const list = res.data?.fields ?? []
    targetFields.value = list
    targetValues.value = Object.fromEntries(list.map((field) => [field.id, field.value]))
  } catch (err: any) {
    toastError(err, '读取资源设置失败')
  } finally {
    targetTried.value = true
  }
}

async function saveTargetConfig() {
  const target = configTarget.value
  if (!target) return

  targetSaving.value = true
  try {
    await api.query('/api/target/set', {
      nodeId: target.nodeId,
      targetId: target.targetId,
      values: targetValues.value,
    })

    // 存完就收起：用户按了保存，意思是"改完了"。再留在原地说"已保存"只会
    // 让人多点一次关闭。
    closeTargetConfig()
    await load()
  } catch (err: any) {
    toastError(err, '保存资源设置失败')
  } finally {
    targetSaving.value = false
  }
}

function closeTargetConfig() {
  configTarget.value = null
  targetFields.value = []
  targetValues.value = {}
  targetTried.value = false
}

const stateLabel = (state: string) =>
  state === 'Online' ? '在线' : state === 'Offline' ? '离线' : state === 'Draining' ? '收尾中' : state

/** Target 的状态是节点自己的判断（§5.1），这里只翻译成中文。 */
const TARGET_STATE_LABEL: Record<string, string> = {
  unknown: '未知',
  idle: '空闲',
  busy: '占用中',
  offline: '离线',
  waking: '唤醒中',
  linking: '待绑定',
  error: '异常',
  // 新三态里的"不可用"：插件没配、exe 不在、或者 describe 失败。
  // 它和"离线"不是一回事——离线是节点掉线，这个是这台机器没这能力。
  unavailable: '不可用',
}

function targetStateLabel(state: string): string {
  return TARGET_STATE_LABEL[state as HostState] ?? state ?? '—'
}

function badgeClass(state: string): string {
  if (state === 'idle') return 'on'
  if (state === 'offline' || state === 'unknown' || !state) return 'off'
  return 'busy'
}

/** 这台机器现在会用到的屏：主屏优先。 */
function displaySummary(node: NodeItem): string {
  const live = node.displays.filter(d => d.attached !== false)
  if (!live.length) return node.displays.length ? '没有启用的屏' : '（无）'

  const display = live.find(d => d.primary) ?? live[0]
  return `${display.label} · ${display.width}×${display.height} @ ${(display.refreshMilliHz / 1000).toFixed(0)} Hz`
}

async function load() {
  loading.value = true
 try {
    const res = await api.query<NodeItem[]>('/api/nodes/list', {})
    nodes.value = res.data ?? []

    // 第一次进来（或者选中的那台已经没了）就落在第一台上，右边不至于空着
    if (!nodes.value.some((node) => node.id === selectedId.value)) {
      selectedId.value = nodes.value[0]?.id ?? ''
    }
  } catch (err: any) {
    toastError(err, '加载失败')
  } finally {
    loading.value = false
  }
}

/**
 * 打开编辑弹窗：名字立刻可改，设置字段要问节点自己。
 * 字段没到之前保存是禁用的——否则一次保存会用空值把节点上的配置覆盖掉。
 */
async function openEditor(node: NodeItem) {
  editing.value = node
  editName.value = node.name
  fields.value = []
  values.value = {}
  loaded.value = false

  // 离线节点的设置问不到，索性不问：一次必然失败的往返只会换来一个红色报错，
  // 而这一刻用户能做的事只剩改名和删除。
  configTried.value = node.state !== 'Online'
  if (!configTried.value) {
    try {
      const res = await api.query<{ fields: ConfigField[] }>('/api/nodes/config-get', { id: node.id })
      const list = res.data?.fields ?? []
      fields.value = list
      values.value = Object.fromEntries(list.map((field) => [field.id, field.value]))
      loaded.value = true
    } catch (err: any) {
      toastError(err, '读取设置失败')
    } finally {
      configTried.value = true
    }
  }
}

/** 名字和设置一次存：同一个弹窗里按了一次保存，没道理只存一半。 */
async function saveEditor() {
  const node = editing.value
  if (!node) return

  saving.value = true
  try {
    if (editName.value !== node.name) {
      await api.query('/api/nodes/update', { id: node.id, name: editName.value })
    }
    // 没有字段说明这个节点不提供配置（或者它离线），那就没什么可写的
    if (loaded.value && fields.value.length) {
      await api.query('/api/nodes/config-set', { id: node.id, values: values.value })
    }

    closeEditor()
    await load()
  } catch (err: any) {
    toastError(err, '保存失败')
  } finally {
    saving.value = false
  }
}

function closeEditor() {
  editing.value = null
  editName.value = ''
  fields.value = []
  values.value = {}
  loaded.value = false
  configTried.value = false
}

/**
 * 要删哪个。
 *
 * 节点和资源共用这一个确认弹窗：对用户的疑问是一样的（"删了还能不能回来、
 * 会不会断线"），只是文案和背后的接口不同。
 */
const pendingRemove = ref<
  { kind: 'node' | 'target'; nodeId: string; targetId: string; label: string } | null
>(null)
const removing = ref(false)

function askRemoveNode(node: NodeItem | null) {
  if (!node) return
  pendingRemove.value = {
    kind: 'node',
    nodeId: node.id,
    targetId: '',
    label: node.name || node.hostname || node.id,
  }
}

// ── 重命名 ───────────────────────────────────────────────────────────────────

const renameTarget = ref<{ node: NodeItem; target: TargetBrief } | null>(null)
const renameValue = ref('')
const renaming = ref(false)

/** 打开弹窗：只写网关库（Node 不存名字），空名 = 界面回落到 id。 */
function askRenameTarget(node: NodeItem, target: TargetBrief) {
  renameTarget.value = { node, target }
  renameValue.value = String(target.name ?? '')
}

function closeRename() {
  renameTarget.value = null
  renameValue.value = ''
}

async function submitRename() {
  const current = renameTarget.value
  if (!current) return

  renaming.value = true
  try {
    await api.query('/api/targets/rename', {
      nodeId: current.node.id,
      targetId: current.target.id,
      name: renameValue.value.trim(),
    })
    await load()
    closeRename()
  } catch (err: any) {
    toastError(err, '重命名失败')
  } finally {
    renaming.value = false
  }
}

function askRemoveTarget(node: NodeItem, target: TargetBrief) {
  pendingRemove.value = {
    kind: 'target',
    nodeId: node.id,
    targetId: target.id,
    label: target.name || target.id,
  }
}

async function confirmRemove() {
  const pending = pendingRemove.value
  if (!pending) return

  removing.value = true
  try {
    if (pending.kind === 'node') {
      await api.query('/api/nodes/delete', { id: pending.nodeId })
    } else {
      await api.query('/api/targets/remove', {
        nodeId: pending.nodeId,
        targetId: pending.targetId,
      })
    }

    pendingRemove.value = null
    closeEditor()
    await load()
  } catch (err: any) {
    toastError(err, '删除失败')
  } finally {
    removing.value = false
  }
}


onMounted(load)
</script>

<style scoped>
/* ── 左右结构 ─────────────────────────────────────────────────────────────── */

.split {
  display: grid;
  /* 左栏给够地址和名字，右栏吃掉剩下的宽度 */
  grid-template-columns: 320px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.node-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* 整张卡可点：选中它是这个页面唯一的导航动作，点名字边上那块儿也该算 */
.node-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
}

.node-item.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 1px var(--accent), 0 0 20px rgba(51, 225, 255, 0.18);
}

.node-addr,
.node-meta {
  font-size: 12px;
  line-height: 1.4;
}

.node-detail {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 260px;
  /* 四边留白一致：边框到内容上下左右都是 18px。左右窄一点、上下宽一点，
     看着就会觉得卡片是"斜"的。 */
  padding: 18px;
  border-radius: var(--radius, 12px);
  border: 1px solid var(--line);
  background: rgba(8, 13, 22, 0.5);
}

.node-detail.empty {
  align-items: center;
  justify-content: center;
}

.detail-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.detail-head h2 {
  font-size: 20px;
}

/* 分隔线：上下留白一致，看着才像"切开"。间距收得比较紧——它只是把节点
   信息和资源列表分开，不需要占掉一整行的高度。
   flex 容器里 gap 会给它上下各加一份，所以这里只留 4px，合成 14+4=18px，
   和卡片的内边距正好同一个数。 */
.res-divider {
  width: 100%;
  margin: 4px 0;
  border: 0;
  border-top: 1px solid var(--line);
}

@media (max-width: 900px) {
  .split {
    grid-template-columns: minmax(0, 1fr);
  }
}

.info {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.info-row {
  display: grid;
  grid-template-columns: 62px 1fr;
  gap: 10px;
  font-size: 13px;
  align-items: baseline;
}

.info-key {
  color: var(--muted);
  font-size: 12px;
  letter-spacing: 0.04em;
}

/* 资源行里的设置按钮：和卡片上的按钮同尺寸，不再是一条小尾巴 */
.res-btn {
  padding: 7px 18px;
  font-size: 13px;
}

/* ── 资源弹窗 ─────────────────────────────────────────────────────────────── */

.res-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/* 一行 = 一个资源：上面一行说"它怎么了、叫什么"，下面一行说"它能跑多大" */
.res-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid var(--line);
  background: rgba(8, 13, 22, 0.55);
}

.res-row strong {
  font-size: 14px;
}

.res-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12px;
}
</style>











