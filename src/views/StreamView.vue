<template>
  <div class="stage" :class="[scaleMode, { locked }]">
    <!--
      视频走 RTP 时这个 canvas 不再画东西，但**不能隐藏**：鼠标、键盘、指针
      锁定全都绑在它身上。改成透明覆盖在 video 上面，事件照收，画面由 video 出。
    -->
    <canvas
      ref="canvas"
      tabindex="0"
      :class="[scaleMode, { transparent: rtpActive }]"
      @contextmenu.prevent
    />

    <!-- 视频走 RTP 轨道时由浏览器自己解码，这里只负责显示 -->
    <video
      ref="rtpVideo"
      class="rtp-video"
      :class="[scaleMode, { hidden: !rtpActive || phase !== 'ready' }]"
      autoplay
      muted
      playsinline
    />

    <!-- 连接进度由全局那层幕负责（transition.ts），这里不再单画一个遮罩。
         画面要等两条通道都通了才露出来，否则用户看到一个能看不能动的窗口。 -->

    <!-- 锁定鼠标后系统光标被浏览器收走，这里不再自己画一个箭头：
         锁定等于"视角跟着手走"，画上去的箭头只会和画面里的东西对不上。 -->

    <!-- 顶部工具条：只在动鼠标时出现，静止后让位给画面 -->
    <div class="chrome top" :class="{ visible: showTop }">
      <span class="badge" :class="state === 'streaming' ? 'on' : 'off'">{{ stateLabel }}</span>
      <span
        v-if="pathKind && state === 'streaming'"
        class="badge"
        :class="pathKind === 'p2p' ? 'on' : 'off'"
        title="媒体实际走的路径：P2P 直连，或经网关中继"
      >{{ pathKind === 'p2p' ? 'P2P' : '中继' }}</span>
      <span class="meta mono">{{ codecLabel }}</span>
      <span class="spacer"></span>
      <button
        v-if="state === 'streaming' || state === 'connecting'"
        class="chip"
        :disabled="awaitingPath"
        title="经由网关中继，或改回直连（会短暂黑屏）"
        @click="togglePath"
      >{{ awaitingPath ? '切换中…' : forcedRelay ? '恢复直连' : '强制中继' }}</button>
      <span class="seg" :title="keysFor('toggle-scale')">
        <button :class="{ on: scaleMode === 'native' }" @click="setScale('native')">1:1</button>
        <button :class="{ on: scaleMode === 'scale' }" @click="setScale('scale')">缩放</button>
      </span>
      <button class="chip" :title="keysFor('toggle-fullscreen')" @click="toggleFullscreen">{{ fullscreen ? '退出全屏' : '全屏' }}({{ keyHint('toggle-fullscreen') }})</button>
      <button class="chip" :title="keysFor('toggle-mouse-mode')" @click="togglePointerLock">{{ locked ? '释放鼠标' : '锁定鼠标' }}({{ keyHint('toggle-mouse-mode') }})</button>
      <button class="chip" :title="keysFor('toggle-stats')" @click="showStats = !showStats">{{ showStats ? '隐藏性能' : '显示性能' }}({{ keyHint('toggle-stats') }})</button>
      <button class="chip" :title="keysFor('toggle-help')" @click="showHelp = !showHelp">快捷键({{ keyHint('toggle-help') }})</button>
      <button v-if="!guest" class="chip" @click="shareOpen = true">分享</button>
      <button class="chip danger" :title="keysFor('stop-session')" @click="stopSession">
        {{ guest ? '离开' : '退出串流' }}({{ keyHint('stop-session') }})
      </button>
    </div>

    <!-- 监控窗口：跟着工具条一起藏，但自己也有出口（标题栏的 ×，或 S）。
         全屏排查完想把它收掉时，鼠标不一定在手边 —— 键盘那条路必须通。 -->
    <section v-if="showStats" class="stats-card mono" :style="cardStyle">
      <header @pointerdown="startDrag">
        <span>性能</span>
        <span class="spacer"></span>
        <button class="close" title="关闭（S）" @pointerdown.stop @click="showStats = false">×</button>
      </header>
      <div v-for="row in statsRows" :key="row.label" class="stat-row">
        <span class="stat-label">{{ row.label }}</span>
        <span class="stat-value">{{ row.value }}</span>
      </div>
    </section>

    <!-- 底部：音量 + 运行状态 -->
    <div class="chrome bottom" :class="{ visible: showBottom }">
      <button class="chip" :title="keysFor('toggle-mute')" @click="toggleMute">
        {{ muted || volumePercent === 0 ? '🔇' : '🔊' }}({{ keyHint('toggle-mute') }})
      </button>
      <input
        v-model.number="volumePercent"
        class="vol"
        type="range"
        min="0"
        max="100"
        step="1"
        @input="applyVolume"
      />
      <span class="meta mono">{{ volumePercent }}%</span>
      <span class="spacer"></span>
      <button class="chip" :title="keysFor('toggle-log')" @click="showLog = !showLog">{{ showLog ? '收起日志' : '日志' }}({{ keyHint('toggle-log') }})</button>
    </div>

    <pre v-if="showLog" class="log mono">{{ log.join('\n') }}</pre>

    <!-- 快捷键面板：串流时鼠标被主机接管，这份清单是唯一的"说明书" -->
    <section v-if="showHelp" class="stats-card shortcut-card mono">
      <header>
        <span>快捷键</span>
        <span class="spacer"></span>
        <button class="close" title="关闭" @click="showHelp = false">×</button>
      </header>
      <div v-for="row in SHORTCUTS" :key="row.action" class="stat-row">
        <span class="stat-label">{{ row.label }}</span>
        <span class="stat-value">{{ row.keys }}</span>
      </div>
    </section>

    <div v-if="!interacted" class="hotkey-hint">{{ keysFor('toggle-toolbar') }} 显示工具栏</div>

    <div v-if="inputReady && !interacted" class="hint">点击画面开始操作 · {{ keysFor('toggle-help') }} 查看快捷键</div>
      <p v-if="error" class="banner error">{{ error }}</p>

    <audio ref="audio" autoplay playsinline />

    <ShareDialog :open="shareOpen" :session-id="sessionId" @close="shareOpen = false" />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSimApi } from '@simcu/simapi/pinia'
import { FrameAssembler, avcCodecFromAnnexB, hevcCodecStringsFromAnnexB } from '../stream/frames'
import type { AssembledFrame } from '../stream/frames'
import ShareDialog from '../components/ShareDialog.vue'
import { InputEncoder, modifierMask, parseCursor, parseCursorPosition, startGamepadLoop } from '../stream/input'
import { SHORTCUTS, isOurPrefix, keyHint, keysFor, matchShortcut } from '../stream/shortcuts'
import type { StreamAction } from '../stream/shortcuts'
import { showToast } from '../toast'
import {
  closeTransit,
  ensureTransit,
  failTransit,
  finishTransit,
  setTransitSteps,
  type StepState,
} from '../transition'
import type { IceDto, StartSessionResponse, TurnDto } from '../types'

const api = useSimApi()
const route = useRoute()
const router = useRouter()

const sessionId = String(route.params.sessionId ?? '')

// 会话参数不再堆在地址栏里：主机页跳进来时先取一次，刷新或直接打开时向网关
// 再要一份（/api/sessions/join 会签新票据、给新观众身份，所以刷新能续上）。
const viewerId = ref(String(route.query.viewer ?? ''))
const wsUrl = ref(String(route.query.ws ?? ''))

// 分享进来的访客：地址里带着完整入场券（ws/viewer/codec），没有账号，
// 也没有"结束会话"这种操作的资格 —— 他只能离开。
const guest = ref(route.query.guest === '1')
const shareToken = ref(String(route.query.token ?? ''))
const shareOpen = ref(false)

// The node reports the codec in its own spelling ("H.264", "AV1"); everything
// below compares it against these three words, so normalise once instead of
// guessing wrong and configuring an H.264 decoder for an AV1 stream.
const codecName = ref('h264')
const encoderName = ref('')
/** What the node said it encodes, before a single frame arrives. */
const streamWidth = ref(0)
const streamHeight = ref(0)

/**
 * 画面怎么放进窗口：
 *
 *   native —— 1:1：视频区域就是渲染分辨率的像素尺寸（2560×1440 就占 2560×1440），
 *             不缩放。窗口比它小就被舞台居中裁掉两边，换来像素级清晰。
 *   scale  —— 缩放：整幅画面按窗口等比缩放，显示区域仍然完整对应分辨率，
 *             只是整体缩放。分辨率本身从不改变，主机收到的坐标永远是帧坐标。
 */
type ScaleMode = 'native' | 'scale'

const SCALE_KEY = 'yuyou-scale'

function storedScaleMode(): ScaleMode {
  // 老版本存的是 fit / fill：都归到"缩放"（它们都是按窗口缩放，只是裁不裁边）。
  return localStorage.getItem(SCALE_KEY) === 'native' ? 'native' : 'scale'
}

const scaleMode = ref<ScaleMode>(storedScaleMode())

function setScale(mode: ScaleMode) {
  if (scaleMode.value === mode) return
  scaleMode.value = mode
  localStorage.setItem(SCALE_KEY, mode)

  // 切到 1:1 从左上角开始看：此时画面可能比窗口大，不重置的话会停在
  // 上一次的滚动位置（或者被布局变化带到一个莫名其妙的地方）。
  if (mode === 'native') {
    void nextTick(() => {
      canvas.value?.parentElement?.scrollTo(0, 0)
    })
  }
}

/** V 键在两种模式之间来回切：1:1 ↔ 缩放。 */
function toggleScale() {
  setScale(scaleMode.value === 'native' ? 'scale' : 'native')
}

const CODEC_LABEL: Record<string, string> = { h264: 'H.264', hevc: 'HEVC', av1: 'AV1' }
// 只报编码格式，"· plugin" 那种来源标注不进界面：观众要的是"这是 H.264"，
// 后面的实现细节除了排障时打扰人没有别的用处。
const codecLabel = computed(
  () => CODEC_LABEL[codecName.value] ?? codecName.value.toUpperCase(),
)

function normalizeCodec(value: string | undefined): string {
  return String(value ?? 'h264')
    .toLowerCase()
    .replace(/\./g, '')
}

/** 把一份会话信息装进来：URL 里有就先用，没有就靠它。 */
function applySession(info: StartSessionResponse) {
  wsUrl.value = info.wsUrl || wsUrl.value
  viewerId.value = info.viewerId || viewerId.value
  codecName.value = normalizeCodec(info.codec)
  encoderName.value = info.encoder ?? ''
  streamWidth.value = info.width ?? 0
  streamHeight.value = info.height ?? 0
}

/** 参数不全（刷新、直接打开）时向网关要一份：join 会重新签票，所以能续上。 */
async function resolveSession() {
  // 分享链接带进来的观众：编码格式和尺寸都在地址里，直接照着建解码器，
  // 不走 /api/sessions/join（那个要账号）。
  if (wsUrl.value) {
    const query = route.query
    if (query.codec) codecName.value = normalizeCodec(String(query.codec))
    if (query.enc) encoderName.value = String(query.enc)
    if (query.w) streamWidth.value = Number(query.w) || 0
    if (query.h) streamHeight.value = Number(query.h) || 0
    return
  }

  try {
    const res = await api.query<StartSessionResponse>('/api/sessions/join', { id: sessionId })
    if (res.data) applySession(res.data)
  } catch (err: any) {
    // 连会话信息都拿不到：没有画面可给，也没有会话可结束（canStop=false）。
    failShell(err?.message || '会话不存在或已结束', false)
  }
}

type State = 'idle' | 'signaling' | 'connecting' | 'streaming' | 'closed'
const state = ref<State>('idle')
const error = ref('')
const log = ref<string[]>([])
const canvas = ref<HTMLCanvasElement | null>(null)
const rtpVideo = ref<HTMLVideoElement | null>(null)
/** 视频改由 RTP 轨道送来：canvas 让位，由 video 显示。 */
const rtpActive = ref(false)
const audio = ref<HTMLAudioElement | null>(null)
const muted = ref(false)

