<script setup>
/**
 * 学习通收件箱 — 复用 school_inbox，仅展示 chaoxing 源；链接可跳转
 * Issue: #437
 */
import { computed, nextTick, onMounted, ref } from 'vue'
import { invokeNative, isNativeHostRuntime } from '../platform/native'
import { openExternal } from '../utils/external_link'
import { formatRelativeTime } from '../utils/time.js'
import { buildSchoolInboxDetailHtml } from '../utils/school_inbox_content.js'
import { showToast } from '../utils/toast'
import { pushDebugLog } from '../utils/debug_logger'
import { t as tf, useI18n } from '../utils/app_i18n'
import { TPageHeader, TEmptyState } from './templates'

// #790：响应式取词（语言切换即时生效）；tf 为整句插值（{n} 占位）
const { t: tLocale } = useI18n()

const props = defineProps({
  studentId: { type: String, default: '' }
})
const emit = defineEmits(['back', 'logout'])

const loading = ref(false)
const detailLoading = ref(false)
const error = ref('')
const items = ref([])
const selected = ref(null)
// #1148：离线回退状态（后端网络失败 + 命中持久缓存快照时返回 offline:true + syncTime）
const offline = ref(false)
const offlineSyncTime = ref('')
/** 学习通收件箱必须走 chaoxing 源；门户模式只会拉教务 tzsjx，过滤后恒为空 */
const CHAOXING_LOGIN_MODE = 'chaoxing'

const unreadCount = computed(() => items.value.filter((i) => !i.isRead).length)
const detailHtml = computed(() =>
  selected.value ? buildSchoolInboxDetailHtml(selected.value.body) : ''
)

const normalizeItem = (item) => ({
  id: String(item?.id || ''),
  title: String(item?.title || tLocale('notify.inbox.untitled')),
  summary: String(item?.summary || ''),
  body: String(item?.body || item?.summary || ''),
  createdAt: String(item?.createdAt || item?.created_at || ''),
  isRead: !!(item?.isRead ?? item?.is_read),
  source: String(item?.source || ''),
  uuid: String(item?.uuid || '')
})

const formatItemTime = (value) => {
  const text = String(value || '').trim()
  if (!text) return tLocale('notify.inbox.unknownTime')
  // 学习通 sendTime 多为 "2026-05-25 17:51:45"
  const parsed = Date.parse(text.replace(/-/g, '/'))
  if (!Number.isFinite(parsed)) return text
  return formatRelativeTime(new Date(parsed).toISOString()) || text
}

const fetchList = async ({ force = false } = {}) => {
  loading.value = true
  error.value = ''
  const t0 = Date.now()
  pushDebugLog('ChaoxingInbox', `load inbox force=${force}`, 'info')
  try {
    if (!isNativeHostRuntime()) {
      throw new Error(tLocale('notify.cx.clientOnly'))
    }
    // 强制 chaoxing：不要用 localStorage 的 portal，否则后端只拉教务通知
    const res = await invokeNative('school_inbox_fetch', {
      loginMode: CHAOXING_LOGIN_MODE,
      login_mode: CHAOXING_LOGIN_MODE,
      force
    })
    const raw = Array.isArray(res?.items) ? res.items : []
    items.value = raw
      .map(normalizeItem)
      .filter((i) => i.source === 'chaoxing' || String(i.id).startsWith('chaoxing:'))
    // #1148：后端离线快照（断网时命中 SQLite 持久缓存）→ 展示离线横幅
    offline.value = res?.offline === true
    offlineSyncTime.value = String(res?.syncTime || res?.sync_time || '')
    if (!items.value.length && res?.error) {
      error.value = String(res.error)
    }
    pushDebugLog(
      'ChaoxingInbox',
      `inbox done count=${items.value.length} (${Date.now() - t0}ms)`,
      'info'
    )
  } catch (e) {
    offline.value = false
    offlineSyncTime.value = ''
    error.value = String(e?.message || e || tLocale('notify.cx.loadFailed'))
    pushDebugLog('ChaoxingInbox', `inbox failed: ${error.value}`, 'error')
  } finally {
    loading.value = false
  }
}

