# yuyou-web

[English](README.md) | **简体中文**

yuyou 串流系统的浏览器客户端。它既是管理控制台（主机、预设、用户、节点），也是播放串流的观众端。无需安装：画面由浏览器自己解码。

## 它是什么

一个 Vue 3 单页应用，与 [yuyou-gateway](../yuyou-gateway) 通信。管理主机走网关的 REST API；观看串流时，先向网关建立一条 WebSocket 用于信令，然后与节点建立一条 WebRTC 连接：媒体不经过网关。

```
   yuyou-web ──── REST（管理）───────────► yuyou-gateway
      │
      └───── WebSocket /ws/client ──────► yuyou-gateway ───► yuyou-node
      │                                    （仅信令）
      └───── WebRTC：视频 + 音频 + 输入 ─────────────────► yuyou-node
                                            直连，或经 TURN
```

## 设计理念

### 浏览器负责解码，节点就不必转码

节点发送的视频流就是它硬件编码器的原始输出。浏览器把这些帧交给 `VideoDecoder`（WebCodecs）解码，或者作为 RTP 轨道播放，取决于会话协商出的是哪条路径。中间没有任何环节重新编码。这也是节点不需要自己的 GPU 就能服务任意多种信号源的原因。

### 媒体走最短路径，网关只负责介绍两端

一路串流到网关有两条通道：一条控制通道，一条媒体对等连接。网关只为对等连接转发 SDP 和 ICE 候选，除此之外什么都不做。开启 `ForceRelay` 时，对等连接会以 `iceTransportPolicy: 'relay'` 创建，浏览器不会去尝试一条会被网络拖垮的直连路径。

### 键盘是唯一始终可用的输入

串流时鼠标被远端主机接管，工具条几秒后自动隐藏，所以按钮是点不到的。每个客户端操作都有快捷键，并且统一使用 **Ctrl+Alt+Shift** 前缀：没有游戏会用到这个组合，而 Q、Z 这样的裸键必须继续发给主机。快捷键使用 `event.code`（物理键位），所以在任何键盘布局下都一致。

### 说明失败在哪里，而不只是说失败了

建立一路串流要经过几个步骤（票据、socket、对等连接、第一帧）。过渡幕会列出这些步骤，并在失败的那一步下面显示原因，同时提供返回主机列表的入口，或者帮你结束卡住的会话。

### 端点是配置，不是构建产物

网关地址放在 `public/config.json` 里，启动时读取，所以同一个构建产物可以指向任何部署。

### token 保存在 localStorage

开发和生产环境中，网关和 Web 应用通常来自不同的源，而跨源的 Cookie 不会发送。所以 `@simcu/simapi` 把登录 token 保存在 `localStorage` 里。

## 页面

| 路由 | 使用者 | 用途 |
|---|---|---|
| `/hosts` | 用户 | 主机列表：选择目标，设置编码 / 分辨率 / 帧率 / 码率，开始或加入串流 |
| `/stream/:sessionId` | 用户，或通过分享链接进入的访客 | 观看端 |
| `/presets` | 用户 | 保存的串流档位 |
| `/devices` | 用户 | 节点上报的显示器 |
| `/nodes` | 管理员 | 节点列表：改名、删除、刷新、截图、节点配置 |
| `/users` | 管理员 | 用户与按目标的授权 |
| `/s/:token` | 访客 | 兑换分享链接（token + PIN），然后以 `viewer` 或 `full` 角色观看 |

## 观看端

- **视频**由浏览器解码。优先使用 RTP 媒体轨道；通过 DataChannel 传输、由 WebCodecs 解码的帧作为兜底。
- **音频**是一条 Opus 轨道，由 `<video>` 元素播放。
- **输入**通过一条可靠有序的 DataChannel 传输，采用固定的二进制布局：一个类型字节，后跟固定长度的小端负载。包括键盘、鼠标（绝对和相对）、滚轮、文本和手柄状态。手柄更新使用单独的不可靠通道，因为每个包都携带完整状态。
- **工具条**在鼠标移动时出现，随后再次隐藏。它显示当前实际使用的路径（P2P 或中继），并允许用户强制中继或恢复直连；切换会重建对等连接，画面会短暂停顿。
- **指针锁定**把鼠标交给主机；对于只观看的访客，提供自由模式。

快捷键（均需 Ctrl+Alt+Shift）：`A` 工具栏、`X` 全屏、`Q` 退出、`Z` 释放鼠标、`M` 鼠标模式、`S` 统计、`V` 1:1 / 缩放、`N` 静音、`PageUp` / `PageDown` 音量、`G` 日志、`H` 帮助。

## 开发

需要 Node.js 和一个包管理器。仓库里的锁文件是 pnpm 的。

```bash
pnpm install
pnpm dev        # http://localhost:5173
```

开发服务器把 `/api` 和 `/auth` 代理到 `http://127.0.0.1:5141`，它也是 `public/config.json` 里默认的端点。如果你的网关在别处，两处都要改：

```json
{
  "debug": true,
  "endpoints": { "default": "https://gateway.example.com" },
  "defaultEndpoint": "default"
}
```

```bash
pnpm build      # 先用 vue-tsc 做类型检查，再构建到 dist/
pnpm preview
```

`dist/` 是静态文件。可以放在任何静态服务器上；这个应用自己没有服务端部分。

## 目录结构

| 路径 | 职责 |
|---|---|
| `src/main.ts` | 应用启动：Pinia、路由、挂载 |
| `src/App.vue` | 外壳、导航、全局提示、过渡幕 |
| `src/router/` | 路由与登录守卫 |
| `src/views/` | 每个页面一个文件；`StreamView.vue` 是观看端 |
| `src/stream/` | 串流基础组件：帧组装、输入编码、快捷键 |
| `src/components/` | 共用部件：对话框、分享对话框、配置表单 |
| `src/types.ts` | 与网关 `Contracts.cs` 对应的线上传输类型 |
| `src/auth.ts` | 读取 `@simcu/simapi` 写入的 token 键 |
| `public/config.json` | 网关端点，启动时加载 |

`src/types.ts` 是手工对照网关 DTO 维护的。网关的 DTO 变更时，请在同一个改动里同步更新这里。

## 参与贡献

- API 访问使用 `@simcu/simapi/pinia`，业务错误走它统一的错误对象；不要根据 HTTP 状态码分支。
- 不要添加服务端代码。这个应用就是静态文件加浏览器。
- 快捷键保持在 Ctrl+Alt+Shift 前缀上，并且统一定义在 `src/stream/shortcuts.ts` 里。
- 输入是按鼠标事件频率发送的：像 `src/stream/input.ts` 那样复用一个缓冲区来编码，不要每个事件都分配内存。
- 界面文字是中文。新增文案时请放在模板里，便于集中查找。
- 较大的改动请先开 issue，就方案达成一致后再动手。

## 相关项目

- [yuyou-gateway](https://github.com/yuyou-gamestream/yuyou-gateway) — 提供 API 和信令的网关
- [yuyou-node](https://github.com/yuyou-gamestream/yuyou-node) — 串流另一端的节点

## 许可证

[MIT](LICENSE)
