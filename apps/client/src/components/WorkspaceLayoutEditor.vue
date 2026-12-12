<script setup lang="ts">
import { computed, nextTick, ref, toRef, watch } from 'vue'
import { TModal } from './templates'
import { buildDefaultWorkspaceLayout } from '../config/ui_settings'
import { useAuthStore } from '../stores'
import { cloneWorkspaceLayout, useUiSettings } from '../utils/ui_settings'
import { showToast } from '../utils/toast'
import { useLocale } from '../utils/app_i18n'
import { homeModuleDisplaySession } from '../utils/home_module_sessions'
import { isTestAccountSession } from '../utils/test_account.js'
import { createNotificationChannels, isNotificationChannelAllowed } from '../features/notification/channels'
import { useModalOverlay } from '../composables/useModalOverlay'
import { getEditableModuleGroups, replaceVisibleOrder } from '../features/home/workspaceOrder'
import WorkspaceOrderList from '../features/home/WorkspaceOrderList.vue'

const props = withDefaults(defineProps<{ visible?: boolean; initialTab?: string }>(), {
  visible: false,
  initialTab: 'home'
})
const emit = defineEmits<{ close: [] }>()
const { t } = useLocale()
const auth = useAuthStore()
const settings = useUiSettings()
const draft = ref(buildDefaultWorkspaceLayout())
const activeTab = ref('home')
const loginMethod = ref('')
const listArea = ref<HTMLElement>()
const channels = createNotificationChannels(() => {})
const touched = new Set<string>()
const tabs = ['home', 'notifications'] as const

const widgets = computed(() => draft.value.home.widgetsOrder.map(key => ({
  key,
  title: t(key === 'today_panel' ? 'home.today.blockTitle' : 'workspace.moduleGroup')
})))
const groups = computed(() => {
  if (!props.visible || auth.isTeacher) return []
  const session = homeModuleDisplaySession(auth.isLoggedIn, isTestAccountSession())
  return getEditableModuleGroups(draft.value.home.moduleOrder, loginMethod.value, session).map(group => ({
    id: group.title,
    title: t(group.title),
    items: group.modules.map(module => ({ key: module.id, title: t(module.name) }))
  }))
})
const notifications = computed(() => {
  if (!props.visible || auth.isTeacher) return []
  return draft.value.notifications.cardsOrder
    .filter(key => channels[key] && isNotificationChannelAllowed(key))
    .map(key => ({ key, title: t(channels[key].title) }))
})

const reorder = (section: string, keys: string[]) => {
  touched.add(section)
  const { home, notifications } = draft.value
  if (section === 'widgets') home.widgetsOrder = replaceVisibleOrder(home.widgetsOrder, keys)
  else if (section === 'channels') notifications.cardsOrder = replaceVisibleOrder(notifications.cardsOrder, keys)
  else home.moduleOrder = replaceVisibleOrder(home.moduleOrder, keys)
}

const resetTab = () => {
  const defaults = buildDefaultWorkspaceLayout()
  if (activeTab.value === 'home') {
    reorder('widgets', defaults.home.widgetsOrder)
    for (const group of groups.value) {
      const visible = new Set(group.items.map(item => item.key))
      reorder(group.id, defaults.home.moduleOrder.filter(key => visible.has(key)))
    }
  } else {
    const visible = new Set(notifications.value.map(item => item.key))
    reorder('channels', defaults.notifications.cardsOrder.filter(key => visible.has(key)))
  }
}

const cancel = () => emit('close')
const save = () => {
  const layout = cloneWorkspaceLayout(settings.workspaceLayout)
  if (touched.has('widgets')) layout.home.widgetsOrder = [...draft.value.home.widgetsOrder]
  for (const group of groups.value) {
    if (!touched.has(group.id)) continue
    layout.home.moduleOrder = replaceVisibleOrder(layout.home.moduleOrder, group.items.map(item => item.key))
  }
  if (touched.has('channels')) {
    layout.notifications.cardsOrder = replaceVisibleOrder(
      layout.notifications.cardsOrder, notifications.value.map(item => item.key)
    )
  }
  settings.workspaceLayout = layout
  showToast(t('workspace.saved'), 'success')
  emit('close')
}

