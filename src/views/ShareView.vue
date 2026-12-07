<template>
  <div class="share-page">
    <div class="card stack" style="gap: 14px; max-width: 420px; width: 100%">
      <div class="row">
        <h1 style="margin: 0; font-size: 19px">加入串流</h1>
        <span class="spacer" style="flex: 1"></span>
        <span class="badge off mono">{{ token.slice(0, 6) }}…</span>
      </div>

      <p class="muted" style="margin: 0">输入主人给你的 6 位 PIN。这个链接第一次打开就绑在这台设备上。</p>

      <div>
        <label for="pin">PIN</label>
        <input
          id="pin"
          v-model.trim="pin"
          class="mono pin"
          inputmode="numeric"
          maxlength="6"
          placeholder="000000"
          @keyup.enter="redeem"
        />
      </div>

      <p v-if="error" class="error" style="margin: 0">{{ error }}</p>

      <button :disabled="pin.length < 6 || busy" @click="redeem">
        {{ busy ? '进入中…' : '进入' }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useSimApi } from '@simcu/simapi/pinia'

// 访客页：没有账号，只有链接里的令牌和主人给的 PIN。
// 换来的东西和登录用户拿到的是同一份（ticket + TURN + ws 地址），
// 只是角色是 viewer 或 full，节点那边按角色决定给不给输入通道。

const route = useRoute()
const router = useRouter()
const api = useSimApi()

const token = String(route.params.token ?? '')
const pin = ref('')
const busy = ref(false)
const error = ref('')

interface Redeemed {
  sessionId: string
  viewerId: string
  role: string
  wsUrl: string
  codec: string
  encoder: string
  width: number
  height: number
  fps: number
}

/** 这台浏览器的身份：分享链接绑的就是它。 */
function deviceId(): string {
  const key = 'yuyou-share-device'
  let id = localStorage.getItem(key)
  if (!id) {
    // crypto.randomUUID 只在安全上下文里有；内网 http 部署上它不存在，
    // 而 getRandomValues 一直都在。
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    id = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    localStorage.setItem(key, id)
  }
  return id
}

async function redeem() {
  busy.value = true
  error.value = ''
  try {
    // 这个接口不挂 [SimApiAuth]：访客没有令牌。
    // 设备标识自己造一个存在 localStorage：页面与 API 不同源时 cookie 发不出去。
    const res = await api.query<Redeemed>('/api/shares/redeem', {
      token,
      pin: pin.value,
      deviceId: deviceId(),
    })
    const info = res.data
    if (!info) {
      error.value = '没有拿到会话'
      return
    }

    // 串流页会把地址里的这些当成"已经谈好了"，不再向 /api/sessions/join 要票。
    await router.push({
      name: 'stream',
      params: { sessionId: info.sessionId },
      query: {
        ws: info.wsUrl,
        viewer: info.viewerId,
        codec: info.codec,
        enc: info.encoder,
        w: String(info.width ?? 0),
        h: String(info.height ?? 0),
        fps: String(info.fps ?? 0),
        guest: '1',
        token,
      },
    })
  } catch (err: any) {
    error.value = err?.message || '进不去'
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.share-page {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
}

.pin {
  letter-spacing: 0.4em;
  font-size: 20px;
  text-align: center;
}
</style>