const showStats = ref(true)
const showLog = ref(false)
const showHelp = ref(false)
const fullscreen = ref(false)

/**
 * 连接走到哪一步了。
 *
 * media   —— 还在建媒体通道
 * control —— 媒体通了，正在建控制通道（画面这时仍然不露出来）
 * ready   —— 两条都通，才把画面给用户
 */
const phase = ref<'media' | 'control' | 'ready'>('media')

/* ── 幕上的步骤 ──────────────────────────────────────────────────────────────
 *
 * 步骤不写死：媒体直连不通会多出"建立媒体中继通道"这一行，控制同理；而媒体
 * 一旦走了中继，控制就直接建中继的（不试直连，省一次注定失败的 ICE）。
 * 所以由这里维护整张表，每变一次就整张送给幕。
 */
interface ShellStep {
  label: string
  state: StepState
  note?: string
}

const shellSteps = ref<ShellStep[]>([])

/** 媒体现在是不是走中继。控制的路径跟着它走。 */
const onRelay = computed(() => forcedRelay.value)

const mediaStepLabel = computed(() =>
  onRelay.value ? '建立媒体中继通道' : '建立媒体直连通道',
)
const controlStepLabel = computed(() =>
  onRelay.value ? '建立控制中继通道' : '建立控制直连通道',
)

function markShell(label: string, state: StepState, note?: string) {
  const existing = shellSteps.value.find(step => step.label === label)
  if (existing) {
    existing.state = state
    if (note !== undefined) existing.note = note
  } else {
    shellSteps.value.push({ label, state, note })
  }
  setTransitSteps(shellSteps.value)
}

const stateLabel = computed(
  () =>
    ({ idle: '未连接', signaling: '信令中', connecting: '连接中', streaming: '串流中', closed: '已断开' })[
      state.value
    ],
)

let socket: WebSocket | null = null
let pc: RTCPeerConnection | null = null
/**
 * 控制那条：只有键鼠/手柄的 DataChannel，没有 track。
 *
 * 和媒体分开是为了隔离 —— 视频的突发会把一条 PC 的发送队列占满，键鼠排在
 * 后面就是几十毫秒的输入延迟。两条各走各的 socket，视频再猛也碰不到它。
 */
let controlPc: RTCPeerConnection | null = null
let decoder: VideoDecoder | null = null
let pendingPeer = ''
/// How much of the ICE exchange actually happened: candidates we gathered, and
/// candidates the peer sent. A failed connection with zeros on either side says
/// where to look, which the state machine alone never does.
let ownIce = 0
let peerIce = 0
/// The same candidate, kept after it has been applied: a path switch builds a new
/// connection, which needs it again.
let peerCandidate = ''

/// A path switch is in flight: the gateway has been asked, and the current
/// connection stays up until its replacement offers.
let awaitingPath = false
let pendingRelay = false
let pathTimer: number | undefined
let frameCount = 0

// Input
let encoder: InputEncoder | null = null
let stopGamepads: (() => void) | null = null
const inputReady = ref(false)
const locked = ref(false)
const interacted = ref(false)
const cursorKind = ref('default')
/** The host's own cursor is drawn by us, so its visibility is ours to honour. */
const cursorVisible = ref(true)

const BUTTON_MAP: Record<number, number> = { 0: 1, 1: 2, 2: 3 }

const assembler = new FrameAssembler()

// ── 监控窗口的数据 ────────────────────────────────────────────────────────────
//
// 一行一个指标，和 moonlight-web 的统计卡一个样子：分辨率、帧率、码率、编码、
// 延迟、丢帧。前四项各自回答"我到底在看什么"，后两项回答"为什么卡"。
const fragments = ref(0)
const snapshot = ref({ fps: 0, mbps: 0, present: 0, link: 0, rtt: 0, lost: 0, queue: 0, keyframes: 0, asks: 0 })

/** RTP 那条路的速率，由 getStats 的两轮差值算出来。 */
const rtpRate = reactive({ fps: 0, mbps: 0, present: 0, dropped: 0 })
let rtpBytesSeen = 0
let rtpFramesSeen = 0
let rtpDroppedSeen = 0
let rtpSeenAt = 0

/**
 * 解码器是硬解还是软解、每帧花多少毫秒。
 *
 * 同一个 1080p120 的流：硬解 0.9 ms/帧能把 120 帧全解出来，软解 13 ms/帧只能
 * 解 70 帧、剩下的全丢——"为什么卡"十次有九次差在这一行上。所以面板得直接说。
 */
const decode = reactive({ kind: '', ms: 0 })

/** 从 inbound-rtp 的报告里认出解码器：Chrome 先报 powerEfficient，退到实现名。 */
function classifyDecoder(stat: any): string {
  const efficient = stat.powerEfficientDecoder
  if (efficient === true) return '硬解'
  if (efficient === false) return '软解'

  const name = String(stat.decoderImplementation ?? '').toLowerCase()
  if (!name) return ''
  if (name.includes('hardware') || name.includes('d3d11') || name.includes('external') ||
      name.includes('gpu') || name.includes('nvdec') || name.includes('qsv'))
    return '硬解'
  if (name.includes('ffmpeg') || name.includes('vpx') || name.includes('dav1d') ||
      name.includes('openh264') || name.includes('software') || name.includes('libvpx'))
    return '软解'
  return ''
}

/**
 * 硬解还是软解？WebRTC 的 inbound-rtp 在 Chrome/Edge 上**根本不报**
 * `decoderImplementation` 和 `powerEfficientDecoder`（实测两个字段都是 undefined），
 * 所以问另一个权威来源：`navigator.mediaCapabilities.decodingInfo`。
 *
 * 它回答的是"这种编码/分辨率/帧率/码率，这个浏览器会不会用高效（硬件）解码器"——
 * 正是我们要的那句话。每路流问一次，参数用协商出来的实际值。
 */
let decodeProbed = false

async function probeDecoder(width: number, height: number, fps: number, mbps: number, codec: string) {
  if (decodeProbed || decode.kind) return
  decodeProbed = true

  const contentType =
    codec === 'hevc' ? 'video/H265;codecs=hvc1.1.6.L120.B0'
    : codec === 'av1' ? 'video/AV1;codecs=av01.0.08M.08'
    : 'video/H264;codecs=avc1.4D401F'

  try {
    const info = await navigator.mediaCapabilities.decodingInfo({
      type: 'webrtc',
      video: {
        contentType,
        width: Math.max(2, width),
        height: Math.max(2, height),
        bitrate: Math.max(1, Math.round(mbps * 1e6)),
        framerate: Math.max(1, Math.round(fps)),
      },
    } as MediaDecodingConfiguration)

    decode.kind = info.powerEfficient ? '硬解' : '软解'
    note(`decoder: ${decode.kind} (powerEfficient=${info.powerEfficient}, smooth=${info.smooth})`)
  } catch (err: any) {
    // 这个接口在某些浏览器/配置上会拒（比如 fmtp 不认）。那就只剩实测耗时可用。
    note(`decoder probe refused: ${err?.message ?? err}`)
  }
}

/**
 * 问 WebRTC 要一次接收统计。
 *
 * 走 RTP 之后，帧不经过我们的 DataChannel 计数器，"帧率 / 码率"得从
 * inbound-rtp 的 framesDecoded / bytesReceived 推。两次采样求差，时间跨度
 * 太短就不更新——抖动会把数字晃得没法看。
 */
async function pollRtpStats() {
  if (!pc || pc.connectionState !== 'connected') return
  try {
    const report = await pc.getStats()
    const now = performance.now()

    report.forEach((stat) => {
      if (stat.type !== 'inbound-rtp' || stat.kind !== 'video') return

      const bytes = stat.bytesReceived ?? 0
      const frames = stat.framesDecoded ?? 0
      const seconds = (now - rtpSeenAt) / 1000

      // 分辨率：RTP 这条路没有 WebCodecs 的 image 可问，用接收端自己的报告。
      if (stat.frameWidth && stat.frameHeight)
        decodedSize.value = `${stat.frameWidth}×${stat.frameHeight}`

      // canvas 在 RTP 模式下只负责收事件，但 surfacePoint 要拿它的尺寸做换算，
      // 不跟着视频走的话坐标会整体偏移。
      const cv = canvas.value
      if (cv && stat.frameWidth && stat.frameHeight &&
          (cv.width !== stat.frameWidth || cv.height !== stat.frameHeight)) {
        cv.width = stat.frameWidth
        cv.height = stat.frameHeight
      }

      // 呈现延迟：帧在 jitter buffer 里平均排了多久。这就是"从到达到上屏"
      // 的那一段，也是最容易失控的一段。
      const emitted = stat.jitterBufferEmittedCount ?? 0
      if (emitted > 0 && stat.jitterBufferDelay)
        rtpRate.present = (stat.jitterBufferDelay / emitted) * 1000

      // 解码器：硬解还是软解 + 每帧平均耗时（累计值，比瞬时值稳）。
      //
      // WebRTC 自己报的实现名最准，有就用它；Chrome/Edge 现在通常什么都不报，
      // 那就问一次 mediaCapabilities（见 probeDecoder）。
      const known = classifyDecoder(stat)
      if (known) decode.kind = known
      else if (stat.frameWidth && stat.frameHeight && rtpRate.mbps > 0)
        void probeDecoder(stat.frameWidth, stat.frameHeight, rtpRate.fps || 60, rtpRate.mbps,
                          codecName.value)

      const decodedTotal = Number(stat.totalDecodeTime ?? 0)
      if (decodedTotal > 0 && frames > 0) decode.ms = (decodedTotal / frames) * 1000

      if (rtpSeenAt > 0 && seconds > 0.2) {
        rtpRate.fps = (frames - rtpFramesSeen) / seconds
        rtpRate.mbps = ((bytes - rtpBytesSeen) * 8) / seconds / 1e6

        // 丢帧也按秒报：RTP 这条路上"收到 116 帧、只解出 15 帧"时，面板上只写
        // "帧率 15"看不出丢在哪一段 —— 这一行说明解码器前面就已经丢掉了。
        const dropped = stat.framesDropped ?? 0
        rtpRate.dropped = (dropped - rtpDroppedSeen) / seconds
      }

      rtpBytesSeen = bytes
      rtpFramesSeen = frames
      rtpDroppedSeen = stat.framesDropped ?? 0
      rtpSeenAt = now
    })
  } catch {
    // 连接刚断时 getStats 会抛，下一次 tick 再试
  }
}

/// Which pair ICE actually nominated: a direct one, or one that goes through the
/// relay. Read from the statistics rather than assumed, because a failing direct
/// path is invisible until ICE gives up on it.
const pathKind = ref('')

/// The far end of that pair, as the browser sees it. A direct pair names the
/// machine; a relayed one names the relay, which is genuinely where the packets go.
const remoteEndpoint = ref('')

/// What the node was last asked to do. Only the node's policy has to change: with
/// a relay-only far end, every pair goes through the relay, so the browser can
/// stay on `all`.
const forcedRelay = ref(false)

/// `assigned` 里带回来的 ICE 参数，摊平成浏览器要的形状。会话中途换路径要重建
/// 连接，那时不必再向网关要一遍，所以留着它。
let lastIce: IcePlan | null = null
const decodedSize = ref('')

let bytesIn = 0
let presentMs = 0
let linkMs = 0
let rttMs = 0
let pingSentAt = 0
let lastPingSlot = -1
let lastIceSample = 0
let lastDrawn = 0
let lastBytes = 0
let lastTickAt = 0
let tickTimer: number | undefined

const cardStyle = ref<Record<string, string>>({})

