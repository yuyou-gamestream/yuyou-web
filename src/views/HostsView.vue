<template>
  <div>
    <div class="row" style="margin-bottom: 18px">
      <h1 style="margin: 0">主机</h1>
      <span class="spacer" style="flex: 1"></span>
      <!-- 预设下拉：选「自定义」才把串流设置摊开。 -->
      <select id="o-preset" v-model="activePreset" style="width: 200px">
        <option value="">自定义</option>
        <option v-for="preset in presets" :key="preset.id" :value="preset.id">{{ preset.name }}</option>
      </select>
      <!-- 没有刷新按钮：后台每 15 秒自己刷一遍，探测过程不出声 -->
    </div>

    <!-- 参数面板在顶上，卡片在下面：先选好"这一次串流要什么"，再点哪张卡就用这套。
         它不属于某一张卡 —— 卡是一次会话，参数是这次会话的属性，走到卡里的就只剩
         下面 start() 里那一次下发。 -->
    <section v-if="!activePreset" class="opt-panel stack">
      <div class="row" style="flex-wrap: wrap; gap: 14px; align-items: flex-end">
        <div style="width: 130px">
          <label for="o-codec">编码器</label>
          <select id="o-codec" v-model="opts.codec">
            <option value="">自动</option>
            <option value="h264">H.264</option>
            <option value="hevc">HEVC</option>
            <option value="av1">AV1</option>
          </select>
        </div>
        <div style="width: 130px">
          <label for="o-height">分辨率</label>
          <select id="o-height" v-model.number="opts.height">
            <option :value="0">原生</option>
            <option v-for="height in heightOptions" :key="height" :value="height">{{ height }}p</option>
            <option :value="-1">自定义</option>
          </select>
        </div>
        <!-- 自定义只在这一档出现：宽 × 高 -->
        <div v-if="opts.height === -1" class="custom-res">
          <input
            id="o-cw"
            v-model.number="opts.customWidth"
            type="number"
            min="320"
            max="7680"
            step="2"
            placeholder="宽"
          />
          <span class="muted">×</span>
          <input
            id="o-ch"
            v-model.number="opts.customHeight"
            type="number"
            min="200"
            max="4320"
            step="2"
            placeholder="高"
          />
        </div>
        <div style="width: 130px">
          <label for="o-fps">刷新率</label>
          <select id="o-fps" v-model.number="opts.fps">
            <option :value="0">跟随屏幕</option>
            <option v-for="fps in fpsOptions" :key="fps" :value="fps">{{ fps }}</option>
            <option :value="-1">自定义</option>
          </select>
        </div>
        <!-- 自定义刷新率：一个数字框 -->
        <div v-if="opts.fps === -1" class="custom-res">
          <input
            id="o-cfps"
            v-model.number="opts.customFps"
            type="number"
            min="24"
            max="500"
            step="1"
            placeholder="fps"
          />
          <span class="muted">fps</span>
        </div>
        <div style="width: 140px">
          <label for="o-bitrate">码率 (kbps)</label>
          <input id="o-bitrate" v-model.number="opts.bitrateKbps" type="number" min="1000" max="300000" step="1000" />
        </div>
        <div style="width: 120px">
          <label for="o-hdr">HDR</label>
          <select id="o-hdr" v-model="opts.hdr">
            <option :value="false">关闭</option>
            <option :value="true">开启</option>
          </select>
        </div>

        <!-- 折叠开关和上面这些排在一行，靠右 -->
        <button class="ghost adv-toggle" :aria-expanded="advanced" @click="advanced = !advanced">
          {{ advanced ? '收起高级设置' : '高级设置' }}
          <span class="caret">{{ advanced ? '▴' : '▾' }}</span>
        </button>
      </div>

      <!-- 可选：这次会话专用的启停命令。节点自己决定是替换还是叠加它的配置。
           平时折叠着 —— 它是给少数场景准备的，不该占着每次串流前的视线。 -->
      <div v-if="advanced" class="row" style="gap: 14px">
        <div style="flex: 1">
          <label for="o-start">启动命令（可选）</label>
          <input id="o-start" v-model.trim="opts.startCommand" class="mono" placeholder="本次会话开始时运行" />
        </div>
        <div style="flex: 1">
          <label for="o-stop">结束命令（可选）</label>
          <input id="o-stop" v-model.trim="opts.stopCommand" class="mono" placeholder="本次会话结束时运行" />
        </div>
      </div>
    </section>

    <p v-if="error" class="error">{{ error }}</p>

    <p v-if="!listing && !hosts.length && !error" class="muted">
      没有可用的主机。节点上线并添加了资源之后，这里就会出现对应的卡片。
    </p>

    <div class="grid">
      <!-- 一张卡 = 一个 Target（一台能串流的入口）：后端回的就是这个粒度的扁平数组，
           所以这里直接照着画，不再按节点收。 -->
      <article
        v-for="host in hosts"
        :key="targetKey(host)"
        class="host-card"
        :class="{ off: host.state === 'offline', plain: !cardStartable(host) }"
        :title="cardHint(host)"
        @click="onCardClick(host)"
      >
        <!-- 只给能截图、并且在线上的 Target 要壁纸：离线的卡片用一块默认底板，
             不去问一个连不上的节点，也不保留它上次的图。

             取图失败会重试一次：节点那边一次只转几路分片，列表页三张卡片同时要
             的时候偶尔会有一张被拒；重试基本都命中网关刚缓存的字节。 -->
        <img
          v-if="host.image"
          class="host-bg"
          :src="host.image + retryToken(targetKey(host))"
          alt=""
          @error="retryWallpaper(targetKey(host))"
        />
        <div v-else class="host-bg host-bg-empty" :class="{ off: host.state === 'offline' }">
          <strong>{{ host.name || host.id }}</strong>
          <span>{{ emptyHint(host) }}</span>
        </div>

        <div class="host-shade"></div>

        <div class="host-status">
          <!-- 只挂状态：类型角标去掉了，卡片上的标题已经说明它是什么 -->
          <span
            v-if="stateLabel(host.state)"
            class="badge"
            :class="badgeClass(host.state)"
          >{{ stateLabel(host.state) }}</span>
        </div>

        <div class="host-title">
          <strong>{{ host.name || host.id }}</strong>
        </div>

        <div class="host-foot">
          <span class="muted">权限：{{ RoleLabel[host.permission] }}</span>
          <span class="spacer" style="flex: 1"></span>

          <!-- 占着的先给「结束串流」和「接管」：一台机器同时只服务一台设备，
               这里不是"加入同一个会话"，而是把这路会话接过来（原来那台会退出）。 -->
          <template v-if="host.state === 'busy'">
            <button class="ghost" @click.stop="stopStream(host)">结束串流</button>
            <button :disabled="starting === targetKey(host)" @click.stop="join(host)">
              {{ starting === targetKey(host) ? '接管中…' : '接管' }}
            </button>
          </template>
          <span v-else-if="starting === targetKey(host)" class="muted">启动中…</span>
        </div>
      </article>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useSimApi } from '@simcu/simapi/pinia'
