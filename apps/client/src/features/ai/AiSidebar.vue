<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  ArrowLeft,
  Check,
  Loader2,
  MessageSquare,
  PanelLeftClose,
  Pencil,
  Search,
  SquarePen,
  Trash2,
  X
} from 'lucide-vue-next'
import { formatSessionTime, groupSessionsByTime } from './chat-model.js'

const props = defineProps<{
  open: boolean
  isMobile: boolean
  sessions: any[]
  searchResults: any[] | null
  activeSessionId: string
  runningSessionIds: string[]
  totalCount: number
  hasMore: boolean
  loadingMore: boolean
  searchQuery: string
  searchingRemote: boolean
}>()

const emit = defineEmits<{
  close: []
  back: []
  newChat: []
  select: [id: string]
  delete: [id: string]
  rename: [id: string, title: string]
  search: [query: string]
  loadMore: []
}>()

const localSearch = ref(props.searchQuery)
const editingId = ref('')
const editingTitle = ref('')
const editInputRef = ref<HTMLInputElement | null>(null)
let searchDebounce = 0

watch(
  () => props.searchQuery,
  (val) => {
    if (val !== localSearch.value) localSearch.value = val
  }
)

const handleSearchInput = (e: Event) => {
  const val = (e.target as HTMLInputElement).value
  localSearch.value = val
  window.clearTimeout(searchDebounce)
  searchDebounce = window.setTimeout(() => {
    emit('search', val)
  }, 240)
}

const clearSearch = () => {
  localSearch.value = ''
  window.clearTimeout(searchDebounce)
  emit('search', '')
}

const visibleSessions = computed(() => {
  if (props.searchResults !== null) return props.searchResults
  return props.sessions
})

const groupedSessions = computed(() =>
  groupSessionsByTime(visibleSessions.value, {
    today: '今天',
    yesterday: '昨天',
    week: '近 7 天',
    earlier: '更早'
  })
)

const runningSet = computed(() => new Set(props.runningSessionIds || []))

const bindEditInputRef = (el: unknown) => {
  editInputRef.value = el instanceof HTMLInputElement ? el : null
}

const beginRename = async (session: any) => {
  editingId.value = session.id
  editingTitle.value = session.title || ''
  await nextTick()
  const raw = editInputRef.value as HTMLInputElement | HTMLInputElement[] | null
  const inputEl = Array.isArray(raw) ? raw[0] : raw
  inputEl?.focus()
  inputEl?.select()
}

const onRenameKeydown = (e: KeyboardEvent) => {
  if (e.isComposing) return
  if (e.key === 'Enter') {
    e.preventDefault()
    commitRename()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    cancelRename()
  }
}

onBeforeUnmount(() => {
  window.clearTimeout(searchDebounce)
})

const commitRename = () => {
  const id = editingId.value
  const next = editingTitle.value.trim()
  editingId.value = ''
  if (!id || !next) return
  emit('rename', id, next)
}

const cancelRename = () => {
  editingId.value = ''
  editingTitle.value = ''
}
</script>

