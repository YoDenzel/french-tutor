<script setup lang="ts">
import { ref } from 'vue';
import { db } from '../lib/db';
import { useTutorStore } from '../composables/useTutorStore';

const { refreshSnap } = useTutorStore();

const method = ref<'link' | 'password'>('link');
const email = ref('');
const password = ref('');
const sent = ref(false);
const busy = ref(false);
const error = ref('');

function switchMethod(next: 'link' | 'password') {
  method.value = next;
  sent.value = false;
  error.value = '';
}

async function submitLink() {
  if (!email.value.trim()) return;
  busy.value = true;
  error.value = '';
  try {
    await db.sendMagicLink(email.value.trim());
    sent.value = true;
  } catch (err: unknown) {
    error.value = (err as Error)?.message || 'Не удалось отправить ссылку';
  } finally {
    busy.value = false;
  }
}

async function submitPassword() {
  if (!email.value.trim() || !password.value) return;
  busy.value = true;
  error.value = '';
  try {
    await db.signInWithPassword(email.value.trim(), password.value);
    await refreshSnap();
  } catch (err: unknown) {
    error.value = (err as Error)?.message || 'Неверный email или пароль';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="auth-wrap">
    <div class="auth-folio stack">
      <div>
        <div class="wordmark-fr" style="font-size: 2.5rem; cursor: default">Français</div>
        <p class="muted" style="margin: 8px 0 0; font-size: 0.92rem">Личный cahier. Вход один раз на устройство.</p>
      </div>

      <div class="quick-chips">
        <button
          class="quick-chip"
          :class="{ 'is-active': method === 'link' }"
          type="button"
          @click="switchMethod('link')"
        >
          Ссылка на почту
        </button>
        <button
          class="quick-chip"
          :class="{ 'is-active': method === 'password' }"
          type="button"
          @click="switchMethod('password')"
        >
          Пароль (iPhone PWA)
        </button>
      </div>

      <template v-if="method === 'link'">
        <template v-if="sent">
          <div class="verdict-card verdict-correct stack" style="gap: 6px">
            <strong>Ссылка отправлена</strong>
            <div style="font-size: 0.88rem">
              Открой письмо на <strong>{{ email }}</strong> в этом браузере. Потом в Настройках можно задать пароль для
              входа через Face ID на iPhone.
            </div>
          </div>
          <button class="text-action" type="button" @click="sent = false">Отправить ещё раз</button>
        </template>
        <form v-else class="stack" @submit.prevent="submitLink">
          <input
            v-model="email"
            class="ui-input"
            type="email"
            required
            placeholder="Твой email"
            autocomplete="email"
          />
          <button class="btn btn-primary btn-full" type="submit" :disabled="busy">
            {{ busy ? 'Отправляю ссылку…' : 'Получить ссылку для входа' }}
          </button>
        </form>
      </template>

      <form v-else class="stack" @submit.prevent="submitPassword">
        <input
          v-model="email"
          class="ui-input"
          type="email"
          required
          placeholder="Твой email"
          autocomplete="username"
        />
        <input
          v-model="password"
          class="ui-input"
          type="password"
          required
          placeholder="Пароль"
          autocomplete="current-password"
        />
        <button class="btn btn-primary btn-full" type="submit" :disabled="busy">
          {{ busy ? 'Вхожу…' : 'Войти' }}
        </button>
        <p class="subtle" style="margin: 0; font-size: 0.82rem">
          Если пароль ещё не задан — войди по ссылке на почту и задай его в Настройках.
        </p>
      </form>

      <div v-if="error" class="verdict-card verdict-wrong" style="font-size: 0.86rem">
        {{ error }}
      </div>
    </div>
  </div>
</template>
