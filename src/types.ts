export interface ConfigOption {
  value: string
  label: string
}

/**
 * One thing a node can be configured with, as the node itself describes it.
 *
 * The gateway renders these without knowing what any of them means, so an Xbox
 * agent or a PS5 agent can ship its own set and the same page configures it.
 */
export interface ConfigField {
  id: string
  name: string
  description: string
  type: "string" | "text" | "int" | "bool" | "enum"
  value: unknown
  min?: number
  max?: number
  options?: ConfigOption[]
}

// Mirrors yuyou-gateway/Contracts.cs and Models/RuntimeModels.cs.
// Enums travel as numbers: SimApi serialises them without a string converter.

export type ViewerRole = 0 | 1 | 2 | 3

// 只有两档：能看，和能动手。1/2 是旧数据里的"手柄/桌面"，按"控制"显示 ——
// 它们从来没被单独实现过，一直是完全控制。
export const RoleLabel: Record<ViewerRole, string> = {
  0: '查看',
  1: '控制',
  2: '控制',
  3: '控制',
}

export interface DisplayItem {
  id: number
  label: string
  detail: string
  width: number
  height: number
  refreshMilliHz: number
  gpuId: number
  hdrActive: boolean
  /** 系统主显示器 */
  primary?: boolean
  /** false = 这台机器有这块屏，但它在 Windows 里是关着的：能显示，不能串 */
  attached?: boolean
}

export interface GpuItem {
  id: number
  name: string
  vendorId: number
  driver: string
  encoders: string[]
  codecs: string[]
}

/**
 * 一个节点能串的东西（§5.1）。一台 PS5、一块虚拟屏、本机桌面都是它 ——
 * 卡片、会话、壁纸现在都以它为身份，屏幕只是它下面的一项。
 */
export interface TargetItem {
  /** Node 内唯一且稳定：[a-z0-9][a-z0-9._-]{0,31} */
  id: string
  kind: TargetKind
  /** 自由字符串，只用于展示：ps5 / xbox / moon-rig */
  device: string
  label: string
  detail: string
  /** Node 的判断，Gateway 只抄不猜 */
  state: HostState
  stateDetail: string
  /** state=busy 时占用它的会话，空闲时空串 */
  sessionId: string

  /** 同一时刻只允许一个会话：PS5/Xbox 的协议限制，不是策略 */
  exclusive: boolean
  /** 能不能截图。upstream 恒 false，没有桌面可拍 */
  thumbnail: boolean
  /** 能不能 target.config.*，只有 upstream 能 */
  configurable: boolean
  /** 能不能 target.link，只有 upstream 能 */
  linkable: boolean
  /** 可用电源动作（wake / standby），空数组 = 不支持 */
  power: string[]

  video: TargetVideoItem
  audio: TargetAudioItem
  input: TargetInputItem
  /** 只有 local/virtual 有内容；upstream 恒为空数组 */
  displays: DisplayItem[]
}

/** local / virtual / upstream（§5.2）：能不能改配置、有没有屏可挑，全看它。 */
export type TargetKind = 'local' | 'virtual' | 'upstream'

export interface TargetVideoItem {
  /** encode = 本机编码；passthrough = 转发上游的码流，参数改不了 */
  mode: 'encode' | 'passthrough'
  /** 源实际能给的格式，不是我们希望它给的 */
  codecs: string[]
  maxWidth: number
  maxHeight: number
  maxFps: number
  hdr: boolean
}

export interface TargetAudioItem {
  codecs: string[]
  channels: number
}

/** 这张 Target 收哪些输入：上游是 PS5 时键盘鼠标就没有意义。 */
export interface TargetInputItem {
  keyboard: boolean
  mouse: boolean
  pad: boolean
}

export interface NodeItem {
  id: string
  ip: string
  name: string
  hostname: string
  os: string
  nodeVersion: string
  state: string
  approved: boolean
  lastSeenAt: string
  online: boolean
  /** 这台节点能串的 Target，只留 id/type/state/info。名字来自网关库（Node 不报） */
  targets: TargetBrief[]
  /** 本机细节：排障时看得见，卡片不再认它（屏挂在 targets[].displays 上） */
  displays: DisplayItem[]
  gpus: GpuItem[]
  encoders: string[]
  /** 这台机器装了哪些插件，以及每个能配什么。「添加」按它出菜单。 */
  plugins: PluginItem[]
}

/** 节点列表里的资源：只有 Node 真正会说的四样，别的一概不发。 */
export interface TargetBrief {
  /** 节点侧的 target id（pc / fake / …），不是网关自己的资源 id */
  id: string
  /** 插件类型（ps5 / pc …） */
  type: string
  /** 网关库里的显示名；空则界面回落到 id */
  name: string
  state: HostState
  /** 纯展示的几行，`[{name,value}]` 原文 */
  info?: Array<{ name: string; value: string }> | null
}

/** 一类插件（菜单项），不是实例。实例是 Target。 */
export interface PluginItem {
  type: string
  label: string
  /** 能不能加多个：本机桌面只有一个，PS5 可以好几个。 */
  multiInstance: boolean
  /** `--describe` 答上来了没有。false 表示 exe 不在或坏了。 */
  available: boolean
  /** 添加实例时要填的字段，形状由插件自己声明，网关原样转发。 */
  fields: ConfigField[] | null
}