import { activePreset, presets, presetToOptions, refreshPresets } from '../presets'
import { beginTransit, closeTransit } from '../transition'
import {
  RoleLabel,
  type HostItem,
  type HostState,
  type StartSessionResponse,
} from '../types'

/**
 * 这一次串流要什么，由发起的人决定 —— 不是机器配置。
 * 0 / 空 表示"交给引擎自己挑"。
 */
// 自定义的那套参数也记在本地：刷新一下就按"原生 / 跟随屏幕"重置，等于每次都要重填。
//
// key 带版本号：默认编码器从 AV1 改成 H.264 之后，老的存档里还写着 av1，不换
// key 的话这次修正对已经用过的人完全无效。
const OPTIONS_KEY = 'yuyou-stream-options-v2'
const DEFAULT_OPTIONS = {
  // H.264 不是"画质妥协"，是唯一到处都能硬解的格式：AV1 在 Windows 的
  // WebCodecs 里经常退回软解，一路 720p60 就吃掉几个核，两路必崩。
  codec: 'h264',
  height: 0,
  fps: 0,
  bitrateKbps: 20000,
  hdr: false,
  startCommand: '',
  stopCommand: '',
  /** 「自定义」分辨率：宽 × 高，两者都按偶数下发 */
  customWidth: 1920,
  customHeight: 1080,
  /** 「自定义」刷新率 */
  customFps: 60,
}

function readOptions() {
  try {
    const raw = localStorage.getItem(OPTIONS_KEY)
    return raw ? { ...DEFAULT_OPTIONS, ...JSON.parse(raw) } : { ...DEFAULT_OPTIONS }
  } catch {
    return { ...DEFAULT_OPTIONS }
  }
}

