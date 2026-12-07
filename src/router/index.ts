import { createRouter, createWebHistory } from 'vue-router'
import { hasToken } from '../auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/hosts' },
    { path: '/login', name: 'login', component: () => import('../views/LoginView.vue') },
    { path: '/hosts', name: 'hosts', component: () => import('../views/HostsView.vue') },
    { path: '/presets', name: 'presets', component: () => import('../views/PresetsView.vue') },
    { path: '/devices', name: 'devices', component: () => import('../views/DevicesView.vue') },
    { path: '/nodes', name: 'nodes', component: () => import('../views/NodesView.vue') },
    { path: '/users', name: 'users', component: () => import('../views/UsersView.vue') },
    { path: '/stream/:sessionId', name: 'stream', component: () => import('../views/StreamView.vue') },
    // 分享链接的落地页：访客没有账号，靠链接里的令牌 + PIN。
    { path: '/s/:token', name: 'share', component: () => import('../views/ShareView.vue') },
  ],
})

// Having a token is not being authorised — the server still decides, and its
// 401 lands on /login through the callback registered in App.vue. This guard
// only spares a pointless round trip.
router.beforeEach((to) => {
  const authed = hasToken()
  // 分享进来的观众没有账号：地址里带着 ws 票据就能看串流页。
  const shared = to.name === 'stream' && Boolean(to.query.ws)
  const open = to.name === 'login' || to.name === 'share' || shared
  if (!authed && !open) return { name: 'login' }
  if (authed && to.name === 'login') return { name: 'hosts' }
  return true
})

export default router
