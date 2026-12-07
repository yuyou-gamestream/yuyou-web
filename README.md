# yuyou-web

**English** | [简体中文](README.zh-CN.md)

The browser client of a yuyou streaming system. It is both the management console (hosts, presets, users, nodes) and the viewer that plays a stream. No installation: the picture is decoded by the browser itself.

## What it is

A Vue 3 single-page app that talks to [yuyou-gateway](../yuyou-gateway). Managing hosts goes over the gateway's REST API. Watching one opens a WebSocket to the gateway for signaling, then a WebRTC peer connection straight to the node: media never passes through the gateway.

```
   yuyou-web ──── REST (manage) ───────────► yuyou-gateway
      │
      └───── WebSocket /ws/client ────────► yuyou-gateway ───► yuyou-node
      │                                     (signaling only)
      └───── WebRTC: video + audio + input ─────────────────► yuyou-node
                                              direct, or via TURN
```

## Design principles

### The browser decodes, so the node does not transcode

The node sends the video stream exactly as its hardware encoder produced it. The browser hands those frames to `VideoDecoder` (WebCodecs) or plays them as an RTP track, depending on which path the session negotiated. Nothing in between re-encodes. This is why the node can serve any number of sources without a GPU of its own.

### Media takes the shortest path; the gateway only introduces the ends

A stream session has two channels to the gateway's socket: a control channel and the media peer connection. The gateway relays SDP and ICE candidates for the peer connection and nothing more. When `ForceRelay` is on, the peer connection is created with `iceTransportPolicy: 'relay'`, so the browser never tries a direct path that the network would starve.

### Keyboard is the only input that is always available

While streaming, the pointer is captured by the remote host and the toolbar hides after a couple of seconds, so buttons cannot be reached. Every client-side action has a shortcut, and they all share the prefix **Ctrl+Alt+Shift**: no game uses that combination, and bare keys like Q or Z must keep going to the host. Shortcuts use `event.code` (physical key position), so they work the same on every keyboard layout.

### Say where it failed, not just that it failed

Connecting a stream takes several steps (ticket, socket, peer connection, first frame). The transition curtain lists them and shows the reason under the step that failed, with a way back to the host list or an offer to end the stuck session.

### The endpoint is configuration, not a build

The gateway address lives in `public/config.json` and is read at startup, so the same build can be pointed at any deployment.

### Tokens stay in localStorage

The gateway and the web app are served from different origins in development and often in production too, where cross-origin cookies are not sent. `@simcu/simapi` keeps the login token in `localStorage` instead.

## Pages

| Route | Who | Purpose |
|---|---|---|
| `/hosts` | user | Host list: pick a target, set codec / resolution / frame rate / bitrate, start or join a stream |
| `/stream/:sessionId` | user, or guest via share link | The viewer |
| `/presets` | user | Saved stream profiles |
| `/devices` | user | Displays reported by the nodes |
| `/nodes` | admin | Node list: rename, delete, refresh, screenshot, node configuration |
| `/users` | admin | Users and per-target permissions |
| `/s/:token` | guest | Redeem a share link (token + PIN), then watch with a `viewer` or `full` role |

## The viewer

- **Video** is decoded by the browser. An RTP media track is preferred; frames over a DataChannel decoded with WebCodecs are the fallback.
- **Audio** is an Opus track played by a `<video>` element.
- **Input** goes over a reliable ordered DataChannel in a fixed binary layout: one type byte, then a fixed little-endian payload. Keyboard, mouse (absolute and relative), scroll, text and gamepad state. Gamepad updates use their own unreliable channel because each packet carries the full state.
- **Toolbar** appears on mouse movement and hides again. It shows the path actually in use (P2P or relay) and lets the user force relay or return to direct, which rebuilds the peer connection and causes a short freeze.
- **Pointer lock** hands the mouse to the host; a free mode is available for guests who only watch.

Shortcuts: `A` toolbar, `X` fullscreen, `Q` leave, `Z` release mouse, `M` mouse mode, `S` statistics, `V` 1:1 / scale, `N` mute, `PageUp` / `PageDown` volume, `G` log, `H` help, all with Ctrl+Alt+Shift.

## Develop

Requires Node.js and a package manager. The lockfile is pnpm's.

```bash
pnpm install
pnpm dev        # http://localhost:5173
```

The dev server proxies `/api` and `/auth` to `http://127.0.0.1:5141`, which is also the default endpoint in `public/config.json`. Change both if your gateway runs elsewhere:

```json
{
  "debug": true,
  "endpoints": { "default": "https://gateway.example.com" },
  "defaultEndpoint": "default"
}
```

```bash
pnpm build      # type-check with vue-tsc, then build to dist/
pnpm preview
```

`dist/` is static files. Serve them from any static host; the app has no server-side part of its own.

## Layout

| Path | Role |
|---|---|
| `src/main.ts` | App bootstrap: Pinia, router, mount |
| `src/App.vue` | Shell, navigation, toasts, the transition curtain |
| `src/router/` | Routes and the auth guard |
| `src/views/` | One file per page; `StreamView.vue` is the viewer |
| `src/stream/` | Stream primitives: frame assembly, input encoding, shortcuts |
| `src/components/` | Shared pieces: modals, share dialog, config form |
| `src/types.ts` | Wire types shared with the gateway's `Contracts.cs` |
| `src/auth.ts` | Reads the token key that `@simcu/simapi` writes |
| `public/config.json` | Gateway endpoint, loaded at startup |

`src/types.ts` mirrors the gateway's DTOs by hand. When a DTO changes on the gateway, update it here in the same change.

## Contributing

- Use `@simcu/simapi/pinia` for API access and keep business errors on its unified error object; do not branch on HTTP status codes.
- Do not add server-side code. The app is static files plus a browser.
- Keep shortcuts on the Ctrl+Alt+Shift prefix and keep them defined in `src/stream/shortcuts.ts`.
- Input is sent at pointer rate: encode into a reused buffer, as `src/stream/input.ts` does, rather than allocating per event.
- The UI text is Chinese. If you add strings, keep them in the templates so they can be found in one place.
- Open an issue before a large change so the approach can be agreed on first.

## Related

- [yuyou-gateway](https://github.com/yuyou-gamestream/yuyou-gateway) — the API and signaling server
- [yuyou-node](https://github.com/yuyou-gamestream/yuyou-node) — the node at the other end of the stream

## Licence

[MIT](LICENSE)