const openDetail = async (item) => {
  selected.value = item
  detailLoading.value = true
  try {
    if (!isNativeHostRuntime()) return
    const res = await invokeNative('school_inbox_detail_fetch', {
      loginMode: CHAOXING_LOGIN_MODE,
      login_mode: CHAOXING_LOGIN_MODE,
      itemId: item.id,
      item_id: item.id,
      fallback: item
    })
    if (res) {
      selected.value = normalizeItem({ ...item, ...res })
    }
  } catch (e) {
    showToast(String(e?.message || e || tLocale('notify.inbox.detailLoadFailed')))
  } finally {
    detailLoading.value = false
    nextTick(() => bindLinkClicks())
  }
}

const closeDetail = () => {
  selected.value = null
}

const handleChaoxingLink = async (href) => {
  const url = String(href || '').trim()
  if (!url) return
  const lower = url.toLowerCase()
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:')
  ) {
    showToast(tLocale('notify.cx.unsafeLinkBlocked'))
    return
  }
  try {
    await openExternal(url)
  } catch (e) {
    showToast(String(e?.message || e || tLocale('notify.cx.openLinkFailed')))
  }
}

const bindLinkClicks = () => {
  const root = document.querySelector('.cx-inbox-detail-body')
  if (!root) return
  root.querySelectorAll('a[href]').forEach((a) => {
    a.addEventListener(
      'click',
      (ev) => {
        ev.preventDefault()
        void handleChaoxingLink(a.getAttribute('href'))
      },
      { once: false }
    )
  })
}

const markRead = async () => {
  if (!selected.value?.id || selected.value.isRead) return
  try {
    await invokeNative('school_inbox_mark_read', {
      loginMode: CHAOXING_LOGIN_MODE,
      login_mode: CHAOXING_LOGIN_MODE,
      itemId: selected.value.id,
      item_id: selected.value.id
    })
    selected.value = { ...selected.value, isRead: true }
    items.value = items.value.map((i) =>
      i.id === selected.value.id ? { ...i, isRead: true } : i
    )
  } catch (e) {
    showToast(String(e?.message || e || tLocale('notify.inbox.markReadFailed')))
  }
}

onMounted(fetchList)
</script>

