// The agent's video DataChannel framing (see yuyou-node/src/Transport.cpp):
//
//   [0..3] frameId  (u32 LE)
//   [4..5] fragment index (u16 LE)
//   [6..7] fragment count (u16 LE)
//   [8]    flags: bit0 = keyframe
//
// Fragments are unreliable and unordered, so a frame can be missing pieces.
// The assembler keeps only the newest frame being built and drops anything
// older — a half picture is worth nothing, the next keyframe repairs it.

export const HEADER_SIZE = 9

export interface AssembledFrame {
  frameId: number
  keyframe: boolean
  data: Uint8Array
}

export class FrameAssembler {
  // Frames under construction, keyed by frame id. More than one at a time because
  // the channel is UNORDERED: fragments of frame N+1 routinely arrive before the
  // last fragment of frame N. The old code kept only the newest frame, so those
  // arrivals looked like loss — and each false loss asked for a keyframe, which is
  // the biggest frame of all and thus the most likely to be lost again.
  private pending = new Map<number, PendingFrame>()

  /** The next frame id to emit. Frames are decoded in order, so emission is too. */
  private nextId = -1
  private started = false

  /** How far ahead a completed frame may run before the gap is declared lost. */
  private static readonly ReorderWindow = 3

  /** Frames we are willing to hold at once; beyond this the stream is behind. */
  private static readonly MaxPending = 8

  /** Frame we asked the agent to repair with, so we do not ask every frame. */
  private lastMissingId = -1

  /** Set when a frame was lost, so the caller can request a keyframe. */
  needsKeyframe = false

  /** Frames that were overtaken before they completed — the cost of unreliable. */
  lostFrames = 0

  reset(): void {
    this.pending.clear()
    this.nextId = -1
    this.started = false
  }

  push(buffer: ArrayBuffer): AssembledFrame[] {
    if (buffer.byteLength <= HEADER_SIZE) return []

    const view = new DataView(buffer)
    const frameId = view.getUint32(0, true)
    const index = view.getUint16(4, true)
    const count = view.getUint16(6, true)
    const flags = view.getUint8(8)

    if (count === 0 || index >= count) return []

    let entry = this.pending.get(frameId)
    if (!entry) {
      entry = { parts: new Array(count), received: 0, expected: count, keyframe: (flags & 1) === 1 }
      this.pending.set(frameId, entry)
      if (this.pending.size > FrameAssembler.MaxPending) this.evict()
    }

    if (index >= entry.expected || entry.parts[index]) return []

    entry.parts[index] = new Uint8Array(buffer, HEADER_SIZE)
    entry.received++

    return this.drain()
  }

  /** Emits every frame that can be emitted now, in id order. */
  private drain(): AssembledFrame[] {
    const out: AssembledFrame[] = []

    if (!this.started) {
      if (this.pending.size === 0) return out
      this.nextId = Math.min(...this.pending.keys())
      this.started = true
    }

    for (;;) {
      const head = this.pending.get(this.nextId)

      if (head && head.received >= head.expected) {
        const data = join(head)
        if (!data) break

        this.pending.delete(this.nextId)
        out.push({ frameId: this.nextId, keyframe: head.keyframe, data })
        this.nextId++
        continue
      }

      // Either the head is still filling, or it never arrived. Both are tolerable
      // as long as nothing has run far enough ahead to prove it is over.
      const ahead = this.nextPresent(this.nextId)
      if (ahead === undefined || ahead - this.nextId < FrameAssembler.ReorderWindow) break

      if (head && head.received > 0) {
        // Overtaken while incomplete: those fragments will never complete it.
        this.pending.delete(this.nextId)
        this.nextId++
      } else {
        this.nextId = ahead
      }

      this.lostFrames++
      if (this.lastMissingId !== this.nextId) {
        this.lastMissingId = this.nextId
        this.needsKeyframe = true
      }
    }

    return out
  }

  private nextPresent(after: number): number | undefined {
    let best: number | undefined
    for (const id of this.pending.keys()) {
      if (id <= after) continue
      if (best === undefined || id < best) best = id
    }
    return best
  }

  /** Memory guard: when too many frames are in flight, the oldest is hopeless. */
  private evict(): void {
    const oldest = Math.min(...this.pending.keys())
    this.pending.delete(oldest)
    if (this.nextId <= oldest) this.nextId = oldest + 1
    this.lostFrames++
    this.needsKeyframe = true
  }
}

interface PendingFrame {
  parts: (Uint8Array | undefined)[]
  received: number
  expected: number
  keyframe: boolean
}

function join(frame: PendingFrame): Uint8Array | null {
  let total = 0
  for (const part of frame.parts) {
    if (!part) return null
    total += part.length
  }

  const data = new Uint8Array(total)
  let offset = 0
  for (const part of frame.parts) {
    data.set(part!, offset)
    offset += part!.length
  }

  return data
}

/**
 * The codec string WebCodecs wants, read from the SPS in the bitstream rather
 * than guessed: an H.264 stream in Annex B carries its own profile and level,
 * and a wrong guess makes the platform decoder refuse to configure.
 */