const statsRows = computed(() => {
  const s = snapshot.value
  return [
    { label: '分辨率', value: decodedSize.value || '—' },
    { label: '帧率', value: `${s.fps.toFixed(0)} fps` },
    { label: '码率', value: `${s.mbps.toFixed(1)} Mbps` },
    { label: '编码', value: codecLabel },
    {
      label: '解码',
      // 「硬解 · 0.9 ms/帧」比单说"软解"有用：帧率上不去时，这一行直接说明白
      // 每帧花了多久、还剩多少余量。
      //
      // 有些 Chrome/WebView 不填 `powerEfficientDecoder` 和 `decoderImplementation`
      // （实测 WebView2 两个都是 null），那就只报耗时 —— 2.7 ms/帧 和 13 ms/帧
      // 之间的差别，本身就够说明问题了。
      value: decode.ms > 0
        ? `${decode.kind ? `${decode.kind} · ` : ''}${decode.ms.toFixed(decode.ms < 10 ? 1 : 0)} ms/帧`
        : decode.kind || '—',
    },
    { label: '路径', value: pathKind.value || '—' },
    { label: '对端', value: remoteEndpoint.value || '—' },
    { label: '呈现延迟', value: s.present ? `${s.present.toFixed(0)} ms` : '—' },
    { label: '网络延迟', value: s.link ? `${s.link.toFixed(0)} ms` : '—' },
    { label: '网关 RTT', value: s.rtt ? `${s.rtt.toFixed(0)} ms` : '—' },
    { label: '丢帧', value: `${s.lost} · 索要 ${s.asks}` },
    { label: '关键帧', value: `${s.keyframes}` },
    { label: '解码队列', value: `${s.queue}` },
  ]
})

function note(text: string) {
  log.value.push(text)
  if (log.value.length > 200) log.value.shift()
}

function draw(image: VideoFrame) {
  const element = canvas.value
  if (!element) return

  if (element.width !== image.displayWidth || element.height !== image.displayHeight) {
    element.width = image.displayWidth
    element.height = image.displayHeight
    decodedSize.value = `${image.displayWidth}×${image.displayHeight}`
  }

  element.getContext('2d')?.drawImage(image, 0, 0)
  // 走 WebCodecs 这条路时，画上去就是"画面出来了"。
  firstFrameSeen.value = true
  revealWhenReady()

  // Arrival → presented, in this browser: the chunk timestamp was set when the
  // picture came off the wire, so the difference is decode plus paint.
  const latency = performance.now() - image.timestamp / 1000
  if (latency >= 0 && latency < 5000) presentMs = presentMs ? presentMs * 0.8 + latency * 0.2 : latency
}

/**
 * AV1 codec strings for this stream's size.
 *
 * The level in the string says how large a picture may be: level 4.0 stops at
 * 2.36 M luma samples, and a 2580×1080 desktop is past it. Declared too low,
 * Chrome accepts the configure() and then refuses the very first picture with
 * "A key frame is required after configure()" — the same black canvas a missing
 * decoder gives, only harder to read. So the level comes from the size the node
 * reported, with the lower levels kept as fallbacks for platform decoders that
 * take nothing above them.
 */
function av1Candidates(): string[] {
  const pixels = streamWidth.value > 0 && streamHeight.value > 0 ? streamWidth.value * streamHeight.value : 0
  const level = pixels > 8912896 ? 15 : pixels > 2359296 ? 12 : 8
  const own = `av01.0.${String(level).padStart(2, '0')}M.08`
  return [own, 'av01.0.12M.08', 'av01.0.08M.08'].filter(
    (codec, index, all) => all.indexOf(codec) === index,
  )
}

/** Every spelling of this stream's format the browser might accept. */
function codecCandidates(data: Uint8Array): string[] {
  if (codecName.value === 'av1') return av1Candidates()
  if (codecName.value === 'hevc') return hevcCodecStringsFromAnnexB(data)
  return [avcCodecFromAnnexB(data) ?? 'avc1.640034']
}

function closeDecoder() {
  if (decoder && decoder.state !== 'closed') {
    try {
      decoder.close()
    } catch {
      // Already gone; nothing left to release.
    }
  }
  decoder = null
}

/**
 * Builds the decoder from the first keyframe, and says out loud when this
 * browser cannot decode the format the host settled on.
 *
 * A rejected configure() used to escape as an uncaught error and leave a black
 * canvas with keyframes still pouring in — the page has to report what it
 * cannot do instead of looping in silence.
 */
async function configureDecoder(data: Uint8Array): Promise<boolean> {
  const candidates = codecCandidates(data)

  for (const codec of candidates) {
    try {
      const support = await VideoDecoder.isConfigSupported({ codec, optimizeForLatency: true })
      if (!support.supported) {
        note(`decoder ${codec}: this browser says no`)
        continue
      }

      closeDecoder()
      awaitingKeyframe = false
      decoder = new VideoDecoder({
        output: (image) => {
          draw(image)
          image.close()
          frameCount++
        },
        error: (err) => {
          note(`decoder error: ${err.message}`)
          failShell(`解码失败：${err.message}`)
        },
      })

      decoder.configure({ codec, optimizeForLatency: true })
    } catch (err: any) {
      // Unsupported, or the string was refused: try the next spelling.
      note(`decoder ${codec}: ${err?.message ?? err}`)
      closeDecoder()
      continue
    }

    note(`keyframe: decoder ${codec} (${codecName})`)
    state.value = 'streaming'
    return true
  }

  const label = CODEC_LABEL[codecName.value] ?? codecName.value.toUpperCase()
  error.value = `这台浏览器的 WebCodecs 解不了 ${label} —— 回主机页换 H.264 或 AV1 再试`
  note(`decoder: nothing the browser accepts (tried ${candidates.join(', ')})`)
  return false
}

/// Frames the decoder may hold before the queue is thrown away. Anything deeper
/// than this is latency nobody will ever watch: at 60 fps, eight frames is already
/// 130 ms of delay, and the queue only grows when input outruns decode.
const DecodeBacklog = 8

/// Set after a reset: the decoder cannot continue from a delta frame, so input is
/// dropped until the next keyframe arrives.
let awaitingKeyframe = false
let droppedFrames = 0

function decodeFrame(frame: AssembledFrame) {
  const active = decoder
  if (!active || active.state !== 'configured') return

  if (awaitingKeyframe) {
    if (!frame.keyframe) return
    awaitingKeyframe = false
  }

  if (active.decodeQueueSize > DecodeBacklog) {
    // Behind and falling further behind. Resetting is the only way back: the
    // queued pictures are already stale, and draining them would take seconds.
    try {
      active.reset()
    } catch {
      // Already closed by an error; nothing to reset.
    }

    awaitingKeyframe = true
    droppedFrames++
    note(`decode: queue was ${active.decodeQueueSize}, dropped it — waiting for a keyframe`)
    requestKeyframeThrottled()
    return
  }

  try {
    active.decode(
      new EncodedVideoChunk({
        type: frame.keyframe ? 'key' : 'delta',
        timestamp: Math.round(performance.now() * 1000),
        data: frame.data,
      }),
    )
  } catch (err: any) {
    noteDecodeError(String(err?.message ?? err))
  }
}

/** The same refusal every frame is not news: say it once a second. */
let lastDecodeNote = ''
let lastDecodeAt = 0
function noteDecodeError(text: string) {
  const now = performance.now()
  if (text === lastDecodeNote && now - lastDecodeAt < 1000) return
  lastDecodeNote = text
  lastDecodeAt = now
  note(`decode: ${text}`)
}

let configuring = false
/** Set once no decoder here accepts the stream: stop asking for keyframes. */
let unsupported = false
let assembledOnce = false
let keyframeCount = 0
let keyframeAsks = 0

async function onVideoMessage(event: MessageEvent) {
  if (!(event.data instanceof ArrayBuffer)) return
  if (unsupported) return

  fragments.value++
  bytesIn += event.data.byteLength

  const frames = assembler.push(event.data)

  // A gap was found: the only repair is a fresh keyframe, and one ask is enough
  // for a while — asking per lost frame turns one loss into a keyframe storm.
  if (assembler.needsKeyframe) {
    assembler.needsKeyframe = false
    requestKeyframeThrottled()
  }

  for (const frame of frames) {
    if (frame.keyframe) keyframeCount++
    if (!assembledOnce) {
      assembledOnce = true
      note(`video: first picture ${frame.data.length} B, keyframe=${frame.keyframe}`)
    }

    if (!decoder || decoder.state !== 'configured') {
      if (!frame.keyframe) {
        // Nothing can be decoded until a picture arrives whole, and the stream
        // may well be mid-GOP when this viewer joins.
        requestKeyframeThrottled()
        continue
      }

      // One configure at a time; frames that arrive while it runs are stale next
      // to the keyframe that triggered it.
      if (configuring) continue
      configuring = true
      const ready = await configureDecoder(frame.data)
      configuring = false

      if (!ready) {
        unsupported = true
        return
      }
    }

    decodeFrame(frame)
  }
}

function requestKeyframe() {
  keyframeAsks++
  snapshot.value = { ...snapshot.value, asks: keyframeAsks }
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ v: 1, t: 'keyframe', data: {} }))
}

let lastKeyframeAsk = 0
function requestKeyframeThrottled() {
  const now = performance.now()
  if (now - lastKeyframeAsk < 500) return
  lastKeyframeAsk = now
  requestKeyframe()
}

function send(payload: unknown) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
}