useModalOverlay(toRef(props, 'visible'), cancel)
watch(() => props.visible, async visible => {
  if (!visible) return
  touched.clear()
  activeTab.value = !auth.isTeacher && props.initialTab === 'notifications' ? 'notifications' : 'home'
  draft.value = cloneWorkspaceLayout(settings.workspaceLayout)
  try {
    loginMethod.value = localStorage.getItem('hbu_login_method') || ''
  } catch {
    loginMethod.value = ''
  }
  await nextTick()
  listArea.value?.focus({ preventScroll: true })
}, { immediate: true })

watch([() => auth.studentId, () => auth.isTeacher], () => {
  if (props.visible) cancel()
}, { flush: 'sync' })
watch(activeTab, () => {
  if (listArea.value) listArea.value.scrollTop = 0
})
</script>

<template>
  <TModal :visible="visible" :title="t('workspace.title')" width="560px" :close-on-overlay="false" @close="cancel">
    <div class="workspace-editor">
      <div v-if="!auth.isTeacher" class="workspace-tabs">
        <button v-for="tab in tabs" :key="tab" type="button" :aria-pressed="activeTab === tab"
                :data-workspace-tab="tab" @click="activeTab = tab">
          {{ t(tab === 'home' ? 'workspace.home' : 'workspace.notifications') }}
        </button>
      </div>
      <p>{{ t('workspace.help') }}</p>
      <div ref="listArea" class="workspace-order" tabindex="-1">
        <template v-if="activeTab === 'home'">
          <WorkspaceOrderList :title="t('workspace.widgets')" :items="widgets" data-order-group="widgets"
                              @change="reorder('widgets', $event)" />
          <WorkspaceOrderList v-for="group in groups" :key="group.id" :title="group.title"
                              :data-order-group="group.id" :items="group.items" @change="reorder(group.id, $event)" />
        </template>
        <template v-else-if="notifications.length">
          <p>{{ t('workspace.notifyHelp') }}</p>
          <WorkspaceOrderList :title="t('workspace.channels')" :items="notifications" data-order-group="channels"
                              @change="reorder('channels', $event)" />
        </template>
        <p v-else>{{ t('workspace.empty') }}</p>
      </div>
    </div>
    <template #footer>
      <div class="workspace-actions">
        <button type="button" data-order-reset @click="resetTab">{{ t('workspace.reset') }}</button>
        <button type="button" data-order-cancel @click="cancel">{{ t('common.cancel') }}</button>
        <button type="button" data-order-save @click="save">{{ t('common.save') }}</button>
      </div>
    </template>
  </TModal>
</template>

<style scoped>
.workspace-editor p {
  margin: 0 0 10px;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ui-muted);
}
.workspace-order {
  max-height: min(46vh, 490px);
  max-height: min(46dvh, 490px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 4px 2px 2px;
  outline: none;
}
.workspace-tabs, .workspace-actions {
  display: flex;
  width: 100%;
  gap: 6px;
  align-items: center;
}
.workspace-tabs {
  padding: 4px;
  border-radius: 14px;
  background: var(--ui-primary-soft);
  margin-bottom: 12px;
}
.workspace-tabs button, .workspace-actions button {
  padding: 8px 12px;
  min-height: 40px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ui-text);
  border: none;
  border-radius: 10px;
  cursor: pointer;
  background: transparent;
  overflow-wrap: anywhere;
}
.workspace-tabs button { flex: 1; min-width: 0; }
.workspace-tabs button[aria-pressed="true"] { background: var(--ui-surface-elevated); }
.workspace-actions [data-order-reset] { margin-right: auto; color: var(--ui-muted); }
.workspace-actions [data-order-save] { background: var(--ui-primary); color: white; }
@media (max-width: 400px) {
  .workspace-actions button, .workspace-tabs button { padding-inline: 6px; font-size: 13px; }
}
</style>