const opts = ref(readOptions())

/** 高级设置折叠着：启动/结束命令是少数场景才用的，不占每次串流前的视线。 */
const advanced = ref(false)
watch(opts, value => localStorage.setItem(OPTIONS_KEY, JSON.stringify(value)), { deep: true })

// 预设的下拉在顶栏，状态放在 presets.ts 里共享：这里只负责"选中了就套上"。
watch(activePreset, () => {
  const preset = presets.value.find(item => item.id === activePreset.value)
  if (preset) opts.value = presetToOptions(preset)
})

const api = useSimApi()
const router = useRouter()

/**
 * 页面上的卡片就是 /api/hosts/list 回的数组：一个 Target 一项。
 *
 * 每轮探测的结论也贴回这些对象上（见 mergeProbe），所以顺序照后端给的，不排序 ——
 * 排序会把节点自己的排列意图改掉。
 */
const hosts = ref<HostItem[]>([])

/** 一个 Target 的身份：同一个节点下可以有好几个（本机桌面、虚拟屏、PS5）。 */
const targetKey = (target: HostItem) => target.id

/** 节点可能什么都没说（state 是空串）：既不是空闲也不是离线，按未知处理。 */
function normalizeState(state: string | undefined): HostState {
  switch (state) {
    case 'idle':
    case 'busy':
    case 'offline':
    case 'waking':
    case 'linking':
    case 'error':
      return state
    default:
      return 'unknown'
  }
}

/** state 是节点的判断，页面只翻译。unknown 不挂徽章。 */
const STATE_LABEL: Record<HostState, string> = {
  unknown: '',
  idle: '空闲',
  busy: '占用中',
  offline: '离线',
  waking: '唤醒中',
  linking: '待绑定',
  error: '异常',
}

const stateLabel = (state: HostState) => STATE_LABEL[state] ?? ''

const badgeClass = (state: HostState) =>
  state === 'idle'
    ? 'on'
    : state === 'offline' || state === 'unknown'
      ? 'off'
      : 'busy'

/**
 * 壁纸取过一次失败就重试，最多两回。
 *
 * 节点一次只肯同时转几路分片，而一份列表页要同时要三张图：偶尔会有一张被拒。
 * 失败的不是"这张没有图"，是"这一次没轮到" —— 等 700 ms 再来一次，通常就命中
 * 网关刚缓存的字节了。`&r=N` 只是让 <img> 认为 src 变了（否则浏览器不会重发）。
 */
const wallpaperRetries = ref<Record<string, number>>({})
const WALLPAPER_MAX_RETRY = 2

function retryToken(key: string): string {
  const n = wallpaperRetries.value[key] ?? 0
  return n > 0 ? `&r=${n}` : ''
}

function retryWallpaper(key: string) {
  const n = wallpaperRetries.value[key] ?? 0
  if (n >= WALLPAPER_MAX_RETRY) return

  window.setTimeout(() => {
    wallpaperRetries.value = { ...wallpaperRetries.value, [key]: n + 1 }
  }, 700)
}

/** 没有壁纸时那块底板上的一句话：说清是"没拍"还是"拍不到"。 */
function emptyHint(target: HostItem): string {

  // 离线不写字：底板已经是暗的，"离线"徽章也在右上角，再说一遍是重复
  if (target.state === 'offline') return '';
  // upstream 恒 thumbnail:false（一台 PS5 没有桌面可拍，接口会回 409）：别装作在等图
  // 卡片不再带 thumbnail：能不能出图由 image 字段自己说了算
  return '壁纸加载中…'
}

/** 鼠标停在卡上时的那句 title：说清它是什么，而不是重复卡上已经有的字。 */
function cardHint(target: HostItem): string {
  // 只说这张 Target 自己的事。节点在不在线是节点页的事 —— 主机列表里塞一句
  // "节点离线"只会让一张明明写着"空闲"的卡片自相矛盾。
  const reason = target.stateDetail
  const label = target.name || target.id;
  return reason ? `${label} · ${reason}` : `${label} · 点击开始串流`
}

/** 能发起串流的一条：机器在线，且它自己没在报"别来"。 */
function canStart(target: HostItem): boolean {
  // 卡片只有 {id,state,name,permission,image}：在线与否并进 state，id 就是这一个。
  if (!target.id || target.state === 'offline') return false
  // waking/linking/error/offline 点了只会进黑屏，交给 stateDetail 说明原因。
  return target.state === 'idle' || target.state === 'busy' || target.state === 'unknown'
}