function connect() {
  if (!wsUrl.value) {
    // 还没 join 过：没有会话可结束。
    failShell('缺少 wsUrl，请从「主机」页重新进入', false)
    return
  }

  state.value = 'signaling'
  socket = new WebSocket(wsUrl.value)

  socket.onopen = () => {
    note('signaling socket open')
    markShell('连接节点', 'done')
    markShell('协商参数', 'active')
  }

  socket.onmessage = async (event) => {
    let message: any
    try {
      message = JSON.parse(event.data)
    } catch {
      return
    }

    if (message.t === 'pong') {
      if (pingSentAt) rttMs = performance.now() - pingSentAt
      pingSentAt = 0
      return
    }

    if (message.t === 'assigned') {
      viewerId.value = message.data?.viewerId ?? viewerId.value
      // A new session always starts direct: the switch belongs to the session it
      // was made in.
      forcedRelay.value = false
      await openPeerConnection(icePlan(message.data?.ice, message.data?.turn))

      // The node's relayed address was decided by the gateway before either side
      // allocated: no candidate has to travel before checks can start.
      //
      // 空地址是正常情况，不是缺字段：网关没有可预知的中继地址（只配了 STUN），
      // 两端各收一套 host/srflx 候选，走标准 ICE 汇合。
      //
      // Kept, but not applied: injecting it in direct mode would let the relay
      // path win the nomination before the direct pair is even checked. It is
      // used only when a relayed path is asked for.
      //
      // Priority is a relay's (1 << 24), so a direct pair always outranks it.
      const address = String(message.data?.peerAddress ?? '')
      peerCandidate = address && message.data?.peerPort
        ? `candidate:1 1 udp 16777215 ${address} ${message.data.peerPort} typ relay`
        : ''
      pendingPeer = ''
      if (peerCandidate) note(`peer ${address}:${message.data?.peerPort} known up front`)
      else note('no preallocated peer address: standard ICE')
      return
    }

    if (message.t === 'sdp') {
      const which = String(message.data.channel ?? 'media')
      markShell('协商参数', 'done')

      // 控制那条：只有 DataChannel，没有 track，也不需要 pendingPeer 那一套。
      if (which === 'control') {
        if (!lastIce) return
        if (!controlPc) openControlConnection(lastIce)
        if (!controlPc) return
        try {
          await controlPc.setRemoteDescription({ type: 'offer', sdp: message.data.sdp })
          await flushIce('control', controlPc)
          const answer = await controlPc.createAnswer()
          await controlPc.setLocalDescription(answer)
          send({ v: 1, t: 'sdp', data: { channel: 'control', sdp: answer.sdp } })
          note('control answer sent')
        } catch (err: any) {
          note(`control sdp: ${err?.message ?? err}`)
          failShell(`控制通道信令失败：${err?.message ?? err}`)
        }
        return
      }

      // A path switch builds a new connection on the node. The old one is only
      // dropped once its replacement is actually here — closing first would turn
      // a request the gateway ignores into a dead picture.
      if (awaitingPath) {
        awaitingPath = false
        window.clearTimeout(pathTimer)
        forcedRelay.value = pendingRelay
        pc?.close()
        pc = null
        // 网关那边切路径会把两条 PC 都重建，本地也跟着放掉。
        controlPc?.close()
        controlPc = null
        padChannel = null
        pendingPeer = pendingRelay ? peerCandidate : ''
      }

      if (!pc) {
        if (!lastIce) return
        await openPeerConnection(lastIce)
      }
      if (!pc) return

      try {
        await pc.setRemoteDescription({ type: 'offer', sdp: message.data.sdp })
        await flushIce('media', pc)
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        send({ v: 1, t: 'sdp', data: { channel: 'media', sdp: answer.sdp } })
        note('answer sent')

        // Now that a remote description exists, the address the gateway gave us
        // can be used — checks start without waiting for a candidate to travel.
        if (pendingPeer) {
          try {
            await pc.addIceCandidate({ candidate: pendingPeer, sdpMLineIndex: 0 })
            note('peer candidate applied')
            pendingPeer = ''
          } catch (err: any) {
            note(`peer candidate refused: ${err?.message ?? err}`)
          }
        }
      } catch (err: any) {
        note(`sdp: ${err?.message ?? err}`)
        failShell(`信令失败：${err?.message ?? err}`)
      }
      return
    }

    if (message.t === 'ice') {
      const key = String(message.data.channel ?? 'media') === 'control' ? 'control' : 'media'
      const target = key === 'control' ? controlPc : pc
      if (!target) return

      // remoteDescription 还没设好：addIceCandidate 会抛，候选就永久丢了。
      // 存起来等 setRemoteDescription 之后再补（见 flushIce）。
      const candidate: RTCIceCandidateInit = {
        candidate: message.data.candidate,
        sdpMid: message.data.mid ?? '0',
      }
      if (!target.remoteDescription) {
        pendingIce[key].push(candidate)
        return
      }

      try {
        const raw = String(message.data.candidate ?? '')
        peerIce++
        if (peerIce <= 12) note(`ice <- ${raw.split(' ').slice(6).join(' ')}`)
        await target.addIceCandidate(candidate)
      } catch (err: any) {
        note(`ice: ${err?.message ?? err}`)
      }
      return
    }

    if (message.t === 'taken_over') {
      // 一张卡同时只服务一台设备：另一台已经接手了，这台回主机页并说明原因。
      // 多个人看同一路只能走分享链接，那条路不会走到这里。
      //
      // 和 `ended` 一样不在这里调 teardown：它会把 socket 关掉，而这条消息正跑在
      // socket 的回调里。路由换页时组件卸载，那边的收尾会做同样的事。
      showToast('这台设备已被另一台设备接管，串流已结束', 'info')
      state.value = 'closed'
      leaveBrowserShell()
      void router.replace({ name: 'hosts' })
      return
    }

    if (message.t === 'ended') {
      // 会话在对面结束了，串流期间的浏览器状态也得收：不收的话人还卡在全屏里。
      // failShell 里不调 teardown —— 它会把 socket 关掉，而这条消息正跑在
      // socket 的回调里。收尾由组件卸载承担。
      //
      // canStop=false：会话已经没了，失败幕上不再给「结束串流」。
      failShell(`会话结束：${message.data?.reason ?? '未知原因'}`, false)
      return
    }
  }

  socket.onclose = () => {
    note('signaling socket closed')
    if (state.value !== 'closed') state.value = 'closed'
  }
}

/// Asks the node to rebuild its connection relay-only (or back to direct). The
/// old connection is kept until the replacement's offer arrives, so a request that
/// goes nowhere costs nothing.
function togglePath() {
  requestPath(!forcedRelay.value)
}

function requestPath(relay: boolean) {
  if (!pc || awaitingPath) return
  if (state.value === 'closed' || state.value === 'idle') return

  pendingRelay = relay
  awaitingPath = true
  // The relayed path is the one that gets the head-start candidate.
  pendingPeer = relay ? peerCandidate : ''
  note(`path: requesting ${relay ? 'relay' : 'direct'}`)
  send({ v: 1, t: 'path', data: { relay } })

  pathTimer = window.setTimeout(() => {
    // No offer came back: the old connection is still running, so leave it alone
    // rather than leaving the viewer with a black screen.
    awaitingPath = false
    note('path: no new connection arrived, keeping the current one')
  }, 4000)
}

// ── 自动降级 ─────────────────────────────────────────────────────────────────
//
// p2p 是首选，不是承诺：对称 NAT、VPN 策略、主机防火墙都能让 host 对永远配不上。
// 所以直连一旦失败（或者迟迟连不上），自己切到中继 —— 「强制中继」按钮是另一件
// 事：p2p 连上了但不稳，人可以手动切过去兜底，那时就不再自动切回来。

/** 直连等多久还没 connected 就算失败。?icewatchdog=ms 可改，调试用。 */
const ICE_WATCHDOG_MS = Number(route.query.icewatchdog) > 0
  ? Number(route.query.icewatchdog)
  : 10000

/** 自动降级的次数上限，防止两端都坏时来回切。 */
const AUTO_FALLBACK_LIMIT = 2

let autoFallbacks = 0
let watchdogTimer: number | undefined

function stopWatchdog() {
  window.clearTimeout(watchdogTimer)
  watchdogTimer = undefined
}

function armWatchdog() {
  stopWatchdog()
  watchdogTimer = window.setTimeout(() => {
    // ICE 已经通了就别再判它"直连超时"—— 它只是还在等首帧。这里的看门狗
    // 盯的是"ICE 打不通"，不是"画面还没出来"。
    if (pc?.connectionState === 'connected') return
    if (state.value === 'streaming' || state.value === 'closed') return
    if (forcedRelay.value) return
    fallbackToRelay('直连超时')
  }, ICE_WATCHDOG_MS)
}

function fallbackToRelay(reason: string) {
  // 网关已经要求"只走中继"（ice.policy=relay）：没有可退的地方，别把同一件事
  // 再请求一遍，也别让人以为切一下就能好。
  if (lastIce?.policy === 'relay') {
    failShell(`中继没连上（${reason}）`)
    return
  }

  if (autoFallbacks >= AUTO_FALLBACK_LIMIT) {
    failShell(`直连和中继都没连上（${reason}）`)
    return
  }

  autoFallbacks++
  note(`path: ${reason} — switching to relay automatically (${autoFallbacks}/${AUTO_FALLBACK_LIMIT})`)
  // 直连那一行留着并标失败，另起一行"建立媒体中继通道"——用户要能看出
  // "直连试过了、不通，现在在走中继"，而不是盯着一句不变的文案干等。
  markShell('建立媒体直连通道', 'failed', '直连不通')
  markShell('建立媒体中继通道', 'active')
  requestPath(true)
}

/// 一份能直接交给 RTCPeerConnection 的 ICE 参数。`assigned` 有两种形状（新的
/// ice、旧的 turn 投影），先摊成这个再建连接，后面就不用记得是哪一种了。
interface IcePlan {
  servers: RTCIceServer[]
  policy: RTCIceTransportPolicy
  /// 中继服务器的地址；没有中继时是空串，统计卡上"对端"那一行也就不提它。
  relay: string
}

/// "turn:192.168.1.5:3478?transport=udp" → "192.168.1.5:3478"。
function serverAddress(url: string): string {
  if (!url) return ''
  return url.replace(/^turns?:/i, '').split('?')[0].trim()
}

/**
 * 把 assigned / join 里那一份 ICE 参数摊成浏览器要的形状。
 *
 * 新契约是 ice{servers[],policy}（§6.1），旧形状 turn{url,stun,user,pass} 只是
 * "列表里第一个 TURN 项"的投影。两种都认：一个还在跑旧 Agent 的节点不该因为前端
 * 只读新字段就连不上。
 */
function icePlan(ice?: IceDto | null, turn?: TurnDto | null): IcePlan {
  const servers: RTCIceServer[] = []
  let relay = ''

  for (const server of ice?.servers ?? []) {
    const urls = (server.urls ?? []).filter(Boolean)
    if (!urls.length) continue

    const entry: RTCIceServer = { urls: urls.length === 1 ? urls[0] : urls }
    // STUN 项没有凭据。带着空串去建连接会让 Chrome 当成"这台服务器要认证"。
    if (server.username) entry.username = server.username
    if (server.credential) entry.credential = server.credential
    servers.push(entry)

    // 同一个实例可能有 turn:/turns:/tcp 好几条，地址是同一个，取第一条就够显示。
    if (!relay) relay = serverAddress(urls.find(url => /^turns?:/i.test(url)) ?? '')
  }

  // 一条服务器都没给（网关没配中继，或者只配了 STUN）：退回旧投影。
  if (!servers.length && turn) {
    if (turn.stun) servers.push({ urls: turn.stun })
    if (turn.url) {
      servers.push({
        urls: turn.url,
        username: turn.user || undefined,
        credential: turn.pass || undefined,
      })
      relay = serverAddress(turn.url)
    }
  }

  return {
    servers,
    // policy=relay 时媒体必须过中继：浏览器这一侧也只能收集中继候选。
    policy: ice?.policy === 'relay' ? 'relay' : 'all',
    relay,
  }
}

/** 一行日志：有没有中继、这次要不要只走中继。 */
function describeIce(plan: IcePlan): string {
  const relay = plan.relay || 'no relay'
  return plan.policy === 'relay' ? `relay only via ${relay}` : `direct first, relay via ${relay}`
}

/** 手柄的通道。不可靠无序，和键鼠那条分开。 */
let padChannel: RTCDataChannel | null = null

/**
 * 还没等到 remoteDescription 的 ICE 候选。
 *
 * 两条 PC 各自开始收集候选，而 offer 之后紧跟着就是候选 —— 常常比前端的
 * setRemoteDescription 更早到。这时候 addIceCandidate 会抛 InvalidStateError，
 * 那个候选就永久丢了，ICE 于是永远打不通（表现是"控制通道连接失败"，而媒体
 * 那条只是运气好一点）。先存下来，等 remoteDescription 就位再补上。
 */
const pendingIce: Record<'media' | 'control', RTCIceCandidateInit[]> = { media: [], control: [] }

async function flushIce(key: 'media' | 'control', target: RTCPeerConnection) {
  const queued = pendingIce[key].splice(0)
  for (const candidate of queued) {
    try {
      await target.addIceCandidate(candidate)
    } catch (err: any) {
      note(`${key} ice (queued): ${err?.message ?? err}`)
    }
  }
}

function peerConfig(plan: IcePlan): RTCConfiguration {
  return {
    iceServers: plan.servers,
    // 直连和 SRFLX 本来就在列表里；网关要求"只走中继"时才收窄。
    iceTransportPolicy: plan.policy,
    bundlePolicy: 'max-bundle',
  }
}

/**
 * 两条都连通才算开始：只有画面没有键鼠，串流是没法用的。
 *
 * 媒体通了但控制还没通的时候停在 control 阶段 —— 画面这时候不该露出来，
 * 否则用户看到一个能看不能动的窗口，会以为是自己操作错了。
 */
function refreshStreaming() {
  const mediaOk = pc?.connectionState === 'connected'
  const controlOk = controlPc?.connectionState === 'connected'

  if (mediaOk && controlOk) {
    phase.value = 'ready'
    markShell(mediaStepLabel.value, 'done')
    markShell(controlStepLabel.value, 'done')
    markShell('等待画面', 'active')
    // 不在这里揭幕：两条 PC 说 connected 只代表 ICE 通了。等首帧上屏
    // 和输入通道 open 之后才由 revealWhenReady() 揭开。
    revealWhenReady()
    return
  }

  phase.value = mediaOk ? 'control' : 'media'
  // 幕上的进度跟着真实阶段走：媒体通了才轮到控制那一步。
  if (mediaOk) {
    // 媒体这条 ICE 已经通了：看门狗可以收了，它只负责"打不通"这一种情况。
    stopWatchdog()
    markShell(mediaStepLabel.value, 'done')
    markShell(controlStepLabel.value, 'active')
  }
  if (mediaOk || controlOk) state.value = 'connecting'
}

