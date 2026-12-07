<template>
  <div class="shell">
    <!-- A stream is a full-window picture: the shell steps aside for it. -->
    <header v-if="!immersive" class="topbar">
      <RouterLink class="brand" to="/hosts">yuyou</RouterLink>
      <nav v-if="authed">
        <RouterLink to="/hosts">主机</RouterLink>
        <RouterLink to="/presets">预设</RouterLink>
        <RouterLink to="/devices">设备</RouterLink>
        <RouterLink v-if="authed && isAdmin" to="/nodes">节点</RouterLink>
        <RouterLink v-if="authed && isAdmin" to="/users">用户</RouterLink>
      </nav>

      <span class="spacer"></span>

      <!-- 用户名 + 下拉：退出藏在里面，且要再确认一次 -->
      <div v-if="authed" class="user-menu">
        <button class="ghost user-btn" @click.stop="menuOpen = !menuOpen">
          {{ me?.username || '账号' }} <span class="caret">▾</span>
        </button>
        <div v-if="menuOpen" class="drop-backdrop" @click="menuOpen = false"></div>
        <div v-if="menuOpen" class="user-drop">
          <div class="user-role">{{ isAdmin ? '管理用户' : '普通用户' }}</div>
          <button class="ghost drop-item" @click="menuOpen = false; askLogout = true">退出登录</button>
        </div>
      </div>

    </header>

    <main :class="{ immersive }">
      <RouterView />
    </main>

    <!-- 全局提示：业务错误、登录过期都从这里出现一次 -->
    <div v-if="toast" :key="toast.id" class="toast" :class="toast.kind" @click="toast = null">
      {{ toast.text }}
    </div>
    <!-- 串流进出场：盖住空白的几秒，揭开时画面已经在跑。
         画成老电视机开机：一条亮线从中间拉开，再报一下走到哪一步了。 -->
    <div
      v-if="transit"
      class="transit"
      :class="{ settled: transit.settled, failed: !!transit.failed }"
    >
      <div class="transit-glow"></div>
      <div class="transit-crt">
        <div class="transit-text">
          <strong>{{ transit.failed ? '连接失败' : transit.title }}</strong>
          <!-- 失败原因：连接过程中出事时它已经写在失败的那一步后面；串流中途
               出事时这张幕是重新拉起来的，没有步骤可挂，原因就得写在这里 ——
               否则幕上只有一句"连接失败"，等于什么都没说。 -->
          <span v-if="transit.failed && transit.steps.length === 0">{{ transit.failed }}</span>
          <span v-else-if="transit.detail">{{ transit.detail }}</span>
        </div>

        <!-- 步骤一直列着，失败的那一步下面直接写原因：用户要知道的是
             "卡在哪、为什么"，而不是一句笼统的失败 -->
        <ul v-if="!transit.closing" class="transit-steps">
          <li v-for="(step, index) in transit.steps" :key="step.label + index" :class="step.state">
            <i></i><span>{{ step.label }}</span>
            <em v-if="step.note">{{ step.note }}</em>
          </li>
        </ul>

        <!-- 失败幕上的两个出口：回去看列表，或者干脆把这路会话结束掉。
             「结束串流」只在串流页上有意义（会话 id 在路由里），别的页面失败时
             本来就没有会话可结束，按钮也就不出现。 -->
        <div v-if="transit.failed" class="transit-actions">
          <button class="transit-back" @click="dismissFailure">返回主机列表</button>
          <!-- 只在"会话还活着"时给结束入口：已经结束了的会话没有东西可结束。 -->
          <button
            v-if="transit.failedCanStop && failedSessionId"
            class="transit-back danger"
            :disabled="stopping"
            @click="stopFailedSession"
          >{{ stopping ? '正在结束…' : '结束串流' }}</button>
        </div>
      </div>
    </div>

    <Modal :open="askLogout" title="退出登录" @close="askLogout = false">
      <p style="margin: 0">确定要退出「{{ me?.username || '当前账号' }}」吗？</p>
      <template #footer>
        <button class="ghost" @click="askLogout = false">取消</button>
        <button class="danger" @click="handleLogout">退出</button>
      </template>
    </Modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { useSimApi } from '@simcu/simapi/pinia'
import Modal from './components/Modal.vue'
import { hasToken } from './auth'
import { showToast, toast } from './toast'
import { transit, dismissTransit } from './transition'

const api = useSimApi()
const router = useRouter()
const route = useRoute()

/** 失败幕上的出口：摘幕并回到主机列表。 */
function dismissFailure() {
  dismissTransit()
  void router.replace({ name: 'hosts' })
}