/**
 * 一个 Target 的状态，或一张卡片的结论。
 *
 * `unknown` 表示还没有任何一次探测回答过：卡片是照库里存的资料画出来的。
 */
export type TargetState = 'unknown' | 'idle' | 'busy' | 'offline' | 'waking' | 'linking' | 'error'

/** 卡片和 Target 看的是同一套状态，别名留着是为了读起来对得上。 */
export type HostState = TargetState

/**
 * 主机页的一张卡 = 一张 Target（网关 `HostsController` 的 HostItem）。
 *
 * 卡片只暴露**网关自己的资源 id**：节点侧的 target id 只在网关内部用来和节点
 * 说话，前端发起新增/探测/结束都只依赖这一个 id。
 */
export interface HostItem {
  /** 网关库里的资源 Id（一串 guid），发起、加入、结束都带它 */
  id: string
  /** idle | busy | offline。节点离线时这里是 offline */
  state: HostState
  /** 网关库里保存的显示名；空则界面回落到 id */
  name: string
  /** 这个用户在这张卡上的权限（0 查看 / 3 控制） */
  permission: ViewerRole
  /** 卡片图的地址：GET /api/hosts/image?id=<id>，空表示没有图 */
  image: string
  /** 节点给的"现在为什么不能串"那句话（离线、唤醒中、未绑定…） */
  stateDetail?: string
  /** state=busy 时占用它的会话；「结束串流」「接管」都靠它 */
  sessionId?: string
  /** encode = 本机编码，可指定分辨率帧率；passthrough = 转发上游码流，画面参数送了也被忽略 */
  videoMode?: 'encode' | 'passthrough' | ''
}

/** 一个 Target 现场问到的状态（target.probe 的应答）。 */
export interface TargetStateItem {
  id: string
  state: HostState
  stateDetail: string
  /** state=busy 时占用它的会话 */
  sessionId: string
}

/** 一次现场探测的结果，按节点回。 */
export interface HostProbeItem {
  nodeId: string
  nodeName: string
  nodeIp: string
  hostname: string
  nodeVersion: string
  /** 只有两个结论：问到了就是 online，没连上就是 offline */
  state: 'online' | 'offline'
  /** 每个 Target 的现况；节点还没报过任何 Target 时是空数组 */
  targets: TargetStateItem[]
  maxRole: ViewerRole
}

export interface WallpaperItem {
  nodeId: string
  targetId: string
  /** data URL，空串表示这次没拿到 */
  dataUri: string
}

/**
 * 一组 ICE 服务器加一条策略（§6.1），和浏览器 RTCConfiguration.iceServers 同构。
 * 新代码一律用这个。
 */
export interface IceDto {
  servers: IceServerDto[]
  /** all = 先试直连；relay = 媒体必须过中继 */
  policy: 'all' | 'relay'
}

export interface IceServerDto {
  /** 同一个实例的 turn:/turns:/?transport=tcp 各写一条，客户端自己挑 */
  urls: string[]
  /** STUN 项没有这两个字段，TURN 项必须有 */
  username?: string
  credential?: string
}

/**
 * 旧形状，仍然可用：它是 ice.servers 里第一个 TURN 项的投影，只为浏览器那条
 * 老契约留着。字段齐了就用 ice，缺了再退回这里。
 */
export interface TurnDto {
  url: string
  stun: string
  user: string
  pass: string
}

export interface StartSessionResponse {
  sessionId: string
  /** 会话开在哪张 Target 上 */
  targetId: string
  viewerId: string
  role: string
  ice: IceDto
  turn: TurnDto
  wsUrl: string
  /** 节点真正用的编码格式，可能和发起时请求的不同 */
  codec: string
  encoder: string
  width: number
  height: number
  fps: number
}

export interface NodeCreateResponse {
  nodeId: string
  token: string
}

/** 一个账号，连同它对各节点的授权。数据库里只有普通用户：管理员在网关配置里。 */
export interface UserItem {
  id: string
  username: string
  enabled: boolean
  createdAt: string
  grants: GrantItem[]
}

export interface GrantItem {
  nodeId: string
  nodeName: string
  /** 空 = 迁移前的节点级授权，覆盖该节点的所有资源。 */
  targetId: string
  maxRole: ViewerRole
}

/** 一整套串流参数的存档。 */
export interface PresetItem {
  id: string
  name: string
  codec: string
  height: number
  fps: number
  bitrateKbps: number
  hdr: boolean
  /** fit = 整幅显示，fill = 铺满裁切 */
  scale: string
  virtualDisplay: string
  startCommand: string
  stopCommand: string
}

/** 正在串流的一路 Target。用来在主机卡片上显示状态，并允许结束它。 */
export interface ActiveSessionItem {
  sessionId: string
  nodeId: string
  nodeName: string
  targetId: string
  state: string
  startedAt: string
}

export interface StartSessionRequest {
  nodeId: string
  /** 必填：开在哪张 Target 上，缺了网关直接 400 */
  targetId: string
  width?: number
  height?: number
  fps?: number
  bitrateKbps?: number
  codec?: string
  hdr?: boolean
  /** 选中的屏没启用时怎么接上桌面：extend / only / off（默认） */
  virtualDisplay?: string
}