/**
 * 幕什么时候揭开：**画面真的上屏了、输入真的能发了**，而不是两条 PC 说
 * 自己 connected 就算数。
 *
 * connectionState 是 ICE 的事：SDP 对上了、候选通了它就报 connected，可是
 * 编码器可能还没出帧、输入通道可能还没 open。早揭一秒，用户看到的就是一块
 * 黑屏加上一个动不了的鼠标 —— 比继续转圈更让人以为坏了。
 */
const firstFrameSeen = ref(false)
const inputReadySeen = ref(false)

function revealWhenReady() {
  if (!firstFrameSeen.value || !inputReadySeen.value) return
  if (state.value === 'streaming') return

  markShell('等待画面', 'done')
  phase.value = 'ready'
  state.value = 'streaming'
  finishTransit()
  stopWatchdog()
}

function closePeers() {
  pc?.close()
  pc = null
  controlPc?.close()
  controlPc = null
  padChannel = null
}

/**
 * 连接走不下去：两条一起关掉，把原因摆在页面上。
 *
 * 只报错不关连接是最坏的一种 —— 用户看到一个半死的会话，只能刷新才行。
 *
 * @param canStop 这路会话是不是还活着。默认 true：绝大多数失败发生时节点还在
 *                编码、主机还被占着，失败幕上该给「结束串流」。而"会话已经结束"
 *                "根本没拿到会话"这类失败本来就没东西可结束，传 false 把它去掉。
 */
function failShell(message: string, canStop = true) {
  error.value = message
  state.value = 'closed'
  phase.value = 'media'
  stopWatchdog()
  closePeers()
  leaveBrowserShell()

  // 幕不揭开：失败就地报在进度画面上，落在正在走的那一步后面。
  //
  // 串流**中途**出的事（媒体/控制通道断开）此时幕早就揭开过了，`failTransit`
  // 会因为没有幕而什么都不做 —— 于是错误只剩下角落里一条横幅。所以先把它重新
  // 拉起来：那层全屏幕上有「返回主机列表」和「结束串流」两个出口。
  ensureTransit('串流中断')
  failTransit(message, canStop)
}

/**
 * 控制那条 PeerConnection：只承接键鼠和手柄的 DataChannel，不挂任何 track。
 *
 * 用和媒体那条一样的 ICE 配置 —— 同一块网卡、同样的中继策略。两条各自协商
 * 有可能一条直连、一条走中继，那样输入反而比画面更慢，而且很难看出来。
 */
function openControlConnection(plan: IcePlan) {
  if (controlPc) return

  note('control peer connection')
  controlPc = new RTCPeerConnection(peerConfig(plan))
  ;(window as unknown as { __yuyouControlPc?: RTCPeerConnection }).__yuyouControlPc = controlPc

  controlPc.onconnectionstatechange = () => {
    const now = controlPc?.connectionState
    note(`control peer connection: ${now}`)
    refreshStreaming()
    if (now === 'failed') {
      // 控制通道不通 = 看得见但动不了，等于不能用。两条一起收掉。
      failShell('控制通道没连上：键鼠和手柄不可用')
    }
  }

  controlPc.ondatachannel = (event) => {
    const channel = event.channel
    if (channel.label === 'input') {
      attachInput(channel)
      return
    }
    if (channel.label === 'pad') {
      channel.binaryType = 'arraybuffer'
      padChannel = channel
      encoder?.attachPad(channel)
      note('pad channel open')
    }
  }

  controlPc.onicecandidate = (event) => {
    if (!event.candidate) return
    ownIce++
    send({
      v: 1,
      t: 'ice',
      data: {
        channel: 'control',
        candidate: event.candidate.candidate,
        mid: event.candidate.sdpMid ?? '0',
      },
    })
  }
}

async function openPeerConnection(plan: IcePlan) {
  note(`peer connection (${describeIce(plan)})`)
  // 这一步的文案由当前路径决定：中继模式下直接就是"建立媒体中继通道"。
  markShell(onRelay.value ? '建立媒体中继通道' : '建立媒体直连通道', 'active')
  lastIce = plan
  pathKind.value = ''
  remoteEndpoint.value = ''

  pc = new RTCPeerConnection(peerConfig(plan))

  // 挂到 window 上：排查"画面不动"这类问题时，getStats() 是唯一能区分
  // "没收到包"和"收到了解不出"的手段，而它只能从 PeerConnection 上问。
  ;(window as unknown as { __yuyouPc?: RTCPeerConnection }).__yuyouPc = pc

  pc.onconnectionstatechange = () => {
    note(`peer connection: ${pc?.connectionState}`)
    if (pc?.connectionState === 'connecting') state.value = 'connecting'
    // Streaming is decided by the connection, not by the first keyframe: after a
    // path switch the decoder is already built, so no keyframe would ever set it
    // back and the page would sit on "连接中" with the switch button hidden.
    if (pc?.connectionState === 'connected') refreshStreaming()

    if (pc?.connectionState === 'failed') {
      note(`ice failed: own candidates ${ownIce}, peer candidates ${peerIce}`)

      // 直连失败就自己落中继，不该等人来点按钮。中继也失败时把两条一起收掉，
      // 别留一个半死的会话。
      if (!forcedRelay.value) fallbackToRelay('直连失败')
      else failShell('中继也不通：检查网关的 TURN 是否可达')
    }

    // connecting / disconnected 都交给看门狗：ICE 自己的超时太长，观众等不起。
    if (pc?.connectionState === 'connecting' || pc?.connectionState === 'disconnected') {
      if (!forcedRelay.value) armWatchdog()
    }
  }

  pc.ondatachannel = (event) => {
    if (event.channel.label === 'input') {
      attachInput(event.channel)
      return
    }
    if (event.channel.label !== 'video') return
    const channel = event.channel
    channel.binaryType = 'arraybuffer'
    channel.onopen = () => {
      note('video channel open')
      // A path switch builds a new PeerConnection on both ends, and the node's
      // frame numbering starts over with it. The assembler's cursor is still
      // where the old stream left it, so every frame of the new one would look
      // like an id that already went past — a picture that freezes on the switch
      // and never comes back. New channel, new numbering.
      assembler.reset()
      requestKeyframe()
    }
    channel.onclose = () => note('video channel closed')
    channel.onmessage = (event) => void onVideoMessage(event)
  }

  pc.ontrack = (event) => {
    if (event.track.kind === 'video') {
      // 视频走 RTP 轨道之后，解码和显示都交给浏览器。
      //
      // jitter buffer 是这条路上唯一的额外延迟来源，能压就压：WebRTC 默认为了
      // 抗抖动会攒 100-200ms，对串流来说太钝了。
      note('video track received (rtp)')
      const el = rtpVideo.value
      if (el) {
        // 只绑这一条 video 轨。
        //
        // `event.streams[0]` 是整条 PeerConnection 的流，里头还有音频轨。挂上
        // 去有两个后果：音频被播两遍（另一个 audio 元素在管），以及浏览器把
        // 它当成"带声音的视频"——没有用户手势就不许自动播放，于是画面永远
        // 停在 paused。
        el.srcObject = new MediaStream([event.track])
        void el.play().catch(() => {})

        // 第一帧真正进了解码器/上了屏才叫"画面出来了"。requestVideoFrameCallback
        // 是唯一能确认这件事的 API（目标平台都支持）。
        el.requestVideoFrameCallback(() => {
          firstFrameSeen.value = true
          revealWhenReady()
        })
      }

      // jitter buffer 交给浏览器自己管。
      //
      // 之前这里把它压成 0，想换最低延迟——结果是完全没有缓冲平滑，网络稍
      // 一抖就丢帧/停顿，画面一跳一跳的根本连不成片。低延迟的前提是画面先
      // 连贯；浏览器按实测抖动自适应，通常落在几十毫秒，比手设 0 好得多。
      rtpActive.value = true
      return
    }

    if (event.track.kind !== 'audio') return
    note('audio track received')
    attachAudio(event.streams[0] ?? new MediaStream([event.track]))
  }

  pc.onicecandidate = (event) => {
    if (!event.candidate) return
    ownIce++
    send({
      v: 1,
      t: 'ice',
      data: {
        channel: 'media',
        candidate: event.candidate.candidate,
        mid: event.candidate.sdpMid ?? '0',
      },
    })
  }
}

/** Audio arrives as a real RTP track: the browser decodes Opus by itself. */
function attachAudio(stream: MediaStream) {
  const element = audio.value
  if (!element) return

  element.srcObject = stream
  element.muted = muted.value
  element.volume = volumePercent.value / 100

  element.play().then(
    () => {
      note('audio: playing')
    },
    (err: any) => {
      // Chrome blocks playout until a gesture. The user already clicked to get
      // here, but a reload can land us before any interaction.
      note(`audio: needs a gesture (${err?.message ?? err})`)
    },
  )
}

// ── 音量 ─────────────────────────────────────────────────────────────────────

const VOLUME_KEY = 'yuyou-volume'
// Absent is not zero: Number(null) is 0, and a first visit that starts muted
// reads as a broken stream.
const storedVolume = localStorage.getItem(VOLUME_KEY)
const volumePercent = ref(
  storedVolume === null
    ? 80
    : Math.min(100, Math.max(0, Number.isFinite(Number(storedVolume)) ? Number(storedVolume) : 80)),
)

function applyVolume() {
  const element = audio.value
  if (element) element.volume = volumePercent.value / 100
  localStorage.setItem(VOLUME_KEY, String(volumePercent.value))
  // A slider dragged off zero is a request for sound, not a silent stream.
  if (volumePercent.value > 0 && muted.value) toggleMute()
}

function toggleMute() {
  muted.value = !muted.value
  if (audio.value) {
    audio.value.muted = muted.value
    if (!muted.value) void audio.value.play()
  }
}

// ── 全屏 / 工具条 ────────────────────────────────────────────────────────────

// 两条浮层平时完全不存在，按 Ctrl+Alt+Shift+A 才出现/收起：不挡画面，也不吃点击。
const showTop = ref(false)
const showBottom = ref(false)

function toggleToolbar() {
  const next = !(showTop.value || showBottom.value)
  showTop.value = next
  showBottom.value = next
}
function toggleFullscreen() {
  // 先抬键，再切全屏。
  //
  // 顺序很重要：全屏切换会让浏览器重建上下文，切换**过程中**按着的键的 keyup
  // 到不了页面（也没法保证 fullscreenchange 回调在正确的时机跑）。主机那边就
  // 永远以为 Alt 还按着——之后按什么都带着修饰键。
  //
  // 在切换动作发出**之前**主动补一次抬起，主机立刻回到干净状态，不依赖任何
  // 后续事件能不能送达。
  releaseModifiers()

  // 进全屏时把性能窗补开一次。
  //
  // 全屏之后工具条是收着的，性能窗是唯一还留在画面上的诊断面板；如果它之前
  // 被 S/× 关掉了，进全屏就只剩一块纯画面，看数据还得先摸出工具条再点一次。
  // 想在全屏里收起它，按 S 或点标题栏的 × 就行 —— 这里只是把默认值拉回"看得见"。
  if (!document.fullscreenElement) showStats.value = true

  if (document.fullscreenElement) void document.exitFullscreen()
  else void document.documentElement.requestFullscreen?.()
}

/**
 * 把修饰键全部抬起来。
 *
 * 全屏切换是浏览器的一次"上下文搬家"：切换过程中按着的键，它的 keyup 常常
 * 到不了页面。主机那边就永远以为 Ctrl/Alt/Shift 还按着——之后按什么都带着
 * 修饰键，游戏里表现为"全屏完就卡键"。切换前后主动补一次抬起，比等 keyup 可靠。
 */
function releaseModifiers() {
  if (!encoder) return
  // modifierMask 传 0：这里要的是"不带动任何修饰键的抬起"，否则主机收到的是
  // "Ctrl 仍按着的 Ctrl 抬起"，状态照样清不掉。
  for (const code of [18 /* Alt */, 17 /* Control */, 16 /* Shift */, 91 /* Meta */])
    encoder.key(false, code, 0)
}