<template>
  <Transition name="cdx-backdrop">
    <div v-if="isMobile && open" class="cdx-drawer-backdrop" @click="emit('close')"></div>
  </Transition>

  <aside
    class="cdx-sidebar"
    :class="{ 'is-open': open, 'is-mobile': isMobile, 'is-collapsed': !isMobile && !open }"
    aria-label="会话列表"
  >
    <div class="cdx-sidebar-top">
      <button type="button" class="cdx-icon-btn" title="返回应用" @click="emit('back')">
        <ArrowLeft :size="16" />
      </button>
      <span class="cdx-brand">校园助手</span>
      <button type="button" class="cdx-icon-btn" title="收起侧边栏" @click="emit('close')">
        <PanelLeftClose :size="16" />
      </button>
    </div>

    <div class="cdx-sidebar-actions">
      <button type="button" class="cdx-new-thread-btn" @click="emit('newChat')">
        <SquarePen :size="15" />
        <span>新对话</span>
      </button>

      <div class="cdx-search-box">
        <Search :size="14" class="cdx-search-icon" />
        <input
          type="text"
          class="cdx-search-input"
          :value="localSearch"
          placeholder="搜索全部历史对话…"
          @input="handleSearchInput"
        >
        <Loader2 v-if="searchingRemote" :size="13" class="cdx-spin cdx-search-clear" />
        <button v-else-if="localSearch" type="button" class="cdx-search-clear" aria-label="清除搜索" @click="clearSearch">
          <X :size="13" />
        </button>
      </div>
    </div>

    <div class="cdx-sidebar-meta">
      <span>{{ searchResults !== null ? `找到 ${visibleSessions.length} 条对话` : `全部对话 · ${totalCount}` }}</span>
    </div>

    <div class="cdx-thread-scroll">
      <div v-if="!groupedSessions.length" class="cdx-thread-empty">
        {{ searchResults !== null ? '未找到匹配的历史对话' : '暂无对话记录' }}
      </div>

      <div v-for="group in groupedSessions" :key="group.key" class="cdx-thread-group">
        <div class="cdx-group-label">{{ group.label }}</div>
        <div
          v-for="session in group.items"
          :key="session.id"
          class="cdx-thread-item"
          :class="{ active: session.id === activeSessionId }"
          @click="editingId !== session.id && emit('select', session.id)"
        >
          <span v-if="runningSet.has(session.id)" class="cdx-running-dot" title="后台生成中"></span>
          <MessageSquare v-else :size="13" class="cdx-thread-icon" />

          <div v-if="editingId === session.id" class="cdx-edit-row" @click.stop>
            <input
              :ref="bindEditInputRef"
              v-model="editingTitle"
              type="text"
              class="cdx-edit-input"
              maxlength="60"
              @keydown="onRenameKeydown"
              @blur="commitRename"
            >
            <button type="button" class="cdx-mini-btn" aria-label="保存" @mousedown.prevent="commitRename">
              <Check :size="13" />
            </button>
          </div>
          <template v-else>
            <div class="cdx-thread-body">
              <div class="cdx-thread-title">{{ session.title || '新对话' }}</div>
              <div class="cdx-thread-time">{{ formatSessionTime(session.updatedAt) }}</div>
            </div>
            <div class="cdx-thread-ops" @click.stop>
              <button type="button" class="cdx-mini-btn" title="重命名" @click="beginRename(session)">
                <Pencil :size="12" />
              </button>
              <button type="button" class="cdx-mini-btn danger" title="删除对话" @click="emit('delete', session.id)">
                <Trash2 :size="12" />
              </button>
            </div>
          </template>
        </div>
      </div>

      <button
        v-if="hasMore && searchResults === null"
        type="button"
        class="cdx-load-more"
        :disabled="loadingMore"
        @click="emit('loadMore')"
      >
        <Loader2 v-if="loadingMore" :size="13" class="cdx-spin" />
        <span>{{ loadingMore ? '加载更多历史中…' : '加载更早的历史对话' }}</span>
      </button>
    </div>
  </aside>
</template>

<style scoped>
.cdx-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 140;
  background: rgba(0, 0, 0, 0.36);
  backdrop-filter: blur(3px);
}

.cdx-sidebar {
  width: 268px;
  flex: 0 0 268px;
  height: 100%;
  background: var(--cdx-sidebar-bg);
  border-right: 1px solid var(--cdx-border);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition: width 240ms cubic-bezier(0.22, 1, 0.36, 1),
    flex-basis 240ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 200ms ease;
}

.cdx-sidebar.is-collapsed {
  width: 0;
  flex-basis: 0;
  border-right-color: transparent;
  opacity: 0;
  pointer-events: none;
}

.cdx-sidebar.is-mobile {
  position: fixed;
  inset: 0 auto 0 0;
  z-index: 160;
  width: min(296px, 84vw);
  padding-top: env(safe-area-inset-top, 0px);
  padding-bottom: env(safe-area-inset-bottom, 0px);
  transform: translateX(-104%);
  box-shadow: var(--cdx-drawer-shadow);
}

.cdx-sidebar.is-mobile.is-open {
  transform: translateX(0);
}

.cdx-sidebar-top {
  height: 50px;
  padding: 0 10px 0 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
}

.cdx-brand {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--cdx-text);
  letter-spacing: -0.01em;
}

.cdx-icon-btn {
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--cdx-text-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease;
}

.cdx-icon-btn:hover {
  background: var(--cdx-surface-hover);
  color: var(--cdx-text);
}

.cdx-sidebar-actions {
  padding: 4px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex-shrink: 0;
}

.cdx-new-thread-btn {
  width: 100%;
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid var(--cdx-border);
  background: var(--cdx-surface);
  color: var(--cdx-text);
  font-size: 13px;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease, transform 120ms ease;
}

.cdx-new-thread-btn:hover {
  background: var(--cdx-surface-raised);
  border-color: var(--cdx-border-strong);
}

.cdx-new-thread-btn:active {
  transform: scale(0.985);
}

.cdx-search-box {
  height: 32px;
  padding: 0 9px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: var(--cdx-surface-subtle);
  display: flex;
  align-items: center;
  gap: 7px;
  transition: border-color 160ms ease, background-color 160ms ease;
}