/**
 * 整张卡可点 = 能开一路新的会话。
 * 占着的那条不算：它只能走卡上的「加入」，点卡就自己开一路会和它抢。
 */
const cardStartable = (target: HostItem) => canStart(target) && target.state !== 'busy'

function onCardClick(target: HostItem) {
  if (!cardStartable(target)) return
  void start(target)
}

/**
 * 分辨率候选是固定的阶梯。
 *
 * 不再按某一张资源的上限裁剪：这套参数是"想请求什么"，真正能不能跑到由
 * 连接时的协商决定（节点回 session.created 里带的就是实际值）。
 */
const heightOptions = computed<number[]>(() => {
  const ladder = [2160, 1440, 1080, 720]
  const current = Math.round(Number(opts.value.height) || 0)
  if (current > 0 && !ladder.includes(current)) ladder.push(current)
  return [...new Set(ladder)].sort((a, b) => b - a)
})

const fpsOptions = computed<number[]>(() => {
  const ladder = [30, 60, 90, 120, 144, 240]
  const current = Math.round(Number(opts.value.fps) || 0)
  if (current > 0 && !ladder.includes(current)) ladder.push(current)
  return [...new Set(ladder)].sort((a, b) => a - b)
})

/**
 * 画面比例：卡片只带 {id,state,name,permission,image}，没有显示器信息了，
 * 所以这里只负责"给个合理默认"——真正的档位由节点在协商时决定。
 */
function aspectOf(_target: HostItem): { width: number; height: number } {
  return { width: 16, height: 9 }
}

const error = ref('')
const listing = ref(false)
const starting = ref('')

async function stopStream(target: HostItem) {
  // 卡片只有网关 Id：会话由网关按 targetId 反查。

  error.value = ''
  try {
    await api.query('/api/hosts/stop', { id: target.id })
    await load()
  } catch (err: any) {
    error.value = err?.message || '结束串流失败'
  }
}

let timer: ReturnType<typeof setInterval> | undefined

/**
 * 三段式加载：先画库里的清单，再探测每个 Target 的在线状态，最后补壁纸。
 * 任何一段失败都不清空已经画出来的东西 —— 页面不该越刷越空白。
 *
 * 列表只带"库里记得的"内容，状态一律是未知；上一轮的在线/离线在探测回来之前
 * 继续用着，否则每 15 秒徽章都要消失一次再出现 —— 那正是"检测中"的噪音。
 */
async function load() {
  listing.value = true
  error.value = ''
  try {
    const res = await api.query<HostItem[]>('/api/hosts/list', {})
    const fresh = (res.data ?? []).map(item => ({ ...item, state: normalizeState(item.state) }))
    const known = new Map(hosts.value.map(item => [targetKey(item), item]))

    for (const item of fresh) {
      if (item.state !== 'unknown') continue
      const before = known.get(targetKey(item))
      if (!before) continue

      item.state = before.state
      item.sessionId = before.sessionId
    }

    hosts.value = fresh
  } catch (err: any) {
    error.value = err?.message || '加载失败'
  } finally {
    listing.value = false
  }


}

// ── 预设 ─────────────────────────────────────────────────────────────────────

async function loadPresets() {
  await refreshPresets(api)

  // 记着的那条已经被删掉了：退回自定义，不然下拉显示空、设置又是隐藏的。
  if (activePreset.value && !presets.value.some(preset => preset.id === activePreset.value)) {
    activePreset.value = ''
  }
}

