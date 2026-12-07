<template>
  <div class="stack" style="gap: 18px">
    <!-- 手柄：真列表 + 实时状态 -->
    <section class="stack" style="gap: 10px">
      <p v-if="!pads.length" class="muted" style="margin: 0">
        还没有手柄。<strong>先按一下手柄上的任意键</strong>——Chrome 要一次真实按键才会把它交出来。
      </p>

      <div class="grid pad-grid">
        <article v-for="pad in pads" :key="pad.index" class="card stack" style="gap: 10px">
          <div class="row">
            <strong>#{{ pad.index }}</strong>
            <span class="badge on">已连接</span>
            <span class="spacer" style="flex: 1"></span>
            <span class="mono muted">{{ pad.mapping || '非标准映射' }}</span>
          </div>
          <div class="mono wrap" style="font-size: 12.5px">{{ pad.id }}</div>

          <!--
            一张 Xbox 手柄的示意：每个按键画在它真实的位置上，按下就亮。
            映射用的是 W3C "standard" 的索引（0=A 1=B 2=X 3=Y 4=LB 5=RB
            6=LT 7=RT 8=View 9=Menu 10=LS 11=RS 12..15=十字键），
            和 input.ts 发给主机的 XInput 位一一对应。
          -->
          <svg class="pad-art" viewBox="0 0 360 205" role="img" aria-label="Xbox 手柄">
            <!-- 扳机：只是按钮，按下变色；行程在下面的进度条上 -->
            <g class="part trigger" :class="{ on: isDown(pad, 6) }">
              <rect x="52" y="2" width="76" height="20" rx="10" />
              <text x="90" y="12">LT</text>
            </g>
            <g class="part trigger" :class="{ on: isDown(pad, 7) }">
              <rect x="232" y="2" width="76" height="20" rx="10" />
              <text x="270" y="12">RT</text>
            </g>

            <!-- 肩键 -->
            <g class="part bumper" :class="{ on: isDown(pad, 4) }">
              <rect x="62" y="26" width="68" height="15" rx="7" />
              <text x="96" y="34">LB</text>
            </g>
            <g class="part bumper" :class="{ on: isDown(pad, 5) }">
              <rect x="230" y="26" width="68" height="15" rx="7" />
              <text x="264" y="34">RB</text>
            </g>

            <!-- 机身 -->
            <path
              class="body"
              d="M84,48 C58,48 48,64 51,84 C55,112 68,146 82,172 C92,190 108,198 123,188
                 C140,177 156,172 180,172 C204,172 220,177 237,188 C252,198 268,190 278,172
                 C292,146 305,112 309,84 C312,64 302,48 276,48 Z"
            />

            <!-- 左摇杆（轴 0/1），按下是 LS -->
            <g class="part stick" :class="{ on: isDown(pad, 10) }">
              <circle class="stick-well" cx="108" cy="92" r="22" />
              <circle
                class="stick-dot"
                :cx="108 + (pad.axes[0] ?? 0) * 14"
                :cy="92 - (pad.axes[1] ?? 0) * 14"
                r="8"
              />
            </g>

            <!-- 右摇杆（轴 2/3），按下是 RS -->
            <g class="part stick" :class="{ on: isDown(pad, 11) }">
              <circle class="stick-well" cx="252" cy="166" r="22" />
              <circle
                class="stick-dot"
                :cx="252 + (pad.axes[2] ?? 0) * 14"
                :cy="166 - (pad.axes[3] ?? 0) * 14"
                r="8"
              />
            </g>

            <!-- 十字键：四个方向各一块，互不重叠（中心留空） -->
            <g class="part dpad" :class="{ on: isDown(pad, 12) }">
              <rect x="100.5" y="124" width="15" height="15" rx="4" />
            </g>
            <g class="part dpad" :class="{ on: isDown(pad, 13) }">
              <rect x="100.5" y="161" width="15" height="15" rx="4" />
            </g>
            <g class="part dpad" :class="{ on: isDown(pad, 14) }">
              <rect x="82" y="142.5" width="15" height="15" rx="4" />
            </g>
            <g class="part dpad" :class="{ on: isDown(pad, 15) }">
              <rect x="119" y="142.5" width="15" height="15" rx="4" />
            </g>

            <!-- ABXY -->
            <g class="part face y" :class="{ on: isDown(pad, 3) }">
              <circle cx="252" cy="74" r="12" />
              <text x="252" y="75">Y</text>
            </g>
            <g class="part face x" :class="{ on: isDown(pad, 2) }">
              <circle cx="228" cy="98" r="12" />
              <text x="228" y="99">X</text>
            </g>
            <g class="part face b" :class="{ on: isDown(pad, 1) }">
              <circle cx="276" cy="98" r="12" />
              <text x="276" y="99">B</text>
            </g>
            <g class="part face a" :class="{ on: isDown(pad, 0) }">
              <circle cx="252" cy="122" r="12" />
              <text x="252" y="123">A</text>
            </g>

            <!-- View / Menu / Guide -->
            <g class="part small" :class="{ on: isDown(pad, 8) }">
              <circle cx="162" cy="104" r="6.5" />
              <title>View (8)</title>
            </g>
            <g class="part small" :class="{ on: isDown(pad, 9) }">
              <circle cx="198" cy="104" r="6.5" />
              <title>Menu (9)</title>
            </g>
            <g class="part small guide" :class="{ on: isDown(pad, 16) }">
              <circle cx="180" cy="78" r="9" />
              <title>Guide (16)</title>
            </g>
          </svg>
          <!-- 扳机行程：一条进度条，按下去多少就走多少 -->
          <div class="trigger-bars">
            <div v-for="trigger in TRIGGERS" :key="trigger.index" class="trigger-bar">
              <span class="info-key mono">{{ trigger.label }}</span>
              <div class="bar-track">
                <div class="bar-fill" :style="{ width: `${triggerValue(pad, trigger.index) * 100}%` }"></div>
              </div>
              <span class="mono muted" style="width: 42px; text-align: right">
                {{ Math.round(triggerValue(pad, trigger.index) * 100) }}%
              </span>
            </div>
          </div>

          <!-- 扳机行程：一条进度条，按下去多少就走多少 -->

          <!-- 轴的实时位置：摇杆到底动没动，看数字最准 -->
          <div class="stack" style="gap: 4px">
            <div v-for="(axis, i) in pad.axes" :key="i" class="axis-row">
              <span class="info-key mono">轴 {{ i }}</span>
              <div class="axis-track"><div class="axis-fill" :style="axisFill(axis)"></div></div>
              <span class="mono muted" style="width: 52px; text-align: right">{{ axis.toFixed(2) }}</span>
            </div>
          </div>
        </article>
      </div>
    </section>

    <!-- 键盘 + 鼠标：并排一行，窗口窄了才折行 -->
    <div class="pair">
      <!-- 键盘 -->
      <section class="card stack">
      <div class="row">
        <h2 style="margin: 0">键盘</h2>
        <span class="spacer" style="flex: 1"></span>
        <span class="badge" :class="keyboard.active ? 'on' : 'off'">
          {{ keyboard.active ? '有输入' : '未检测到输入' }}
        </span>
      </div>
      <p class="muted" style="margin: 0">
        浏览器不提供设备列表，只能看到事件。按几个键试试：这里的计数和"最近的键"会动，
        就说明键盘在这台机器上可用。
      </p>
      <div class="info-row"><span class="info-key">按键次数</span><span class="mono">{{ keyboard.count }}</span></div>
      <div class="info-row"><span class="info-key">最近</span><span class="mono">{{ keyboard.last || '—' }}</span></div>
      <div class="info-row">
        <span class="info-key">按住</span>
        <span class="mono">{{ keyboard.held.length ? keyboard.held.join(' + ') : '—' }}</span>
      </div>
      <div class="info-row">
        <span class="info-key">布局</span>
        <span class="mono">{{ keyboard.layout || '（浏览器不提供）' }}</span>
      </div>
    </section>

    <!-- 鼠标 -->
    <section class="card stack">
      <div class="row">
        <h2 style="margin: 0">鼠标</h2>
        <span class="spacer" style="flex: 1"></span>
        <span class="badge" :class="mouse.active ? 'on' : 'off'">
          {{ mouse.active ? '有输入' : '未检测到输入' }}
        </span>
      </div>
      <p class="muted" style="margin: 0">同样只有事件：动一下、点一下、滚一下。</p>
      <div class="info-row"><span class="info-key">位置</span><span class="mono">{{ mouse.x }}, {{ mouse.y }}</span></div>
      <div class="info-row"><span class="info-key">最近</span><span class="mono">{{ mouse.last || '—' }}</span></div>
      <div class="info-row">
        <span class="info-key">按住</span>
        <span class="mono">{{ mouse.held.length ? mouse.held.join(' + ') : '—' }}</span>
      </div>
      <div class="info-row"><span class="info-key">滚轮</span><span class="mono">{{ mouse.wheel }}</span></div>
      <div class="info-row">
        <span class="info-key">指针锁</span>
        <span class="mono">{{ mouse.locked ? '已锁定' : '未锁定' }}</span>
      </div>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref } from 'vue'

