// Input, the other way: a reliable ordered DataChannel to the agent.
//
// The wire format mirrors yuyou-node/src/Transport.cpp (decodeInput). One type
// byte then a fixed little-endian payload — the browser sends at pointer rate,
// so nothing here allocates per event.

export const KEY_DOWN = 1
export const KEY_UP = 2
export const MOUSE_ABS = 3
export const MOUSE_REL = 4
export const MOUSE_DOWN = 5
export const MOUSE_UP = 6
export const SCROLL = 7
export const PAD_STATE = 8
export const PAD_ARRIVE = 9
export const PAD_REMOVE = 10
export const TEXT = 11

/** The engine's modifier mask: Shift, Ctrl, Alt, Meta. */
export function modifierMask(event: KeyboardEvent | MouseEvent | WheelEvent): number {
  return (
    (event.shiftKey ? 0x01 : 0) |
    (event.ctrlKey ? 0x02 : 0) |
    (event.altKey ? 0x04 : 0) |
    (event.metaKey ? 0x08 : 0)
  )
}

/** XInput's button bits, which the engine's flag protocol repeats. */
export const Pad = {
  DpadUp: 0x0001,
  DpadDown: 0x0002,
  DpadLeft: 0x0004,
  DpadRight: 0x0008,
  Start: 0x0010,
  Back: 0x0020,
  LeftThumb: 0x0040,
  RightThumb: 0x0080,
  LeftShoulder: 0x0100,
  RightShoulder: 0x0200,
  Guide: 0x0400,
  A: 0x1000,
  B: 0x2000,
  X: 0x4000,
  Y: 0x8000,
} as const

export class InputEncoder {
  private readonly channel: RTCDataChannel
  /** 手柄专用：不可靠无序。状态是全量的，丢一包等于晚一帧，不该占重传。 */
  private padChannel: RTCDataChannel | null = null
  private readonly buffer = new ArrayBuffer(16)

  /** Counters, so the UI can show that something is actually going out. */
  sent = 0

  constructor(channel: RTCDataChannel) {
    this.channel = channel
  }

  /** 手柄那条到了再挂上来；没挂之前退回键鼠那条，一个事件都不丢。 */
  attachPad(channel: RTCDataChannel): void {
    this.padChannel = channel
  }

  private view(type: number): DataView {
    const view = new DataView(this.buffer)
    view.setUint8(0, type)
    return view
  }

  private post(size: number): void {
    this.postTo(this.channel, size)
  }

  private postTo(target: RTCDataChannel | null, size: number): void {
    if (!target || target.readyState !== 'open') return
    try {
      target.send(this.buffer.slice(0, size))
      this.sent++
    } catch {
      // A closed channel mid-send is not worth reporting.
    }
  }

  private postPad(size: number): void {
    this.postTo(this.padChannel ?? this.channel, size)
  }

  key(down: boolean, vk: number, modifiers: number): void {
    const view = this.view(down ? KEY_DOWN : KEY_UP)
    view.setUint16(1, vk & 0xffff, true)
    view.setUint8(3, modifiers)
    this.post(4)
  }

  /** Position on a reference surface; the agent rescales it to the display. */
  mouseAbsolute(x: number, y: number, referenceWidth: number, referenceHeight: number): void {
    const view = this.view(MOUSE_ABS)
    view.setUint16(1, clamp16(x), true)
    view.setUint16(3, clamp16(y), true)
    view.setUint16(5, clamp16(referenceWidth), true)
    view.setUint16(7, clamp16(referenceHeight), true)
    this.post(9)
  }

  mouseRelative(dx: number, dy: number): void {
    const view = this.view(MOUSE_REL)
    view.setInt16(1, clampI16(dx), true)
    view.setInt16(3, clampI16(dy), true)
    this.post(5)
  }

  mouseButton(down: boolean, button: number): void {
    const view = this.view(down ? MOUSE_DOWN : MOUSE_UP)
    view.setUint8(1, button)
    this.post(2)
  }