.cdx-search-box:focus-within {
  border-color: var(--cdx-border-strong);
  background: var(--cdx-surface);
}

.cdx-search-icon {
  color: var(--cdx-text-muted);
  flex-shrink: 0;
}

.cdx-search-box input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  color: var(--cdx-text);
  font-size: 12.5px;
}

.cdx-search-box input::placeholder {
  color: var(--cdx-text-muted);
}

.cdx-search-clear {
  border: none;
  background: transparent;
  color: var(--cdx-text-muted);
  padding: 2px;
  display: inline-flex;
  cursor: pointer;
}

.cdx-sidebar-meta {
  padding: 2px 14px 6px;
  font-size: 11.5px;
  color: var(--cdx-text-muted);
  flex-shrink: 0;
}

.cdx-thread-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 8px 16px;
  overscroll-behavior: contain;
}

.cdx-thread-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--cdx-text-muted);
}

.cdx-thread-group {
  margin-bottom: 12px;
}

.cdx-group-label {
  padding: 6px 8px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--cdx-text-muted);
  letter-spacing: 0.01em;
}

.cdx-thread-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 8px;
  border-radius: 9px;
  cursor: pointer;
  color: var(--cdx-text-secondary);
  transition: background-color 140ms ease, color 140ms ease;
}

.cdx-thread-item:hover {
  background: var(--cdx-surface-hover);
  color: var(--cdx-text);
}

.cdx-thread-item.active {
  background: var(--cdx-surface-active);
  color: var(--cdx-text);
}

.cdx-thread-icon {
  flex-shrink: 0;
  opacity: 0.55;
}

.cdx-running-dot {
  width: 7px;
  height: 7px;
  margin: 0 3px;
  border-radius: 50%;
  background: #10b981;
  flex-shrink: 0;
  box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.55);
  animation: cdxPulseDot 1.6s ease-out infinite;
}

.cdx-thread-body {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.cdx-sidebar.is-mobile .cdx-thread-body {
  padding-right: 54px;
}

.cdx-thread-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 450;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cdx-thread-item.active .cdx-thread-title {
  font-weight: 550;
}

.cdx-thread-time {
  font-size: 11px;
  color: var(--cdx-text-muted);
  flex-shrink: 0;
}

.cdx-thread-ops {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  display: flex;
  align-items: center;
  gap: 2px;
  padding-left: 10px;
  opacity: 0;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, var(--cdx-sidebar-bg) 28%);
  transition: opacity 140ms ease;
}

.cdx-thread-item:hover .cdx-thread-ops,
.cdx-thread-item.active .cdx-thread-ops {
  opacity: 1;
  pointer-events: auto;
}

.cdx-thread-item:hover .cdx-thread-time,
.cdx-thread-item.active .cdx-thread-time {
  opacity: 0;
}

.cdx-mini-btn {
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--cdx-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.cdx-mini-btn:hover {
  background: var(--cdx-surface-hover);
  color: var(--cdx-text);
}

.cdx-mini-btn.danger:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.1);
}

.cdx-edit-row {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 4px;
}

.cdx-edit-input {
  flex: 1;
  min-width: 0;
  height: 24px;
  padding: 0 6px;
  border-radius: 6px;
  border: 1px solid var(--cdx-border-strong);
  background: var(--cdx-surface);
  color: var(--cdx-text);
  font-size: 12.5px;
  outline: none;
}

.cdx-load-more {
  width: 100%;
  margin-top: 8px;
  height: 32px;
  border-radius: 8px;
  border: 1px dashed var(--cdx-border);
  background: transparent;
  color: var(--cdx-text-muted);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  transition: border-color 150ms ease, color 150ms ease, background-color 150ms ease;
}

.cdx-load-more:hover:not(:disabled) {
  border-color: var(--cdx-border-strong);
  color: var(--cdx-text);
  background: var(--cdx-surface-hover);
}

.cdx-spin {
  animation: cdxSpin 1s linear infinite;
}

@keyframes cdxSpin {
  to {
    transform: rotate(360deg);
  }
}

@keyframes cdxPulseDot {
  0% {
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.5);
  }
  70% {
    box-shadow: 0 0 0 6px rgba(16, 185, 129, 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0);
  }
}

.cdx-backdrop-enter-active,
.cdx-backdrop-leave-active {
  transition: opacity 200ms ease;
}

.cdx-backdrop-enter-from,
.cdx-backdrop-leave-to {
  opacity: 0;
}

@media (hover: none) {
  .cdx-thread-ops {
    opacity: 1;
    pointer-events: auto;
  }
  .cdx-thread-time {
    display: none;
  }
}
</style>