// 这一页只读浏览器给的 API，不发任何请求。
// 手柄能被真的枚举；键盘鼠标在 Web 上没有设备列表，只能靠事件推断"有输入"。

interface PadView {
  index: number
  id: string
  mapping: string
  axes: number[]
  buttons: { pressed: boolean; value: number }[]
}

const pads = ref<PadView[]>([])
const keyboard = reactive({
  active: false,
  count: 0,
  last: '',
  held: [] as string[],
  layout: '',
})
const mouse = reactive({
  active: false,
  x: 0,
  y: 0,
  last: '',
  held: [] as string[],
  wheel: 0,
  locked: false,
})

/** 轴的位置画成一根从中间往两边长的条。 */
function axisFill(value: number) {
  const half = Math.abs(value) * 50
  return value >= 0
    ? { left: '50%', width: `${half}%` }
    : { left: `${50 - half}%`, width: `${half}%` }
}

/** standard 映射里的按键索引，按下就亮。 */
function isDown(pad: PadView, index: number): boolean {
  return Boolean(pad.buttons[index]?.pressed)
}

/** 扳机在 standard 映射里的两个索引，进度条按这个顺序画。 */
const TRIGGERS = [
  { index: 6, label: 'LT' },
  { index: 7, label: 'RT' },
]