  /** amount is in 120ths of a notch, the unit Windows wheels report. */
  scroll(axis: 0 | 1, amount: number): void {
    const view = this.view(SCROLL)
    view.setUint8(1, axis)
    view.setInt16(2, clampI16(amount), true)
    this.post(4)
  }

  padState(
    index: number,
    buttons: number,
    leftTrigger: number,
    rightTrigger: number,
    lx: number,
    ly: number,
    rx: number,
    ry: number,
  ): void {
    const view = this.view(PAD_STATE)
    view.setUint8(1, index)
    view.setUint16(2, buttons & 0xffff, true)
    view.setUint8(4, leftTrigger)
    view.setUint8(5, rightTrigger)
    view.setInt16(6, clampI16(lx), true)
    view.setInt16(8, clampI16(ly), true)
    view.setInt16(10, clampI16(rx), true)
    view.setInt16(12, clampI16(ry), true)
    this.postPad(14)
  }

  padArrive(index: number, mask: number): void {
    const view = this.view(PAD_ARRIVE)
    view.setUint8(1, index)
    view.setUint16(2, mask & 0xffff, true)
    this.postPad(4)
  }

  padRemove(index: number): void {
    const view = this.view(PAD_REMOVE)
    view.setUint8(1, index)
    this.postPad(2)
  }

  text(value: string): void {
    const bytes = new TextEncoder().encode(value)
    if (bytes.length === 0 || bytes.length > 0xffff) return
    const packet = new Uint8Array(3 + bytes.length)
    packet[0] = TEXT
    packet[1] = bytes.length & 0xff
    packet[2] = (bytes.length >> 8) & 0xff
    packet.set(bytes, 3)
    if (this.channel.readyState !== 'open') return
    try {
      this.channel.send(packet)
      this.sent++
    } catch {
      // ignore
    }
  }
}

function clamp16(value: number): number {
  return Math.max(0, Math.min(65535, Math.round(value)))
}

function clampI16(value: number): number {
  return Math.max(-32768, Math.min(32767, Math.round(value)))
}

// ── Gamepad ──────────────────────────────────────────────────────────────────

interface PadSnapshot {
  buttons: number
  leftTrigger: number
  rightTrigger: number
  lx: number
  ly: number
  rx: number
  ry: number
}

const STANDARD_BUTTONS: [number, number][] = [
  [0, Pad.A],
  [1, Pad.B],
  [2, Pad.X],
  [3, Pad.Y],
  [4, Pad.LeftShoulder],
  [5, Pad.RightShoulder],
  [8, Pad.Back],
  [9, Pad.Start],
  [10, Pad.LeftThumb],
  [11, Pad.RightThumb],
  [12, Pad.DpadUp],
  [13, Pad.DpadDown],
  [14, Pad.DpadLeft],
  [15, Pad.DpadRight],
  [16, Pad.Guide],
]

function snapshot(pad: Gamepad): PadSnapshot {
  let buttons = 0
  for (const [index, flag] of STANDARD_BUTTONS) {
    if (pad.buttons[index]?.pressed) buttons |= flag
  }

  const axis = (index: number) => Math.round((pad.axes[index] ?? 0) * 32767)
  const trigger = (index: number) => Math.round((pad.buttons[index]?.value ?? 0) * 255)

  return {
    buttons,
    leftTrigger: trigger(6),
    rightTrigger: trigger(7),
    lx: axis(0),
    // The Gamepad API's Y axis points down, XInput's points up.
    ly: -axis(1),
    rx: axis(2),
    ry: -axis(3),
  }
}

function sameSnapshot(a: PadSnapshot | null, b: PadSnapshot): boolean {
  if (!a) return false
  return (
    a.buttons === b.buttons &&
    a.leftTrigger === b.leftTrigger &&
    a.rightTrigger === b.rightTrigger &&
    a.lx === b.lx &&
    a.ly === b.ly &&
    a.rx === b.rx &&
    a.ry === b.ry
  )
}