<template>
  <div class="cx-inbox-page">
    <TPageHeader
      :title="tLocale('notify.cx.title')"
      icon="inbox"
      @back="selected ? closeDetail() : emit('back')"
    >
      <template #actions>
        <button
          type="button"
          class="cx-inbox-btn ghost"
          :disabled="loading"
          @click="fetchList({ force: true })"
        >
          {{ loading ? tLocale('notify.inbox.refreshing') : tLocale('notify.inbox.refresh') }}
        </button>
      </template>
    </TPageHeader>

    <div class="cx-inbox-body">
      <!-- #1148：离线横幅（网络失败 + 持久缓存命中时，后端返回 offline:true + syncTime） -->
      <p v-if="offline" class="cx-inbox-offline-banner">
        {{ tf('notify.inbox.offlineBanner', { time: formatRelativeTime(offlineSyncTime) || offlineSyncTime }) }}
      </p>
      <p v-if="unreadCount" class="cx-inbox-unread">{{ tf('notify.inbox.unreadCount', { n: unreadCount }) }}</p>
      <TEmptyState v-if="loading && !items.length" type="loading" :message="tLocale('notify.cx.loading')" />
      <TEmptyState v-else-if="error && !items.length" type="error" :message="error" />

      <template v-if="!selected">
        <TEmptyState
          v-if="!loading && !items.length && !error"
          type="empty"
          :message="tLocale('notify.cx.empty')"
        />
        <p v-else-if="!loading && items.length" class="cx-inbox-count">{{ tf('notify.inbox.totalCount', { n: items.length }) }}</p>
        <button
          v-for="item in items"
          :key="item.id"
          type="button"
          class="cx-inbox-row"
          @click="openDetail(item)"
        >
          <div class="cx-inbox-row-top">
            <span class="cx-inbox-title" :class="{ unread: !item.isRead }">{{ item.title }}</span>
            <span class="cx-inbox-time">{{ formatItemTime(item.createdAt) }}</span>
          </div>
          <p class="cx-inbox-summary">{{ item.summary || tLocale('notify.cx.viewDetail') }}</p>
        </button>
      </template>

      <section v-else class="cx-inbox-detail">
        <h3>{{ selected.title }}</h3>
        <p class="cx-inbox-time">{{ formatItemTime(selected.createdAt) }}</p>
        <TEmptyState v-if="detailLoading" type="loading" :message="tLocale('notify.inbox.loadingDetail')" />
        <div v-else class="cx-inbox-detail-body" v-html="detailHtml" />
        <div class="cx-inbox-actions">
          <button type="button" class="cx-inbox-btn" @click="closeDetail">{{ tLocale('notify.inbox.backToList') }}</button>
          <button
            v-if="!selected.isRead"
            type="button"
            class="cx-inbox-btn primary"
            @click="markRead"
          >
            {{ tLocale('notify.inbox.markRead') }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.cx-inbox-page {
  min-height: 100%;
  background: #f6fafe;
  color: #1e293b;
  padding-bottom: 104px;
}
.cx-inbox-body {
  padding: 12px 16px 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.cx-inbox-count {
  margin: 0 0 8px;
  font-size: 12px;
  color: #64748b;
  font-weight: 600;
}
.cx-inbox-unread {
  margin: 0;
  font-size: 13px;
  color: var(--ui-muted, #64748b);
}
/* #1148：离线横幅（样式沿用本视图的 color-mix 设计语言） */
.cx-inbox-offline-banner {
  margin: 0;
  padding: 8px 12px;
  border-radius: 12px;
  background: color-mix(in oklab, #d97706 14%, transparent);
  color: #92400e;
  font-size: 12px;
  font-weight: 600;
}
html.dark .cx-inbox-offline-banner {
  background: color-mix(in oklab, #d97706 22%, transparent);
  color: #fcd34d;
}
.cx-inbox-btn {
  border: 1px solid color-mix(in oklab, var(--ui-primary) 24%, transparent);
  background: var(--ui-surface, #fff);
  color: var(--ui-text, #0f172a);
  border-radius: 999px;
  padding: 8px 12px;
  font-size: 13px;
  font-weight: 600;
}
.cx-inbox-btn.ghost {
  border: none;
  background: transparent;
  color: var(--ui-primary, #2563eb);
}
.cx-inbox-btn.primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
.cx-inbox-row {
  width: 100%;
  cursor: pointer;
  text-align: left;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  border-radius: 14px;
  padding: 12px;
  color: inherit;
  box-shadow: 0 4px 15px rgba(15, 23, 42, 0.04);
}
.cx-inbox-row-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.cx-inbox-title {
  font-weight: 600;
  font-size: 14px;
}
.cx-inbox-title.unread {
  color: var(--ui-primary, #2563eb);
}
.cx-inbox-time,
.cx-inbox-summary {
  font-size: 12px;
  color: var(--ui-muted, #64748b);
  margin: 4px 0 0;
}
.cx-inbox-detail {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  padding: 12px;
  box-shadow: 0 4px 15px rgba(15, 23, 42, 0.04);
}
.cx-inbox-detail h3 {
  margin: 0;
  font-size: 16px;
}
html.dark .cx-inbox-page {
  background: var(--ui-bg, #0b1220);
  color: var(--ui-text, #e2e8f0);
}
html.dark .cx-inbox-row,
html.dark .cx-inbox-detail {
  background: var(--ui-surface, #111827);
  border-color: #334155;
}
.cx-inbox-detail-body {
  margin-top: 12px;
  font-size: 14px;
  line-height: 1.6;
  word-break: break-word;
}
.cx-inbox-detail-body :deep(a) {
  color: var(--ui-primary, #2563eb);
}
.cx-inbox-actions {
  display: flex;
  gap: 8px;
  margin-top: 14px;
}
</style>