function onFullscreenChange() {
  fullscreen.value = Boolean(document.fullscreenElement)
  // 切换之后再补一次：第一次是切换前发的，可能因为事件还在队列里而被覆盖；
  // 这一步把"切换过程中丢掉的 keyup"收尾。
  releaseModifiers()
}

// ── 监控窗口：每 500 ms 刷新一次，顺手算 ping ────────────────────────────────

/**
 * The selected ICE candidate pair's round trip, in milliseconds.
 *
 * This is the only latency here that is measured on the media's own path — the
 * browser to the node, through the relay — where the gateway ping only covers
 * the signalling socket. The peer connection carries no media tracks, but the
 * ICE agent underneath still pings the far end for us.
 */
/// "192.168.1.5:54321" — the address alone; brackets when it is IPv6. The
/// candidate type is left out on purpose: the row above already says p2p or
/// relay, and the type only restated it.
///
/// Chrome hides the browser's own addresses behind mDNS for privacy; an empty
/// address is that, not a missing reading.
function endpointLabel(candidate: any): string {
  if (!candidate) return ''
  const address = String(candidate.address ?? '')
  if (!address) return ''
  const host = address.includes(':') ? `[${address}]` : address
  return `${host}:${candidate.port ?? 0}`
}

async function sampleLinkRtt() {
  if (!pc) return
  try {
    const report = await pc.getStats()

    let best = 0
    const pairs: any[] = []

    report.forEach((entry: any) => {
      if (entry.type !== 'candidate-pair' || entry.state !== 'succeeded') return
      if (entry.nominated === false) return
      pairs.push(entry)
      const rtt = Number(entry.currentRoundTripTime)
      if (Number.isFinite(rtt) && rtt > 0 && (best === 0 || rtt < best)) best = rtt
    })
    if (best > 0) linkMs = best * 1000

    // The selected pair says which way the media is really going. A relayed
    // local candidate means the browser's own leg ends at the gateway; a relayed
    // remote one means the node's does. Either is enough to call it relayed.
    //
    // The nominated pair wins; taking whichever one succeeded first could describe
    // a pair ICE has already moved on from.
    const pair = pairs.find(entry => entry.nominated === true) ?? pairs[0]
    if (pair) {
      const local = report.get(pair.localCandidateId) as any
      const remote = report.get(pair.remoteCandidateId) as any
      const relayed = remote?.candidateType === 'relay' || local?.candidateType === 'relay'
      const next = relayed ? 'relay' : 'p2p'
      // One address. Direct: the peer's own. Relayed: the relay's — the per-viewer
      // relayed port is an implementation detail of that server, and the address
      // people act on is the relay itself.
      remoteEndpoint.value = relayed
        ? lastIce?.relay || endpointLabel(remote)
        : endpointLabel(remote)
      if (pathKind.value !== next) {
        pathKind.value = next
        note(`media path: ${next}`)
      }
    }
  } catch {
    // A closed peer throws here; the next tick simply has nothing to add.
  }
}

function tick() {
  const now = performance.now()
  const span = lastTickAt ? now - lastTickAt : 500
  lastTickAt = now

  // The ICE pair's round trip is the one number that measures the path the media
  // itself takes: browser → TURN relay → node. The gateway's ping rides a
  // different hop (the signalling socket), so both are shown.
  //
  // 必须在 RTP 分支之前采样：视频走 RTP 时下面会直接 return，而"这条路是直连
  // 还是中继"恰恰是那时候最该看清的（pathKind / 对端都只在这里被赋值）。
  if (now - lastIceSample > 2000) {
    lastIceSample = now
    void sampleLinkRtt()
  }

  // 视频走 RTP 时，帧和字节都不再经过我们自己那套 DataChannel 计数器，
  // 那些数会一直是 0。改问 WebRTC 自己：inbound-rtp 里 framesDecoded 和
  // bytesReceived 才是浏览器实际收到的量。
  if (rtpActive.value) {
    void pollRtpStats()
    snapshot.value = {
      fps: rtpRate.fps,
      mbps: rtpRate.mbps,
      present: rtpRate.present,
      link: linkMs,
      rtt: rttMs,
      // RTP 这条路上"丢帧"是浏览器自己在解码前丢掉的量（每帧算一次/秒），
      // 和 WebCodecs 那条路的 lostFrames 不是同一个计数器，但回答的是同一件事。
      lost: Math.round(rtpRate.dropped),
      queue: 0,
      keyframes: 0,
      asks: keyframeAsks,
    }
    return
  }

  const drawn = frameCount
  const fps = span > 0 ? ((drawn - lastDrawn) * 1000) / span : 0
  const mbps = span > 0 ? ((bytesIn - lastBytes) * 8) / (span / 1000) / 1e6 : 0
  lastDrawn = drawn
  lastBytes = bytesIn

  snapshot.value = {
    fps,
    mbps,
    present: presentMs,
    link: linkMs,
    rtt: rttMs,
    lost: assembler.lostFrames + droppedFrames,
    queue: decoder?.decodeQueueSize ?? 0,
    keyframes: keyframeCount,
    asks: keyframeAsks,
  }


  // Route latency to the gateway, once every two seconds. It is the one number
  // that separates "this link is slow" from "the host is slow to encode".
  const slot = Math.floor(now / 2000)
  if (slot !== lastPingSlot) {
    lastPingSlot = slot
    if (socket?.readyState === WebSocket.OPEN) {
      pingSentAt = performance.now()
      socket.send(JSON.stringify({ v: 1, t: 'ping', data: {} }))
    }
  }
}

function startDrag(event: PointerEvent) {
  if ((event.target as HTMLElement).classList.contains('close')) return
  const card = event.currentTarget as HTMLElement
  const rect = card.getBoundingClientRect()
  const offsetX = event.clientX - rect.left
  const offsetY = event.clientY - rect.top
  card.setPointerCapture(event.pointerId)

  const move = (e: PointerEvent) => {
    const x = Math.max(4, Math.min(window.innerWidth - rect.width - 4, e.clientX - offsetX))
    const y = Math.max(4, Math.min(window.innerHeight - rect.height - 4, e.clientY - offsetY))
    cardStyle.value = { left: `${x}px`, top: `${y}px`, right: 'auto' }
  }

  const up = () => {
    card.removeEventListener('pointermove', move)
    card.removeEventListener('pointerup', up)
  }

  card.addEventListener('pointermove', move)
  card.addEventListener('pointerup', up)
}

// ── Input ────────────────────────────────────────────────────────────────────

function attachInput(channel: RTCDataChannel) {
  channel.binaryType = 'arraybuffer'
  encoder = new InputEncoder(channel)
  // 手柄那条可能还没到（同一个 PC 上的两个通道，到达顺序不定）。
  if (padChannel) encoder.attachPad(padChannel)

  // 通道 open 才是"能操作了"。ondatachannel 触发时它可能还是 connecting。
  const ready = () => {
    inputReadySeen.value = true
    revealWhenReady()
  }
  if (channel.readyState === 'open') ready()
  else channel.onopen = ready
  inputReady.value = true
  note('input channel open — keyboard, mouse and gamepads are taken over')
  stopGamepads = startGamepadLoop(encoder, note)

  // The agent tells the viewer what pointer to show; the viewer draws its own.
  channel.onmessage = (event: MessageEvent) => {
    if (!(event.data instanceof ArrayBuffer)) return

    // 主机指针的位置上报。锁定模式不再画软光标，所以这里只把它当成
    // "这个包是位置消息"吃掉，免得它掉到下面的光标形状处理里去。
    if (parseCursorPosition(event.data)) return

    const cursor = parseCursor(event.data)
    if (!cursor) return

    cursorVisible.value = cursor.visible
    const element = canvas.value
    if (element) element.style.cursor = cursor.visible ? cursor.kind || 'default' : 'none'
    if (cursor.kind !== cursorKind.value) {
      cursorKind.value = cursor.kind || 'default'
      note(`cursor: ${cursorKind.value}`)
    }
  }

  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('keyup', onKeyUp, true)

  // 鼠标的按下一律在 window 上接。
  //
  // 以前 pointerdown 只绑在 canvas 上：按住右键时浏览器会把后续事件导到
  // 别处（上下文菜单、拖拽判定），canvas 就收不到左键的按下——打游戏时
  // 表现成"按住右键瞄准，左键开不了枪"。事件源统一到 window，再用
  // surfacePoint 判断落点是否在画面内，就不受元素边界影响。
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  document.addEventListener('pointerlockchange', onPointerLockChange)

  const element = canvas.value
  element?.addEventListener('pointermove', onPointerMove)
  element?.addEventListener('wheel', onWheel, { passive: false })
}

function detachInput() {
  window.removeEventListener('keydown', onKeyDown, true)
  window.removeEventListener('keyup', onKeyUp, true)
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('pointerup', onPointerUp)
  document.removeEventListener('pointerlockchange', onPointerLockChange)

  const element = canvas.value
  element?.removeEventListener('pointermove', onPointerMove)
  element?.removeEventListener('wheel', onWheel)

  stopGamepads?.()
  stopGamepads = null
  encoder = null
  inputReady.value = false
}

/** 把快捷键映射成动作。每个动作都有对应的工具条按钮，这里只是第二个入口。 */
function applyAction(action: StreamAction) {
  switch (action) {
    case 'toggle-fullscreen':
      toggleWindowFullscreen()
      break
    case 'stop-session':
      void stopSession()
      break
    case 'release-mouse':
      setMouseMode('free')
      break
    case 'toggle-mouse-mode':
      setMouseMode(locked.value ? 'free' : 'locked')
      break
    case 'toggle-toolbar':
      toggleToolbar()
      break
    case 'toggle-scale':
      toggleScale()
      break
    case 'toggle-stats':
      showStats.value = !showStats.value
      break
    case 'toggle-mute':
      toggleMute()
      break
    case 'volume-up':
      bumpVolume(10)
      break
    case 'volume-down':
      bumpVolume(-10)
      break
    case 'toggle-log':
      showLog.value = !showLog.value
      break
    case 'toggle-help':
      showHelp.value = !showHelp.value
      break
  }
}

function bumpVolume(delta: number) {
  volumePercent.value = Math.min(100, Math.max(0, volumePercent.value + delta))
  // applyVolume 顺手把"音量从 0 拉起来"当成取消静音，这里借用同一个判断。
  applyVolume()
}

function onKeyDown(event: KeyboardEvent) {
  // 只有**真正匹配到已定义快捷键**的那一下才拦截。
  //
  // 以前是"Ctrl+Alt+Shift 命名空间整个吃掉"，连这三个修饰键自己的 down/up
  // 都不外送。后果是主机不知道 Ctrl 按着——Ctrl+空格 变成单纯的空格；
  // 松手时 keyup 也被吞，主机以为键还按着，整组按键从此卡死。
  //
  // 现在：修饰键照常转发，只有组合的最后一下（M、S、Q…）被吃掉。
  const shortcut = isOurPrefix(event) ? matchShortcut(event) : undefined
  if (shortcut) {
    event.preventDefault()
    event.stopPropagation()
    interacted.value = true
    if (!event.repeat) applyAction(shortcut.action)
    return
  }

  if (!encoder) return

  // 剩下的一个都不留给本地：F5 刷新、F12 调试器、Ctrl+W 关标签、Alt+Tab 切窗口、
  // Win 键开开始菜单——这些在串流里都该是主机的事。Keyboard Lock 负责让浏览器
  // 放手（见 lockKeyboard），preventDefault 负责让页面自己不做默认动作。
  event.preventDefault()
  event.stopPropagation()
  interacted.value = true

  // Typematic is Windows' job on the host; forwarding repeats would double it.
  if (event.repeat) return
  encoder.key(true, event.keyCode, modifierMask(event))

  // 键盘锁会在某些情况下自己掉（focus 变化、长按 Esc），掉一次补一次。
  if (!keyboardLocked) void lockKeyboard()
}