export function avcCodecFromAnnexB(data: Uint8Array): string | null {
  const sps = findNal(data, 7)
  if (!sps || sps.length < 4) return null

  const profile = sps[1]
  const constraints = sps[2]
  const level = sps[3]
  const hex = (value: number) => value.toString(16).padStart(2, '0').toUpperCase()

  return `avc1.${hex(profile)}${hex(constraints)}${hex(level)}`
}

/** Locates a NAL unit of the given type in an Annex B stream. */
function findNal(data: Uint8Array, type: number): Uint8Array | null {
  for (let i = 0; i + 3 < data.length; i++) {
    let start = -1
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) start = i + 3
    else if (i + 4 < data.length && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1)
      start = i + 4

    if (start < 0) continue
    if ((data[start] & 0x1f) === type) return data.subarray(start)
  }
  return null
}

/**
 * The codec strings a WebCodecs HEVC decoder will accept for this bitstream.
 *
 * `hev1.1.6.L120.B0` was a guess, and a wrong guess is not a small matter: the
 * level in it has to cover the picture the host actually sends, and a decoder
 * handed a level it cannot meet refuses the configuration outright — the canvas
 * then stays black forever while keyframes keep arriving. The profile, the
 * compatibility flags, the tier, the level and the constraint bytes all sit in
 * the SPS, so they are read from there.
 *
 * Two spellings are returned because the prefix is not cosmetic: `hvc1` says the
 * parameter sets live out of band, `hev1` that they are in the stream (ours are
 * in the stream), and not every decoder accepts both.
 */
export function hevcCodecStringsFromAnnexB(data: Uint8Array): string[] {
  const sps = findHevcNal(data, 33)
  if (!sps || sps.length < 8) return ['hev1.1.6.L120.B0']

  // The SPS payload starts after its 2-byte NAL header, and RBSP escaping has to
  // go before anything is read as fields: 0x000003 is a stuffed byte, not data.
  const rbsp = unescapeRbsp(sps.subarray(2, Math.min(sps.length, 64)))
  const bits = new BitReader(rbsp)

  try {
    bits.skip(4) // sps_video_parameter_set_id
    const maxSubLayers = bits.read(3) // sps_max_sub_layers_minus1
    bits.skip(1) // sps_temporal_id_nesting_flag

    const profileSpace = bits.read(2)
    const tier = bits.read(1)
    const profileIdc = bits.read(5)
    const compatibility = bits.read(32)

    // 48 bits of constraint flags: progressive/interlaced/frame-only and the
    // rest, spelled as hex in the codec string.
    let constraints = ''
    for (let i = 0; i < 6; i++) constraints += bits.read(8).toString(16).padStart(2, '0')

    const levelIdc = bits.read(8)
    if (profileIdc === 0 && levelIdc === 0) return ['hev1.1.6.L120.B0']

    const space = ['', 'A', 'B', 'C'][profileSpace] ?? ''
    // Trailing zeroes are left out of both hex fields, exactly as the codec
    // string grammar asks for.
    const flags = compatibility.toString(16).padStart(8, '0').replace(/0+$/, '') || '0'
    const tail = constraints.replace(/(00)+$/, '')
    const body =
      `${space}${profileIdc}.${flags}.${tier ? 'H' : 'L'}${levelIdc}` + (tail ? `.${tail.toUpperCase()}` : '')

    void maxSubLayers
    return [`hvc1.${body}`, `hev1.${body}`]
  } catch {
    return ['hev1.1.6.L120.B0']
  }
}

/** HEVC carries its NAL type in six bits of the first header byte. */
function findHevcNal(data: Uint8Array, type: number): Uint8Array | null {
  for (let i = 0; i + 4 < data.length; i++) {
    let start = -1
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) start = i + 3
    else if (i + 5 < data.length && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1)
      start = i + 4

    if (start < 0) continue
    if (((data[start] >> 1) & 0x3f) === type) return data.subarray(start)
  }
  return null
}

/** Drops the 0x03 of every 0x000003 escape the encoder inserted. */
function unescapeRbsp(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length)
  let length = 0
  let zeroes = 0

  for (const byte of data) {
    if (zeroes >= 2 && byte === 3) {
      zeroes = 0
      continue
    }
    zeroes = byte === 0 ? zeroes + 1 : 0
    out[length++] = byte
  }

  return out.subarray(0, length)
}

class BitReader {
  private offset = 0
  private readonly data: Uint8Array

  constructor(data: Uint8Array) {
    this.data = data
  }

  read(count: number): number {
    let value = 0
    for (let i = 0; i < count; i++) {
      const byte = this.data[this.offset >> 3]
      if (byte === undefined) throw new RangeError('out of bits')
      value = value * 2 + ((byte >> (7 - (this.offset & 7))) & 1)
      this.offset++
    }
    return value
  }

  skip(count: number): void {
    this.offset += count
  }
}