/** 扳机的行程：0..1。DS4/Xbox 的扳机是模拟量，只有"按没按"会丢掉一半信息。 */
function triggerValue(pad: PadView, index: number): number {
  const button = pad.buttons[index]
  if (!button) return 0
  const value = typeof button.value === 'number' && button.value > 0 ? button.value : button.pressed ? 1 : 0
  return Math.min(1, Math.max(0, value))
}

// PointerEvent.button 的顺序：0 左、1 中、2 右，再往后是侧键。
const BUTTON_NAMES = ['左', '中', '右', '后退', '前进']

let raf = 0
let heldKeys: string[] = []
let heldButtons: number[] = []

function pollPads() {
  const found = navigator.getGamepads?.() ?? []
  const next: PadView[] = []

  for (const pad of found) {
    if (!pad) continue
    next.push({
      index: pad.index,
      id: pad.id,
      mapping: pad.mapping,
      axes: pad.axes.map((axis) => Math.round(axis * 100) / 100),
      buttons: pad.buttons.map((button) => ({ pressed: button.pressed, value: button.value })),
    })
  }

  // 只在真的变了的时候换引用，免得每帧都让整页重渲染。
  const changed = JSON.stringify(next) !== JSON.stringify(pads.value)
  if (changed) pads.value = next

  raf = requestAnimationFrame(pollPads)
}

function onGamepadConnected() {
  pollPads()
}