/**
 * 失败幕上的第二个出口：把这一路会话结束掉再回去。
 *
 * 报错之后那个会话还挂在节点上（编码器在跑、主机被占用），只是没人看了 ——
 * 只"返回列表"会留下一个只等 20 秒才回收的空会话，于是用户在列表上看到
 * "占用中"，还得再点一次"结束串流"。这里一次做完。
 *
 * 会话 id 从路由里取：只有串流页有它，别的页面失败时按钮本来也不出现。
 */
const stopping = ref(false)
const failedSessionId = computed(() =>
  route.name === 'stream' ? String(route.params.sessionId ?? '') : '',
)

async function stopFailedSession() {
  const id = failedSessionId.value
  stopping.value = true
  try {
    if (id) await api.query('/api/sessions/stop', { id })
  } catch {
    // 已经结束了也算达成目的：这条路只是"确保它没在空转"。
  } finally {
    stopping.value = false
    dismissFailure()
  }
}

const authed = ref(hasToken())
const immersive = computed(() => route.name === 'stream')
/** 只有管理用户能看到节点和用户两页；普通用户的主页就是被授权的主机。 */
const isAdmin = ref(false)
const me = ref<{ username: string; role: string } | null>(null)
const menuOpen = ref(false)
const askLogout = ref(false)

async function refreshWhoAmI(retry = true) {
  if (!hasToken()) {
    isAdmin.value = false
    return
  }

  try {
    // 用 SimApi 自带的身份探针：网关不再有 /auth/me。它回的是登录时放进去的
    // SimApiLoginItem —— `type` 是角色数组，显示名在 `meta.name`（那个类型没有
    // 独立的 Name 字段）。
    const res = await api.query<{ id: string; type: string[]; meta?: Record<string, string> }>(
      '/user/info',
      {},
    )
    const role = res.data?.type?.includes('admin') ? 'admin' : 'user'
    me.value = { username: res.data?.meta?.name ?? '', role }
    isAdmin.value = role === 'admin'
  } catch {
    // 登录刚完成时 token 可能还没挂到这次请求上，稍等再问一遍；
    // 再失败就当普通用户处理——管理入口宁可不给，也不能错给。
    if (retry) window.setTimeout(() => void refreshWhoAmI(false), 400)
  }
}

// ── 统一报错 ─────────────────────────────────────────────────────────────────
//
// 页面里各写一套 try/catch 只会得到十种措辞。业务错误全部落到这里：一条提示、
// 停顿几秒、自己消失。401 走的是另一条路（下面是它）。
// 提示本身在 ../toast.ts，页面也能直接调 showToast。

function onUnauthorized() {
  // A token the server no longer honours is not a login: drop it, or the router
  // guard keeps bouncing /login straight back to /hosts and there is no way back in.
  const wasSignedIn = hasToken()
  api.removeToken()
  authed.value = false
  isAdmin.value = false

  if (wasSignedIn) showToast('登录已过期，请重新登录', 'info', 3600)
  if (router.currentRoute.value.name !== 'login') void router.replace({ name: 'login' })
}

onMounted(async () => {

  // Endpoints and debug flag come from public/config.json, so a deployment can
  // be repointed without a rebuild.
  await api.loadFromFile()

  // The library defaults to /auth/check; the gateway uses SimApi's own
  // /user/info route as its "am I still logged in" probe.
  //
  // `tokenStore` 必须显式写：configure 是**整体替换** auth 段，不是 merge ——
  // 只传 check_url 会把默认的 "localstorage" 抹掉，token 于是落进 cookie。而路由
  // 守卫读的是 localStorage（src/auth.ts），两边对不上，登录成功后立刻被踢回
  // /login —— 看起来就是"点了登录没反应"。
  api.configure({ auth: { check_url: '/user/info', tokenStore: 'localstorage' } })

  api.setBusinessCallback(401, onUnauthorized)

  api.setBusinessCallback('common', (data: any) => {
    const code = data?.code
    const message = data?.message || '请求失败'
    console.error('[yuyou]', code, message)

    // 401 also arrives here; it has already been handled above.
    if (code === 401) return

    showToast(message)
  })

  await refreshWhoAmI()
})


// The token lives outside Pinia state, so the header follows the route rather
// than a store getter that does not exist.
router.afterEach(() => {
  authed.value = hasToken()
  // 换账号时先把管理入口收起来，再问服务器：宁可管理员闪一下，
  // 也不能让普通用户在探测回来之前看见「节点」「用户」。
  isAdmin.value = false
  void refreshWhoAmI()
})

async function handleLogout() {
  try {
    await api.logout()   // posts to /auth/logout, SimApi's built-in route
  } finally {
    authed.value = false
    isAdmin.value = false
    me.value = null
    menuOpen.value = false
    askLogout.value = false
    router.replace({ name: 'login' })
  }
}
</script>