/**
 * Polls the Gamepad API and pushes only what changed. Returns a stop function.
 *
 * `log` is optional and only used to put one line per pad in the stream log: when
 * a pad is seen, and the first time its sticks move. Without that, "the sticks do
 * nothing" is indistinguishable between the browser not reading the pad and the
 * host not applying it.
 */
export function startGamepadLoop(encoder: InputEncoder, log?: (text: string) => void): () => void {
  const last = new Map<number, PadSnapshot>()
  const announced = new Set<number>()
  let handle = 0
  let running = true

  const tick = () => {
    if (!running) return

    const pads = navigator.getGamepads?.() ?? []
    for (const pad of pads) {
      if (!pad) continue

      const current = snapshot(pad)

      if (!announced.has(pad.index)) {
        announced.add(pad.index)
        log?.(`gamepad ${pad.index}: ${pad.id.slice(0, 40)} — ${pad.axes.length} axes, ${pad.buttons.length} buttons`)
      }

      if (sameSnapshot(last.get(pad.index) ?? null, current)) continue
      last.set(pad.index, current)

      if (current.lx || current.ly || current.rx || current.ry)
        log?.(`gamepad ${pad.index}: sticks ${current.lx},${current.ly} / ${current.rx},${current.ry}`)

      encoder.padState(
        pad.index,
        current.buttons,
        current.leftTrigger,
        current.rightTrigger,
        current.lx,
        current.ly,
        current.rx,
        current.ry,
      )
    }

    handle = requestAnimationFrame(tick)
  }

  const onConnected = (event: GamepadEvent) => {
    log?.(`gamepad ${event.gamepad.index} connected: ${event.gamepad.mapping || 'non-standard mapping'}`)
    encoder.padArrive(event.gamepad.index, 1 << (event.gamepad.index & 0x0f))
  }
  const onDisconnected = (event: GamepadEvent) => {
    last.delete(event.gamepad.index)
    announced.delete(event.gamepad.index)
    log?.(`gamepad ${event.gamepad.index} disconnected`)
    encoder.padRemove(event.gamepad.index)
  }

  window.addEventListener('gamepadconnected', onConnected)
  window.addEventListener('gamepaddisconnected', onDisconnected)
  handle = requestAnimationFrame(tick)

  return () => {
    running = false
    cancelAnimationFrame(handle)
    window.removeEventListener('gamepadconnected', onConnected)
    window.removeEventListener('gamepaddisconnected', onDisconnected)
  }
}

// ── Cursor ───────────────────────────────────────────────────────────────────
//
// The agent sends the pointer's CSS keyword rather than a bitmap: the browser
// then draws its OWN pointer, which is sharp at any resolution, native to the
// viewer's desktop, and moves at the viewer's refresh rate instead of the
// stream's.

export const CURSOR = 0x20

/** The host pointer's position, in frame pixels — the hotspot itself. */
export const CURSOR_POSITION = 0x21

export interface CursorMessage {
  visible: boolean
  kind: string
}

export interface CursorPositionMessage {
  visible: boolean
  x: number
  y: number
}

export function parseCursor(buffer: ArrayBuffer): CursorMessage | null {
  if (buffer.byteLength < 3) return null
  const view = new DataView(buffer)
  if (view.getUint8(0) !== CURSOR) return null

  const visible = view.getUint8(1) === 1
  const length = view.getUint8(2)
  if (buffer.byteLength < 3 + length) return null

  const kind = new TextDecoder().decode(new Uint8Array(buffer, 3, length))
  return { visible, kind }
}

/**
 * The host's own word on where its pointer is.
 *
 * A client that draws the pointer cannot stay in step by counting deltas: the
 * host applies its pointer speed and acceleration to relative motion, so the two
 * drift apart the faster the mouse moves. These reports are the correction.
 */
export function parseCursorPosition(buffer: ArrayBuffer): CursorPositionMessage | null {
  if (buffer.byteLength < 6) return null
  const view = new DataView(buffer)
  if (view.getUint8(0) !== CURSOR_POSITION) return null

  return {
    visible: view.getUint8(1) === 1,
    x: view.getUint16(2, true),
    y: view.getUint16(4, true),
  }
}