function onKeyDown(event: KeyboardEvent) {
  keyboard.active = true
  keyboard.count++
  keyboard.last = `${event.code}${event.repeat ? '（重复）' : ''}`
  if (!heldKeys.includes(event.code)) heldKeys = [...heldKeys, event.code]
  keyboard.held = heldKeys
}

function onKeyUp(event: KeyboardEvent) {
  heldKeys = heldKeys.filter((code) => code !== event.code)
  keyboard.held = heldKeys
}

function onPointerMove(event: PointerEvent) {
  mouse.active = true
  mouse.x = Math.round(event.clientX)
  mouse.y = Math.round(event.clientY)
}

function onPointerDown(event: PointerEvent) {
  mouse.active = true
  mouse.x = Math.round(event.clientX)
  mouse.y = Math.round(event.clientY)
  mouse.last = `按下 ${BUTTON_NAMES[event.button] ?? event.button} 键`
  if (!heldButtons.includes(event.button)) heldButtons = [...heldButtons, event.button]
  mouse.held = heldButtons.map((button) => BUTTON_NAMES[button] ?? String(button))
}

function onPointerUp(event: PointerEvent) {
  heldButtons = heldButtons.filter((button) => button !== event.button)
  mouse.held = heldButtons.map((button) => BUTTON_NAMES[button] ?? String(button))
}

function onWheel(event: WheelEvent) {
  mouse.active = true
  mouse.wheel = Math.round(event.deltaY)
  mouse.last = `滚轮 ${Math.round(-event.deltaY / 100)} 格`
}

function onPointerLockChange() {
  mouse.locked = Boolean(document.pointerLockElement)
}

/** 这一页要看右键按没按下去，浏览器的菜单只会挡路。 */
function onContextMenu(event: MouseEvent) {
  event.preventDefault()
}

onMounted(async () => {
  window.addEventListener('gamepadconnected', onGamepadConnected)
  window.addEventListener('gamepaddisconnected', onGamepadConnected)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('wheel', onWheel, { passive: true })
  document.addEventListener('pointerlockchange', onPointerLockChange)
  window.addEventListener('contextmenu', onContextMenu)

  // 键盘布局（不是设备名）：能拿到就显示，拿不到就算了。
  try {
    const map = await (navigator as unknown as { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } })
      .keyboard?.getLayoutMap?.()
    if (map) keyboard.layout = `${[...map.keys()].slice(0, 6).join(' ')} …（${map.size} 键）`
  } catch {
    // 没有这个 API 的浏览器上就是"浏览器不提供"。
  }

  pollPads()
})

onUnmounted(() => {
  cancelAnimationFrame(raf)
  window.removeEventListener('gamepadconnected', onGamepadConnected)
  window.removeEventListener('gamepaddisconnected', onGamepadConnected)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('wheel', onWheel)
  document.removeEventListener('pointerlockchange', onPointerLockChange)
  window.removeEventListener('contextmenu', onContextMenu)
})
</script>

<style scoped>
h2 {
  font-size: 13px;
  letter-spacing: 0.06em;
  color: var(--muted);
  margin: 0;
}

.info-row {
  display: grid;
  grid-template-columns: 84px 1fr;
  gap: 10px;
  font-size: 13px;
  align-items: baseline;
}

.info-key {
  color: var(--muted);
  font-size: 12px;
  letter-spacing: 0.04em;
}

.axis-row {
  display: grid;
  grid-template-columns: 46px 1fr 52px;
  gap: 8px;
  align-items: center;
}

.axis-track {
  position: relative;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  overflow: hidden;
}

.axis-fill {
  position: absolute;
  top: 0;
  bottom: 0;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(51, 225, 255, 0.9), rgba(168, 107, 255, 0.9));
}

.pads {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

/* ── 手柄示意图 ───────────────────────────────────────────────────────────── */

/* 一张卡装一只手柄，卡片宽一点手柄才画得开 */
.pad-grid {
  grid-template-columns: repeat(auto-fill, minmax(460px, 1fr));
}

/* 键盘 + 鼠标：够宽就并排一行，窄了自动折 */
.pair {
  display: grid;
  gap: 16px;
  grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));
}