async function start(target: HostItem) {
  if (!canStart(target)) return

  const key = targetKey(target)
  starting.value = key
  error.value = ''
  beginTransit(`正在连接 ${target.name || target.id}`)
  try {
    // 分辨率：预设档位按这条资源的主屏比例算宽度；「自定义」则宽高都由用户给，
    // 两个都取偶数 —— 编码器对 4:2:0 的奇数尺寸不客气。
    const evenSize = (value: unknown, fallback: number) => {
      const size = Math.round(Number(value) || 0)
      return size > 0 ? Math.round(size / 2) * 2 : fallback
    }

    const aspect = aspectOf(target)
    const custom = opts.value.height === -1
    const width = custom
      ? evenSize(opts.value.customWidth, 1920)
      : opts.value.height && aspect.height
        ? Math.round((opts.value.height * aspect.width) / aspect.height / 2) * 2
        : 0
    const height = custom ? evenSize(opts.value.customHeight, 1080) : opts.value.height || 0

    // 刷新率同理：档位直接用，自定义取那个数字框，0 表示跟随屏幕。
    const customFps = Math.round(Number(opts.value.customFps) || 0)
    const fps = opts.value.fps === -1 ? (customFps > 0 ? customFps : 60) : opts.value.fps || 0

    // 直通上游的那条不改画面参数：送了也是被忽略，不如留空让节点照原样转发。
    const fixed = target.videoMode === 'passthrough'

    const res = await api.query<StartSessionResponse>('/api/sessions/start', {
      // 一条 Target 一路会话：nodeId 说明在哪台机器，targetId 说明开在它的哪个入口。

      targetId: target.id,
      codec: opts.value.codec || undefined,
      fps: fixed ? undefined : fps,
      width: fixed ? undefined : width,
      height: fixed ? undefined : height || undefined,
      bitrateKbps: opts.value.bitrateKbps || undefined,
      hdr: opts.value.hdr,
      startCommand: opts.value.startCommand || undefined,
      stopCommand: opts.value.stopCommand || undefined,
    })
    if (res.data) {
      // 用节点真正编码的格式：GPU 没有 AV1 时它会退到 HEVC/H.264，
      // 这里还按用户选的那个建解码器，第一帧就黑屏。
      router.push({
        name: 'stream',
        params: { sessionId: res.data.sessionId },
      })
    }
  } catch (err: any) {
    error.value = err?.message || '启动失败'
    closeTransit('启动失败')
  } finally {
    starting.value = ''
  }
}

/**
 * 接过一条已经在跑的会话：先向网关要一份票（join 会签新票据），再带着票进串流页 ——
 * 票已经在手上了，串流页就不用再 join 一次。
 *
 * 不是"加入"，是"接管"：一台机器同时只服务一台设备，正在看的那台会被网关顶下线
 * （它会收到 `taken_over` 并回到这个页面）。要多个人一起看，走分享链接。
 */
async function join(target: HostItem) {
  // 卡片只有网关 Id：会话由网关按 targetId 反查。

  const key = targetKey(target)
  starting.value = key
  error.value = ''
  beginTransit(`正在接管 ${target.name || target.id}`)
  try {
    const res = await api.query<StartSessionResponse>('/api/sessions/join', { id: target.id })
    const info = res.data
    if (info) {
      router.push({
        name: 'stream',
        params: { sessionId: info.sessionId },
        query: {
          ws: info.wsUrl,
          viewer: info.viewerId,
          codec: info.codec,
          enc: info.encoder,
          w: String(info.width ?? 0),
          h: String(info.height ?? 0),
        },
      })
    }
  } catch (err: any) {
    error.value = err?.message || '接管失败'
    closeTransit('接管失败')
  } finally {
    starting.value = ''
  }
}

// ── 后台刷新 ─────────────────────────────────────────────────────────────────
//
// 页面上没有刷新按钮：手动刷新和定时刷新做的是同一件事，少一个按钮就少一次误点，
// 也少一个"忘了点所以看到旧状态"的来源。
//
// 每 15 秒把三样东西一起刷：库里的主机清单、每条 Target 的在线/占用、壁纸
// （壁纸每 5 轮强制重取一次——它变得很慢，没必要每 15 秒去问节点要一张图）。
//
// 三种情况跳过这一轮：
//   · 页面在后台（document.hidden）：为看不见的界面去唤醒节点没有意义；
//   · 正在发起串流（starting）：别和 start() 抢着改卡片；
//   · 上一轮还没回来：探测慢的时候不叠加请求。

const REFRESH_MS = 15000

let refreshing = false

async function autoRefresh() {
  if (refreshing || starting.value || document.hidden) return

  refreshing = true
  try {
    await load()
  } finally {
    refreshing = false
  }
}

/** 回到前台立刻刷一次：后台那段时间里的状态已经旧了。 */
function onVisibilityChange() {
  if (!document.hidden) void autoRefresh()
}

onMounted(() => {
  void load()
  void loadPresets()

  timer = setInterval(() => void autoRefresh(), REFRESH_MS)
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
})
</script>

<style scoped>
/* 自定义分辨率：宽 × 高，两个小输入框 */
.custom-res {
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: flex-end;
}

