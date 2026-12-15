<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from '../../utils/app_i18n'
import { DEFAULT_MODULE_CENTER } from '../../utils/module_center'
import type { PanelSnapshot } from './panelPoints'

const props = defineProps<{ src: string, snapshot: PanelSnapshot | null, online: boolean }>()
const emit = defineEmits<{ open: [id: string], retry: [] }>()
const { t } = useI18n()
const result = computed(() => props.snapshot?.status === 'ok' ? props.snapshot : null)
const hint = computed(() => {
  switch (props.snapshot?.status) {
    case 'ok': return ''
    case 'auth_unavailable': return t('more.panel.authUnavailable')
    case 'login_required': return t('gameCenter.points.signInRequired')
    case 'feature_disabled': return t('gameCenter.points.walletDisabled')
    case 'network_error': return t('gameCenter.points.loadFailed')
    default: return t('gameCenter.points.loading')
  }
})

// 只取宿主注入的显示字段。打开游戏仍交给模块目录校验，面板不接收游戏地址。
const games = computed(() => {
  let entries = DEFAULT_MODULE_CENTER.modules
  try {
    const raw = new URL(props.src).searchParams.get('game_list')
    const list = raw && JSON.parse(raw)
    if (Array.isArray(list)) entries = list
  } catch { /* 旧导航记录缺少清单，使用内置目录 */ }
  const seen = new Set(['more_panel'])
  return entries.flatMap(entry => {
    const id = entry?.id
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(id) || seen.has(id) || entry.disabled) return []
    seen.add(id)
    return [{ id, name: String(entry.name || id), icon: String(entry.icon || '🎮') }]
  })
})
</script>

<template>
  <div class="playground" data-panel="host">
    <div class="summary">
      <div class="heading">
        <h2>{{ t('more.panel.points') }}</h2>
        <span v-if="online">{{ t('more.panel.connected') }}</span>
      </div>
      <dl>
        <div><dt>{{ t('gameCenter.me.level') }}</dt><dd>{{ result?.wallet.level ?? '—' }}</dd></div>
        <div><dt>{{ t('gameCenter.me.coins') }}</dt><dd>{{ result?.wallet.coin_balance ?? '—' }}</dd></div>
        <div>
          <dt>{{ t('gameCenter.home.tasksTitle') }}</dt>
          <dd>{{ result?.tasks ? result.tasks.completed + '/' + result.tasks.total : '—' }}</dd>
        </div>
      </dl>
      <div v-if="hint" class="status" role="status">
        {{ hint }}
        <button v-if="snapshot?.status === 'auth_unavailable' || snapshot?.status === 'network_error'"
          type="button" @click="emit('retry')">{{ t('gameCenter.points.retry') }}</button>
      </div>
    </div>
    <h2>{{ t('gameCenter.tabs.games') }}</h2>
    <div class="games">
      <button v-for="game in games" :key="game.id" type="button" @click="emit('open', game.id)">
        <span aria-hidden="true">{{ game.icon }}</span>{{ game.name }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.playground {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 8px 16px calc(24px + env(safe-area-inset-bottom));
  color: var(--ui-text);
}
.summary, .games button {
  background: var(--ui-surface);
  border: 1px solid var(--ui-surface-border);
  border-radius: var(--ui-radius-lg, 16px);
}
.summary { margin-bottom: 22px; padding: 16px; }
.heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.heading span, .status button { color: var(--ui-primary); font-size: 13px; }
h2 { margin: 0; font-size: 17px; font-weight: 700; }
dl, .games { display: grid; gap: 10px; margin: 12px 0 0; }
dl { grid-template-columns: repeat(3, minmax(0, 1fr)); text-align: center; }
dt, .status { font-size: 13px; color: var(--ui-text-muted, var(--ui-text-secondary)); }
dd { margin: 4px 0 0; font-size: 21px; font-weight: 700; font-variant-numeric: tabular-nums; }
.status { margin-top: 12px; }
.status button { min-height: 44px; padding: 0 12px; font-weight: 600; }
.games { grid-template-columns: repeat(auto-fit, minmax(min(132px, 100%), 1fr)); }
.games button {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  padding: 12px;
  min-height: 64px;
  text-align: start;
  font-size: 14px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.games span { font-size: 23px; }
.games button:active { border-color: var(--ui-primary); }
</style>