.pad-art {
  width: 100%;
  max-width: 640px;
  height: auto;
  align-self: center;
  overflow: visible;
}

.pad-art text {
  font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
  font-size: 9px;
  font-weight: 600;
  fill: var(--muted);
  text-anchor: middle;
  dominant-baseline: middle;
  pointer-events: none;
}

.pad-art .body {
  fill: rgba(255, 255, 255, 0.035);
  stroke: var(--line-hi);
  stroke-width: 1.4;
}

/* 没按下时：一层很淡的底 + 细边 */
.pad-art .part > rect,
.pad-art .part > circle {
  fill: rgba(255, 255, 255, 0.055);
  stroke: rgba(160, 190, 220, 0.3);
  stroke-width: 1.1;
  transition: fill 0.08s linear, stroke 0.08s linear, filter 0.08s linear;
}

.pad-art .stick-dot { fill: #7f97b3; stroke: none; }
.pad-art .stick-well { fill: rgba(255, 255, 255, 0.03); }

/* 按下：亮起来 */
.pad-art .part.on > rect:not(.fill),
.pad-art .part.on > circle {
  fill: rgba(51, 225, 255, 0.5);
  stroke: var(--accent);
  filter: drop-shadow(0 0 6px rgba(51, 225, 255, 0.7));
}

/* 扳机：只是按钮，按下变色；行程画在下面的进度条里 */
.pad-art .trigger.on { filter: drop-shadow(0 0 8px rgba(79, 172, 254, 0.6)); }

.trigger-bars {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.trigger-bar {
  display: grid;
  grid-template-columns: 26px 1fr 42px;
  gap: 8px;
  align-items: center;
}

.bar-track {
  height: 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #38f9d7, #43e97b 60%, #4facfe);
  box-shadow: 0 0 10px rgba(79, 172, 254, 0.5);
  transition: width 0.04s linear;
}

.pad-art .part.on text { fill: #04202a; }

/* ABXY 各自的颜色，按下才显色 */
.pad-art .face.a > circle { stroke: rgba(67, 242, 164, 0.45); }
.pad-art .face.b > circle { stroke: rgba(255, 95, 116, 0.45); }
.pad-art .face.x > circle { stroke: rgba(79, 172, 254, 0.45); }
.pad-art .face.y > circle { stroke: rgba(255, 200, 87, 0.45); }

.pad-art .face.a.on > circle { fill: rgba(67, 242, 164, 0.55); stroke: #43f2a4; filter: drop-shadow(0 0 7px rgba(67, 242, 164, 0.75)); }
.pad-art .face.b.on > circle { fill: rgba(255, 95, 116, 0.55); stroke: #ff5f6d; filter: drop-shadow(0 0 7px rgba(255, 95, 116, 0.75)); }
.pad-art .face.x.on > circle { fill: rgba(79, 172, 254, 0.55); stroke: #4facfe; filter: drop-shadow(0 0 7px rgba(79, 172, 254, 0.75)); }
.pad-art .face.y.on > circle { fill: rgba(255, 200, 87, 0.55); stroke: #ffc857; filter: drop-shadow(0 0 7px rgba(255, 200, 87, 0.75)); }
.pad-art .face.a.on text { fill: #04231a; }
.pad-art .face.b.on text { fill: #2a060a; }
.pad-art .face.x.on text { fill: #041a2a; }
.pad-art .face.y.on text { fill: #2a1f04; }

/* 摇杆被按下（LS/RS）：井圈亮 */
.pad-art .stick.on .stick-well {
  fill: rgba(51, 225, 255, 0.18);
  stroke: var(--accent);
  filter: drop-shadow(0 0 6px rgba(51, 225, 255, 0.6));
}

.pad-art .stick .stick-dot { transition: cx 0.05s linear, cy 0.05s linear; }
.pad-art .stick.on .stick-dot { fill: var(--accent); }

.pad-art .guide > circle { stroke: rgba(67, 242, 164, 0.5); }
</style>