function onKeyUp(event: KeyboardEvent) {
  // 只挡住那一下被 keydown 吃掉的快捷键，其余一律转发。
  //
  // 修饰键的 keyup 必须送出去：以前这里是"整个命名空间都拦"，于是松开
  // Ctrl+Alt+Shift 时那三个 keyup 全丢，主机以为键还按着——后面无论再按
  // 什么都是"带修饰键"的，整组按键卡死。
  const shortcut = isOurPrefix(event) ? matchShortcut(event) : undefined
  if (shortcut) {
    event.preventDefault()
    event.stopPropagation()
    return
  }

  if (!encoder) return
  event.preventDefault()
  event.stopPropagation()
  encoder.key(false, event.keyCode, modifierMask(event))
}

/** Canvas pixel coordinates → the reference surface the agent rescales from. */
/**
 * 鼠标位置 → 画面坐标。
 *
 * 元素边界就是画面边界：grid 把 canvas 和 video 叠在同一个单元里，两者的
 * 内在尺寸都是帧尺寸（canvas 的 width/height 跟着视频分辨率走），
 * max-width/height: 100% 负责按窗口缩放。所以这里只需一次线性映射，
 * 黑边是容器背景，压根不在元素范围内。
 */
function surfacePoint(event: PointerEvent) {
  const element = canvas.value
  if (!element) return null

  const rect = element.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return null
  if (!element.width || !element.height) return null

  // 缩放模式下元素盒子是窗口，画面按 object-fit: contain 等比缩放并居中，盒子
  // 不等于画面；1:1 模式下元素盒子就是画面本身。用同一个"可见内容盒"算法把两种
  // 情况统一：先求内容相对元素的缩放，再还原客户端坐标，最后映射到帧坐标。
  const scale = Math.min(rect.width / element.width, rect.height / element.height)
  const contentWidth = element.width * scale
  const contentHeight = element.height * scale
  const left = rect.left + (rect.width - contentWidth) / 2
  const top = rect.top + (rect.height - contentHeight) / 2

  const x = (event.clientX - left) / scale
  const y = (event.clientY - top) / scale

  if (x < 0 || y < 0 || x > element.width || y > element.height) return null

  return { x, y, width: element.width, height: element.height }
}

function onPointerDown(event: PointerEvent) {
  if (!encoder) return
  event.preventDefault()
  interacted.value = true
  canvas.value?.focus()

  // 只锁键盘，不抢全屏：点一下画面就把窗口顶成全屏太粗暴。
  // 要全屏走工具栏的「全屏」，锁定鼠标那条路径也会自己进（那是用户主动点的）。
  void lockKeyboard()

  const button = BUTTON_MAP[event.button]
  if (button) encoder.mouseButton(true, button)

  // Place the host pointer where the click landed before pressing.
  // 黑边上的按下不定位，但按键照发——不然点画面外再按键会整个失灵。
  if (!locked.value) {
    const point = surfacePoint(event)
    if (point) encoder.mouseAbsolute(point.x, point.y, point.width, point.height)
  }
}

function onPointerUp(event: PointerEvent) {
  if (!encoder) return
  const button = BUTTON_MAP[event.button]
  if (button) encoder.mouseButton(false, button)
}

function onPointerMove(event: PointerEvent) {
  if (!encoder) return
  interacted.value = true

  if (locked.value) {
    if (event.movementX || event.movementY) {
      // 锁定鼠标 = FPS 鼠标：把原始位移交给主机，由它按相对的 MOUSEEVENTF_MOVE 走。
      //
      // 这里以前是"先算一个假光标、再发绝对坐标"，而假光标被限制在画面内，
      // 于是指针推到边缘就定住不动了——在 FPS 里表现成"视角转一半就转不动"。
      // 绝对坐标适合桌面（点哪儿去哪儿），锁定视角恰恰要的是无止境的相对量。
      encoder.mouseRelative(event.movementX, event.movementY)
    }
    return
  }

  const point = surfacePoint(event)
  if (point) encoder.mouseAbsolute(point.x, point.y, point.width, point.height)
}

/**
 * Locking starts the host pointer at the middle of the picture.
 *
 * The host pointer stays wherever the last absolute move left it — locking does
 * not move it — so one absolute move to the centre gives relative motion a known
 * starting point instead of whatever the desktop happened to be pointing at.
 */
function centerHostPointer() {
  const element = canvas.value
  if (!element || element.width === 0 || element.height === 0) return

  encoder?.mouseAbsolute(element.width / 2, element.height / 2, element.width, element.height)
}

function onWheel(event: WheelEvent) {
  if (!encoder) return

  // 1:1 是"按原始像素看画面"的模式：没锁定鼠标时滚轮归本地，用来滚动舞台
  // （画面一般比窗口大，滚轮是最自然的看法）。锁定鼠标说明在操作主机，滚轮
  // 照旧送给主机；缩放模式没有可滚动区域，也照旧送。
  if (scaleMode.value === 'native' && !locked.value && canScrollStage()) return

  event.preventDefault()
  // Windows reports wheels in 120ths of a notch; a browser notch is ~100 px.
  const vertical = Math.round(-event.deltaY / 100) * 120
  const horizontal = Math.round(event.deltaX / 100) * 120
  if (vertical) encoder.scroll(0, vertical)
  if (horizontal) encoder.scroll(1, horizontal)
}

/** 舞台现在有没有被画面撑出滚动区域（1:1 且窗口装不下时才有）。 */
function canScrollStage(): boolean {
  const stage = canvas.value?.parentElement
  if (!stage) return false
  return stage.scrollWidth > stage.clientWidth + 1 || stage.scrollHeight > stage.clientHeight + 1
}


function onPointerLockChange() {
  locked.value = document.pointerLockElement === canvas.value

  if (locked.value) {
    centerHostPointer()
    // 不在这里抢全屏：用户可能只想锁住鼠标，不想整个窗口被顶成全屏。
    // 全屏只由工具栏的「全屏」按钮触发。
    void lockKeyboard()
  } else {
    // Out of the lock the system pointer is back: never leave the canvas with
    // the host's "hidden" cursor still applied, or there is nothing to aim with.
    const element = canvas.value
    if (element) element.style.cursor = cursorVisible.value ? cursorKind.value || 'default' : 'default'
    unlockKeyboard()
  }

  note(locked.value
    ? 'pointer locked (raw movement, absolute placement) — Esc goes to the host'
    : 'pointer released (absolute mouse)')
}

// ── 鼠标模式：锁定 / 自由 ────────────────────────────────────────────────────
//
// 两种模式发的都是**绝对坐标**：自由模式用系统指针的位置，锁定模式用自己画的
// 那个指针的位置。锁定让浏览器把系统指针收走并给出原始位移（unadjusted），
// 这样鼠标不会在屏幕边上卡住，指针也不会被主机的加速曲线带偏。

function setMouseMode(mode: 'locked' | 'free') {
  if (mode === 'free') {
    if (document.pointerLockElement === canvas.value) document.exitPointerLock()
    return
  }

  if (document.pointerLockElement === canvas.value) return

  // Chrome answers with a promise, some engines throw instead of returning one,
  // and a refusal that says why beats a button that looks broken.
  //
  // `unadjustedMovement` matters more than it looks: without it Chromium reports
  // the movement of the (invisible) system pointer, which is clamped at the edge
  // of the screen — push right far enough and the deltas stall, then a jump lands
  // once the pointer is un-stuck or recentred. That is the pointer that "flies to
  // the far right after a while". Raw movement comes from the device and has no
  // edges and no acceleration, so the drawn pointer keeps following the hand.
  const element = canvas.value
  if (!element) return

  try {
    const request = element.requestPointerLock({ unadjustedMovement: true }) as unknown as
      | Promise<void>
      | undefined
    request?.catch(() => {
      // Older engines, or a platform without raw movement: the adjusted lock is
      // still better than no lock at all.
      try {
        ;(element.requestPointerLock() as unknown as Promise<void> | undefined)?.catch(refusePointerLock)
      } catch (err) {
        refusePointerLock(err)
      }
    })
  } catch (err) {
    refusePointerLock(err)
  }
}

function togglePointerLock() {
  setMouseMode(locked.value ? 'free' : 'locked')
}

// ── Esc：从浏览器手里拿回来 ──────────────────────────────────────────────────
//
// Pointer Lock 和全屏都有"按 Esc 就退出"的强制行为，这是规范，页面 preventDefault
// 也没用。Chromium 为此提供了 Keyboard Lock：**在全屏里**可以要求把 Esc 交给自己。
// 锁住之后：
//   · 长按 Esc 不会跳出鼠标锁定，也不会退出全屏；
//   · Esc 照常作为一个普通按键转发给主机 —— 游戏里的 Esc 菜单才用得上。

interface KeyboardLock {
  lock?: (keys?: string[]) => Promise<void>
  unlock?: () => void
}

const keyboard = (navigator as unknown as { keyboard?: KeyboardLock }).keyboard

/** Keyboard Lock 拿住之后为 true，掉了再补（见 onKeyDown）。 */
let keyboardLocked = false

/**
 * Asks the browser to hand over every key.
 *
 * `lock()` with no arguments is "all keys": Escape stops leaving fullscreen and
 * the pointer lock, Alt+Tab stops switching windows, Ctrl+W stops closing the
 * tab, and the Windows key stops opening the Start menu — all of them arrive as
 * ordinary key events, which onKeyDown forwards to the host.
 *
 * It is not universal: Win+L, Win+D and Ctrl+Alt+Del are handled by the shell
 * before any application sees them, so no page and no browser can swallow those.
 */
async function lockKeyboard(options: { fullscreen?: boolean } = {}) {
  if (!keyboard?.lock) {
    note('键盘锁定不可用（这个浏览器没有 Keyboard Lock）— 部分浏览器快捷键仍会本地生效')
    return
  }

  // 全屏和键盘锁要分开判断。
  //
  // 之前这里是"锁过就整体 return"，于是先点画面（不带全屏）锁上键盘之后，
  // 后面再叫它要全屏就永远进不来了 —— 而 Keyboard Lock 只有在全屏里才能
  // 接管 Esc，结果就是一按 Esc 退出全屏回到桌面，串流断在半路。
  if (options.fullscreen && !document.fullscreenElement) {
    try {
      await document.documentElement.requestFullscreen?.()
    } catch (err: any) {
      // 不是用户手势、或者被浏览器策略挡了。Esc 会继续退出，但别装没发生。
      note(`全屏失败：${err?.message ?? err}`)
    }
  }

  if (keyboardLocked) return

  try {
    // Esc 的接管要求文档在全屏里；其它键不要求。
    try {
      await keyboard.lock()
    } catch {
      // 老实现只认白名单：至少把 Esc 要回来。
      await keyboard.lock(['Escape'])
    }
    keyboardLocked = true
    note('keyboard locked — 所有按键（含 Win / Alt+Tab / Ctrl+W）都送进主机')
  } catch (err: any) {
    // 常见原因：不是全屏、或者用户刚按过 Esc 被浏览器记了一次。
    note(`键盘锁定失败：${err?.message ?? err}`)
  }
}

function unlockKeyboard() {
  keyboardLocked = false
  try {
    keyboard?.unlock?.()
  } catch {
    // 没锁过就算了
  }
}

/** "窗口全屏"在桌面壳里交给外壳；浏览器里退化成 HTML 全屏。 */
function toggleWindowFullscreen() {
  // 无论走外壳还是走浏览器，抬键都必须在切换之前发生——
  // 桌面壳的 toggleFullscreen 是跨进程调用，浏览器更会重建上下文，
  // 两种情况都可能让切换期间按着的键的 keyup 到不了页面。
  releaseModifiers()

  const desktop = (window as unknown as { yuyouDesktop?: { toggleFullscreen?: () => void } }).yuyouDesktop
  if (desktop?.toggleFullscreen) {
    // 和浏览器那条一样：进全屏把性能窗补开。桌面壳的 fullscreenchange 不一定
    // 会回到页面，只能按"当前不在全屏"来判方向。
    if (!fullscreen.value) showStats.value = true
    desktop.toggleFullscreen()
    return
  }

  toggleFullscreen()
}

