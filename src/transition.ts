import { ref } from 'vue'

/**
 * 串流进出场的那层幕：主机页点「串流」→ 盖住 → 画面到了再揭开。
 *
 * 放在模块级而不是某个页面里，因为这件事横跨两次路由跳转：发起在主机页，
 * 揭开在串流页。没有任何一方能在自己的生命周期里管住它。
 */

/**
 * 幕上那几步不写死：直连失败会多出"中继"那几行，走通的和没走过的行数不一样。
 * 由串流页用 `setTransitSteps` 按真实进度填。
 */

/** 兜底：链路卡住时这层幕不能永远盖着，不然页面看起来像死了。 */
const SETTLE_FALLBACK_MS = 15000

export type StepState = 'pending' | 'active' | 'done' | 'failed'

export interface TransitStep {
  label: string
  state: StepState
  /** 失败原因或补充说明，另起一行写在标签下面。 */
  note?: string
}

export interface TransitState {
  title: string
  detail: string
  /** 正在收尾：只显示"正在结束…"，不再列步骤。 */
  closing: boolean
  /** 已经合上（crtClose 在跑），马上摘幕。 */
  settled: boolean
  /** 整体失败的原因。有值就停在幕上，不揭开。 */
  failed?: string
  /**
   * 失败时这一路会话是不是还活着。
   *
   * 活着才有「结束串流」那个出口：链路断了、解码崩了，节点上还在编码、主机还
   * 被占着，值得顺手收掉；而"会话已经结束"这种失败本来就没东西可结束，再摆
   * 一个结束按钮只会让人点一下发现自己什么也没做。
   */
  failedCanStop?: boolean
  /** 由串流页按真实进度填。走直连还是中继，行数都不一样。 */
  steps: TransitStep[]
}

export const transit = ref<TransitState | null>(null)

let settleTimer: number | undefined

/**
 * 重新开始"多久没有进展就算失败"的计时。
 *
 * 每前进一步都重置：一次性从点击开始算 15 秒，对中继链路太苛刻 —— ICE 走 TURN
 * 就要十来秒，轮到"等第一帧画面"时预算已经花光，于是明明已经听到声音、节点也
 * 在推帧，幕却先判了超时。
 */
function armSettleTimer() {
  window.clearTimeout(settleTimer)
  settleTimer = window.setTimeout(
    () => failTransit('连接超时：链路没有在预期时间内就绪', true),
    SETTLE_FALLBACK_MS,
  )
}

export function beginTransit(title: string, detail = '') {
  window.clearTimeout(settleTimer)

  transit.value = { title, detail, settled: false, closing: false, steps: [] }

  // 兜底：链路卡住时不能永远盖着。但这里的"到期"是**失败**，不是"算了让它看吧" ——
  // 揭开一块连不上的黑屏比继续转圈更糟，用户会以为已经连上了。
  //
  // 这时会话通常已经在节点上开出来了（幕是发起之后才拉起来的），所以失败幕上
  // 应该给「结束串流」那个出口。
  armSettleTimer()
}

/**
 * 保证幕已经拉起来了。
 *
 * 从主机页点卡片进来时幕已经在了（那边调 beginTransit）；直接打开或刷新
 * 串流页时没人开场，这里补上 —— 否则用户先看到一块黑屏，再突然出画面。
 */
export function ensureTransit(title: string) {
  if (transit.value && !transit.value.settled) return
  beginTransit(title)
}

/**
 * 用完整的步骤列表替换幕上的内容。
 *
 * 行数会变：媒体直连失败会多出"建立媒体中继通道"，控制同理。所以不按索引
 * 推进，每次把整张表送过来 —— 状态源头只有一个，不会出现两边不一致。
 */
export function setTransitSteps(steps: TransitStep[]) {
  const current = transit.value
  if (!current || current.closing || current.settled) return
  transit.value = { ...current, steps: steps.map(step => ({ ...step })) }

  // 有进展就重计时：媒体通了、控制通了、开始等画面，每一步都该重新拥有
  // 一个完整的 15 秒，而不是共用从点击那一刻开始的一份预算。
  armSettleTimer()
}

/** 结束是独立的一幕，不是"把开场倒着放"。 */
export const CLOSING_HOLD_MS = 1000

/** 合上（crtClose）要多久。和 style.css 里那个 0.9s 必须对得上。 */
const CLOSE_ANIM_MS = 950

/**
 * 连接失败：幕**不揭开**，就地写清原因。
 *
 * 揭开来让人看一块黑屏上的错误横幅是最差的一种：看起来像"连上了但坏了"，
 * 而且底下那个空会话还得再点一次才能退出去。
 *
 * @param canStop 这路会话还活着吗 —— 决定失败幕上要不要给「结束串流」。
 */
export function failTransit(message: string, canStop = false) {
  window.clearTimeout(settleTimer)

  const current = transit.value
  if (!current || current.settled) return

  // 正在走的那一步标红，原因写到它下面那一行 —— 用户要看的是"卡在哪、为什么"。
  const steps = current.steps.map(step =>
    step.state === 'active' ? { ...step, state: 'failed' as StepState, note: message } : step,
  )

  transit.value = { ...current, failed: message, failedCanStop: canStop, steps }
}

/** 用户看过错误、决定回去：直接摘幕。 */
export function dismissTransit() {
  window.clearTimeout(settleTimer)
  transit.value = null
}

/**
 * 合上幕，直接揭开下面的东西。
 *
 * 没给 `reason` 就是"链路成了，收摊"：不占那一秒，直接合——连接成功时说
 * 「正在结束…」是彻底的误导。
 */
export function finishTransit() {
  if (!transit.value || transit.value.closing) return

  window.clearTimeout(settleTimer)

  transit.value = { ...transit.value, settled: true }
  window.setTimeout(() => {
    transit.value = null
  }, CLOSE_ANIM_MS)
}

/**
 * 结束串流时的那一幕：直接就是「正在结束…」，挂一秒再合上。
 *
 * 和 `beginTransit` + `finishTransit` 的区别在开场动画：这里不播 crtOpen。
 * 结束不是一次开机，把开机动画再放一遍会让人以为又重新连了一次。
 */
export function closeTransit(reason = '正在结束…') {
  window.clearTimeout(settleTimer)

  transit.value = {
    title: reason,
    detail: '',
    closing: true,
    settled: false,
    steps: [],
  }

  window.setTimeout(() => {
    if (!transit.value) return

    transit.value = { ...transit.value, settled: true }
    window.setTimeout(() => {
      transit.value = null
    }, CLOSE_ANIM_MS)
  }, CLOSING_HOLD_MS)
}