.custom-res input {
  width: 78px;
  padding: 8px 10px;
  text-align: center;
}

/* 折叠开关：和上面那些选项同一行，靠右 */
.adv-toggle {
  margin-left: auto;
  align-self: flex-end;
  padding: 4px 10px;
  font-size: 12px;
  color: var(--muted);
  background: transparent;
  border-color: var(--line);
}

.adv-toggle:hover:not(:disabled) {
  color: var(--text);
  border-color: var(--line-hi);
  box-shadow: none;
  transform: none;
}

.adv-toggle .caret {
  margin-left: 6px;
  opacity: 0.8;
}

/* 串流参数面板：页面顶部一块，选好的这套跟着下面点中的那张卡走 */
.opt-panel {
  gap: 10px;
  padding: 12px 14px;
  margin-bottom: 18px;
  border-radius: 12px;
  border: 1px solid var(--line);
  background: rgba(8, 13, 22, 0.6);
}

/* 一张卡就是一个 Target 的一张壁纸：名字、状态、规格压在图上 */
.host-card {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: 14px;
  overflow: hidden;
  cursor: pointer;
  border: 1px solid var(--line);
  background: #0a1018;
  transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.25s ease;
  animation: fadeUp 0.3s ease both;
}

.host-card:hover {
  transform: translateY(-3px);
  border-color: var(--line-hi);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.55), 0 0 26px rgba(51, 225, 255, 0.18);
}

.host-card:hover .host-bg { transform: scale(1.04); }

/* 现在不能点的那些（占用中、唤醒中、离线、占位）：别让手形光标许诺一件做不到的事 */
.host-card.plain { cursor: default; }

.host-card.plain:hover {
  transform: none;
  box-shadow: none;
}

/* 离线暗一些：它还是这张卡，只是现在开不了 */
.host-card.off { opacity: 0.6; }

.host-bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.5s ease;
}

.host-bg-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: radial-gradient(600px 300px at 50% 30%, rgba(51, 225, 255, 0.12), transparent 70%), #0a1018;
  color: var(--muted);
  font-size: 13px;
}

.host-bg-empty strong { color: var(--text); font-size: 15px; letter-spacing: 0.04em; }

/* 离线的那块底板：比"加载中"更暗更灰，一眼看出不是"还没好"而是"现在没有" */
.host-bg-empty.off {
  background:
    repeating-linear-gradient(
      135deg,
      rgba(255, 255, 255, 0.014) 0 12px,
      transparent 12px 24px
    ),
    radial-gradient(520px 260px at 50% 35%, rgba(120, 140, 170, 0.09), transparent 72%),
    #070a11;
}

.host-bg-empty.off strong {
  color: var(--muted);
}

.host-bg-empty.off span {
  letter-spacing: 0.1em;
  font-size: 12px;
}

/* 文字压在左上：名字在左上角，右下留给画面本身 */
.host-shade {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to bottom,
    rgba(2, 5, 10, 0.85) 0%,
    rgba(2, 5, 10, 0.18) 30%,
    transparent 55%,
    rgba(2, 5, 10, 0.55) 88%,
    rgba(2, 5, 10, 0.8) 100%
  );
}

.host-status {
  position: absolute;
  top: 10px;
  right: 10px;
  display: flex;
  gap: 6px;
}

/* 压在壁纸上：垫一层模糊暗底，绿的黄的才看得清 */
.host-status .badge {
  background: rgba(4, 8, 14, 0.62);
  border-color: rgba(255, 255, 255, 0.18);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
}

/* 类型角标用同一块暗底，只是换个颜色说"这是什么" */
.host-status .badge.kind { color: var(--accent); }

.host-title {
  position: absolute;
  left: 14px;
  top: 11px;
  /* 右上角是徽章的地盘（类型 + 状态），名字长了也不要压过去 */
  right: 150px;
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 这条 Target 挂在哪台节点上：一台机器可以有好几个入口 */
.host-sub {
  position: absolute;
  left: 14px;
  top: 36px;
  right: 14px;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 一句话副标题：它是什么规格，以及现在为什么不能用 */
.host-detail {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 46px;
  margin: 0;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.host-foot {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 11px;
  display: flex;
  align-items: center;
  gap: 8px;
}

/* 卡上的按钮要小一号：它压在图上，占的是画面本身的位置 */
.host-foot button {
  padding: 4px 12px;
  font-size: 12.5px;
}
</style>