function refusePointerLock(err: any) {
  error.value = `鼠标锁定被浏览器拒绝：${err?.message ?? err}`
  note(`pointer lock refused: ${err?.message ?? err}`)
}

async function stopSession() {
  // 访客没有账号，"结束会话"不是他能做的：他只是离开，会话留着给下一个人。
  if (guest.value) {
    teardown()
    await router.replace({ name: 'share', params: { token: shareToken.value } })
    return
  }

  try {
    await api.query('/api/sessions/stop', { id: sessionId })
  } catch (err: any) {
    error.value = err?.message || '结束失败'
  }
  // 结束是独立的一幕：不播开机动画，直接"正在结束…"，一秒后合上再回主页。
  closeTransit()
  teardown()
  window.setTimeout(() => {
    void router.replace({ name: 'hosts' })
  }, 1100)
}

/**
 * 退出全屏并放开键盘。
 *
 * 这两样只在串流期间才有意义：结束时留着，人会回到主机列表却还在全屏里，
 * 快捷键也被锁着 —— 看起来像页面卡住了。所有结束路径都要走这里。
 */
function leaveBrowserShell() {
  unlockKeyboard()
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
}

function teardown() {
  detachInput()
  window.clearInterval(tickTimer)
  try {
    decoder?.close()
  } catch {
    // already closed
  }
  decoder = null
  pc?.close()
  pc = null
  controlPc?.close()
  controlPc = null
  padChannel = null
  socket?.close()
  socket = null

  leaveBrowserShell()
}

onMounted(async () => {
  // 刷新、或者从分享链接直接打开时，没有主机页替我们开场：自己把幕拉起来。
  // 已经有幕（从主机页点卡片进来的）就不动它，免得把进度重置回第一步。
  ensureTransit('正在连接')
  // 幕上的第一行从这里开始；进度由信令和两条 PC 的真实状态一步步推。
  markShell('连接节点', 'active')
  await resolveSession()
  connect()
  applyVolume()
  tickTimer = window.setInterval(tick, 500)
  document.addEventListener('fullscreenchange', onFullscreenChange)
})

onUnmounted(() => {
  teardown()
  document.removeEventListener('fullscreenchange', onFullscreenChange)
})
</script>

<style scoped>
.stage {
  position: fixed;
  inset: 0;
  background: #000;
  overflow: hidden;
  /* 画面从无到有、从缩放切到 1:1 时元素尺寸会突变；浏览器默认的滚动锚定会
     趁机把滚动位置挪到一个"锚点稳定"的地方（实测会自己跳到中间）。这里关掉，
     滚动位置只由用户和 setScale 决定。 */
  overflow-anchor: none;
}

/*
 * 1:1：元素按渲染分辨率的像素尺寸排版。窗口装不下时**不做居中裁切**，
 * 让舞台可滚动 —— 原生像素的意义就是能一个像素一个像素地看，裁掉一半
 * 而不给滚动条等于看不到。
 *
 * 滚动条压暗，别在画面边上拉出一条白色亮边。
 */
.stage.native {
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.26) rgba(255, 255, 255, 0.05);
}

.stage.native::-webkit-scrollbar {
  width: 12px;
  height: 12px;
}

.stage.native::-webkit-scrollbar-track {
  background: rgba(255, 255, 255, 0.05);
}

.stage.native::-webkit-scrollbar-thumb {
  border-radius: 6px;
  border: 3px solid transparent;
  background: rgba(255, 255, 255, 0.24);
  background-clip: content-box;
}

/*
 * 画面层和输入层叠在同一个位置，尺寸由"显示模式"决定。
 *
 * 关键："视频区域 = 分辨率"这件事交给元素自己——canvas 的 width/height 就是
 * 帧尺寸，video 自带 videoWidth/videoHeight。两种模式只改 CSS 尺寸，不改分辨率；
 * 鼠标坐标在元素内做一次线性映射就是帧坐标。
 */
.stage canvas,
.stage .rtp-video {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
}

/* 1:1：从左上角开始，超出窗口的部分靠滚动条看。 */
.stage.native canvas,
.stage.native .rtp-video {
  left: 0;
  top: 0;
  transform: none;
}

.stage canvas {
  display: block;
  outline: none;
  cursor: default;
}

/* 视频走 RTP 时由它显示；和 canvas 同一套尺寸规则，切换时画面不跳。 */
.stage .rtp-video {
  display: block;
  outline: none;
  background: transparent;
  /*
   * 独立成一个合成层。
   *
   * 窗口模式下画面要实时缩放到窗口大小（3440×1440 → 一千多宽），如果它和
   * 上面那层透明 canvas 落在同一个光栅化通道里，每帧都要重算整块区域；
   * 全屏时浏览器走 overlay 路径反而不受影响，这就是"全屏流畅、窗口卡"的由来。
   * 提升成独立层之后，缩放交给合成器，不再牵动别的图层。
   */
  transform: translate(-50%, -50%) translateZ(0);
  will-change: transform;
  contain: paint;
}

/* 1:1 的偏移交给滚动条，transform 只保留合成层那一段。 */
.stage.native .rtp-video {
  transform: translateZ(0);
}

.stage .hidden {
  display: none;
}

/*
 * RTP 模式下 canvas 让位给 video，但仍然要接收所有输入事件。
 *
 * display:none 会让它彻底退出命中测试，鼠标、键盘、指针锁定一起失效。
 * 透明叠在 video 上，尺寸和 video 完全一致（同一个网格单元）。
 *
 * `will-change` 故意**不写**：这一层不需要自己合成，交给浏览器把它并进
 * 上一层就好；给它独立的合成层反而会让每帧多一次全屏合成——那正是窗口
 * 模式下掉帧的来源。
 */
.stage canvas.transparent {
  opacity: 0;
  pointer-events: auto;
  z-index: 1;
}

/*
 * 两种显示模式。分辨率从不改变，改的只是"一帧像素在屏幕上占多大"：
 *
 *   .native —— 1:1：元素按渲染分辨率的像素尺寸排版。窗口更大就居中留黑，
 *              更小就居中裁掉两边（stage 的 overflow: hidden）。
 *   .scale  —— 缩放：整幅画面按窗口等比缩到看得全。
 *
 * canvas 和 video 用同一套规则，切换时画面不会跳。
 */
/*
 * 缩放模式：画面永远铺到"窗口能装下的最大、且比例不变"。
 *
 * 关键是元素盒子也拉满窗口 + object-fit: contain —— 只用 max-width/max-height
 * 的话，窗口比分辨率大的时候元素会停在原始尺寸，四周一圈黑边，看起来像没生效。
 * 内容由 contain 等比缩放到窗口内，黑边落在元素内部，鼠标映射按 contain 的
 * 内容盒还原（见 surfacePoint）。
 */
.stage canvas.scale,
.stage .rtp-video.scale {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  object-fit: contain;
}

.stage canvas.native,
.stage .rtp-video.native {
  max-width: none;
  max-height: none;
}

/* ── 浮层通用 ─────────────────────────────────────────────────────────────── */

.chrome {
  position: fixed;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  font-size: 13px;
  color: #cfd6e2;
  z-index: 30;
  /* 平时不出现：挡在画面上既碍事，又会把点击吃掉 */
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.chrome.visible {
  opacity: 1;
  pointer-events: auto;
}

/* 锁定鼠标时不出现：指针已经交给主机，工具栏不该跟着冒出来 */
.stage.locked .chrome {
  opacity: 0;
  pointer-events: none;
}
.chrome.top {
  top: 0;
  background: linear-gradient(to bottom, rgba(0, 0, 0, 0.65), rgba(0, 0, 0, 0));
  padding-bottom: 22px;
}

.chrome.bottom {
  bottom: 0;
  background: linear-gradient(to top, rgba(0, 0, 0, 0.65), rgba(0, 0, 0, 0));
  padding-top: 22px;
}


.chrome .spacer,
.stats-card .spacer {
  flex: 1;
}

.chrome .meta {
  font-size: 12px;
  color: #93a0b4;
}

.chip {
  font: inherit;
  font-size: 12px;
  padding: 5px 11px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(20, 22, 26, 0.72);
  color: #dfe5ee;
  cursor: pointer;
}

.chip:hover {
  background: rgba(40, 46, 56, 0.9);
}

.chip.danger {
  border-color: rgba(229, 83, 75, 0.6);
  color: #ff9d97;
}

/* 两档显示模式：1:1 / 缩放。做成分段开关，当前档高亮 ——
   一个只显示当前值的按钮，看不出还有另一档。 */
.chrome .seg {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  background: rgba(20, 22, 26, 0.72);
}

.chrome .seg button {
  font: inherit;
  font-size: 12px;
  line-height: 1.35;
  padding: 3px 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #93a0b4;
  cursor: pointer;
}

.chrome .seg button:hover {
  color: #dfe5ee;
}

.chrome .seg button.on {
  background: rgba(76, 141, 255, 0.28);
  color: #eaf2ff;
}

.vol {
  width: 120px;
  accent-color: #4c8dff;
  cursor: pointer;
}

/* ── 监控窗口 ─────────────────────────────────────────────────────────────── */

.stats-card {
  position: fixed;
  top: 56px;
  left: 14px;  z-index: 40;
  min-width: 186px;
  padding: 8px 10px 9px;
  border-radius: 10px;
  background: rgba(8, 10, 14, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  font-size: 11.5px;
  line-height: 1.5;
  color: rgba(255, 255, 255, 0.72);
  user-select: none;
  touch-action: none;
}

.stats-card header {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
  padding-bottom: 4px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
  cursor: grab;
  font-size: 11px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.45);
}

.stats-card .close {
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, 0.45);
  font-size: 14px;
  line-height: 1;
  padding: 0 2px;
  cursor: pointer;
}

.stat-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  justify-content: space-between;
}

.stat-label {
  color: rgba(255, 255, 255, 0.45);
}

.stat-value {
  color: rgba(255, 255, 255, 0.9);
  font-variant-numeric: tabular-nums;
}

.hotkey-hint {
  position: fixed;
  right: 16px;
  bottom: 14px;
  z-index: 55;
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12px;
  letter-spacing: 0.06em;
  color: rgba(230, 241, 255, 0.75);
  background: rgba(4, 8, 14, 0.6);
  border: 1px solid var(--line);
  pointer-events: none;
  animation: hintFade 9s ease forwards;
}

@keyframes hintFade {
  0% { opacity: 0; }
  8% { opacity: 1; }
  80% { opacity: 1; }
  100% { opacity: 0; }
}

/* ── 日志 / 提示 / 错误 ────────────────────────────────────────────────────── */

.log {
  position: fixed;
  right: 14px;
  bottom: 58px;
  z-index: 35;
  max-width: min(560px, 46vw);
  max-height: 220px;
  overflow: auto;
  margin: 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(8, 10, 14, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 11.5px;
  line-height: 1.5;
  color: rgba(255, 255, 255, 0.6);
  white-space: pre-wrap;
}

.hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: rgba(0, 0, 0, 0.5);
  color: #e6e9ef;
  font-size: 14px;
  pointer-events: none;
  z-index: 20;
}

.banner {
  position: fixed;
  top: 54px;
  /* 居中靠外边距，不靠 transform。
     全局 .error 带着 `animation: fadeUp … both`，它的 keyframe 会写 transform ——
     动画的 transform 直接盖掉这里的 translateX(-50%)，条子于是右移半条宽度。
     用 auto 的左右外边距居中，上层谁加动画都不影响。 */
  left: 0;
  right: 0;
  margin-block: 0;
  margin-inline: auto;
  width: fit-content;
  z-index: 50;
  max-width: min(720px, 80vw);
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  border: 1px solid #4d1f1c;
  background: rgba(42, 19, 18, 0.94);
  color: #ff9d97;
}

audio {
  display: none;
}

/* 快捷键面板：借统计卡片的皮肤，但右上角、宽一点，因为要放两列 */
.shortcut-card {
  top: 56px;
  right: 14px;
  left: auto;
  min-width: 260px;
}

.shortcut-card .stat-value {
  color: #cfe1ff;
  letter-spacing: 0.02em;
}

</style>










