// 串流时的"客户端操作"全部走快捷键。
//
// 为什么不让用户点按钮：画面是全屏的、工具条 2.6 秒就自动隐藏，而鼠标在锁定状态
// 下根本不能指向自己这一侧的任何控件。键盘是唯一一直可用的输入。
//
// 前缀统一是 **Ctrl+Alt+Shift**，理由有三：
//   1. 游戏不会用到这个组合，Q / Z / M 这些裸键必须继续送进主机（不然游戏就废了）；
//   2. 用 event.code（物理位置）而不是 event.key，任何键盘布局都指向同一个键；
//   3. 刻意排除 AltGr —— 在德语等布局上 AltGr 会被报成 Ctrl+Alt，不排除的话
//      输入 @ 之类就会误触发。

export type StreamAction =
  | 'toggle-fullscreen'
  | 'stop-session'
  | 'release-mouse'
  | 'toggle-mouse-mode'
  | 'toggle-toolbar'
  | 'toggle-stats'
  | 'toggle-scale'
  | 'toggle-mute'
  | 'volume-up'
  | 'volume-down'
  | 'toggle-log'
  | 'toggle-help'

export interface ShortcutSpec {
  action: StreamAction
  /** 显示在帮助面板里的名字 */
  label: string
  /** 显示在帮助面板里的按键 */
  keys: string
  /** event.code：物理键位，和布局无关 */
  code: string
}

const PREFIX = 'Ctrl+Alt+Shift'

/** 顺序即帮助面板里的顺序：越常用越靠前。 */
export const SHORTCUTS: ShortcutSpec[] = [
  { action: 'toggle-toolbar', label: '显示 / 隐藏工具栏', keys: `${PREFIX}+A`, code: 'KeyA' },
  { action: 'toggle-fullscreen', label: '窗口全屏 / 还原', keys: `${PREFIX}+X`, code: 'KeyX' },
  { action: 'stop-session', label: '退出串流', keys: `${PREFIX}+Q`, code: 'KeyQ' },
  { action: 'release-mouse', label: '解锁鼠标（切到自由模式）', keys: `${PREFIX}+Z`, code: 'KeyZ' },
  { action: 'toggle-mouse-mode', label: '鼠标模式：锁定 / 自由', keys: `${PREFIX}+M`, code: 'KeyM' },
  { action: 'toggle-stats', label: '显示 / 隐藏统计', keys: `${PREFIX}+S`, code: 'KeyS' },
  { action: 'toggle-scale', label: '显示：1:1 / 缩放', keys: `${PREFIX}+V`, code: 'KeyV' },
  { action: 'toggle-mute', label: '静音开关', keys: `${PREFIX}+N`, code: 'KeyN' },
  { action: 'volume-up', label: '音量 +10', keys: `${PREFIX}+PageUp`, code: 'PageUp' },
  { action: 'volume-down', label: '音量 -10', keys: `${PREFIX}+PageDown`, code: 'PageDown' },
  { action: 'toggle-log', label: '显示 / 隐藏日志', keys: `${PREFIX}+G`, code: 'KeyG' },
  { action: 'toggle-help', label: '这张快捷键表', keys: `${PREFIX}+H`, code: 'KeyH' },
]

/**
 * 这个动作的按键显示串，给工具条按钮的 title 和页面提示用。
 *
 * 提示文案只在这里取值，改了键位不会留下"写着旧键位"的按钮 —— 之前
 * Ctrl+Alt+Z / Ctrl+Alt+H 这类旧提示就是这样过期的。
 */
export function keysFor(action: StreamAction): string {
  return SHORTCUTS.find((spec) => spec.action === action)?.keys ?? ''
}

/**
 * 只要最后那一段（`S`、`H`、`PageUp`），给按钮文字后面的括号用：
 * 工具条的按钮写「统计(S)」，前缀在面板里写一次就够了。
 */
export function keyHint(action: StreamAction): string {
  const keys = keysFor(action)
  const at = keys.lastIndexOf('+')
  return at >= 0 ? keys.slice(at + 1) : keys
}

/**
 * 这个事件是不是我们自己的前缀（Ctrl+Alt+Shift）。
 *
 * 命中就整个命名空间都是客户端的：定义过的执行动作，没定义的也**不往主机送**。
 * 主机上永远不会看到 Ctrl+Alt+Shift+任意键 —— 它在游戏里没有用处，而在这里是
 * 唯一的"退出/切模式"的把手。AltGr（德语等布局上的 Ctrl+Alt）仍然排除在外，
 * 否则输入 @ 之类会被当成前缀。
 */
export function isOurPrefix(event: KeyboardEvent): boolean {
  if (event.getModifierState?.('AltGraph')) return false
  if (event.metaKey) return false
  return event.ctrlKey && event.altKey && event.shiftKey
}

/**
 * 命中返回对应的动作，否则 null。
 *
 * 修饰键要求**精确匹配**：少按或多按一个都不算 —— 否则 Ctrl+Alt+Shift+Q 之外的
 * 组合（玩家自己绑的键）会被我们半路截走。
 */
export function matchShortcut(event: KeyboardEvent): ShortcutSpec | null {
  // AltGr 在 Windows 上就是 Ctrl+Alt 的别名，用它输入字符的人不能被打断。
  if (event.getModifierState?.('AltGraph')) return null
  if (event.metaKey) return null
  if (!event.ctrlKey || !event.altKey || !event.shiftKey) return null

  return SHORTCUTS.find((spec) => spec.code === event.code) ?? null
}
