<template>
  <div class="login">
    <div class="card">
      <h1>登录</h1>
      <form @submit.prevent="handleLogin">
        <label for="u">用户名</label>
        <input id="u" v-model.trim="username" autocomplete="username" autofocus />

        <label for="p">密码</label>
        <input id="p" v-model="password" type="password" autocomplete="current-password" />

        <p v-if="error" class="error">{{ error }}</p>

        <div class="row" style="margin-top: 18px">
          <button type="submit" :disabled="busy || !username || !password">
            {{ busy ? '登录中…' : '登录' }}
          </button>
        </div>
      </form>
    </div>
    <p class="muted" style="text-align: center; margin-top: 16px">
      首次部署的默认账号是 admin / admin123，登录后请立刻修改。
    </p>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useSimApi } from '@simcu/simapi/pinia'

const api = useSimApi()
const router = useRouter()

const username = ref('')
const password = ref('')
const busy = ref(false)
const error = ref('')

async function handleLogin() {
  busy.value = true
  error.value = ''
  try {
    // data carries the token and the library stores it in the simapi cookie.
    await api.login({ username: username.value, password: password.value })
    router.replace({ name: 'hosts' })
  } catch (err: any) {
    error.value = err?.message || '登录失败'
  } finally {
    busy.value = false
  }
}
</script>
