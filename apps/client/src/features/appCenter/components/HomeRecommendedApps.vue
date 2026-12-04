<script lang="ts">
export { launchRecommendedApp } from '../useAppCenterCatalog'
</script>

<script setup lang="ts">
import { computed, getCurrentInstance, ref, type PropType } from 'vue'
import { useViewportBreakpoint } from '../../../composables/useViewportBreakpoint'
import { useLocale } from '../../../utils/app_i18n'
import {
  BUILTIN_PLAYGROUND_APP_ID,
  launchRecommendedApp,
  useAppCenterCatalog,
  type RecommendedAppEntry
} from '../useAppCenterCatalog'

const props = defineProps({
  apps: {
    type: Array as PropType<RecommendedAppEntry[]>,
    default: undefined
  },
  role: {
    type: String,
    default: 'student'
  },
  studentId: {
    type: String,
    default: ''
  },
  showMoreAction: {
    type: Boolean,
    default: true
  },
  wide: {
    type: Boolean as PropType<boolean | undefined>,
    default: undefined
  }
})

const emit = defineEmits<{
  (e: 'select-app', entry: RecommendedAppEntry): void
  (e: 'open-more'): void
  (e: 'navigate', view: string): void
}>()

const { t } = useLocale()
const instance = getCurrentInstance()
const viewportWide = useViewportBreakpoint()

const fallbackCatalog =
  props.apps === undefined
    ? useAppCenterCatalog({
        role: () => props.role
      })
    : null

const resolvedApps = computed<RecommendedAppEntry[]>(() => {
  if (Array.isArray(props.apps)) return props.apps
  return fallbackCatalog ? fallbackCatalog.visibleApps.value : []
})

const isWideLayout = computed<boolean>(() =>
  typeof props.wide === 'boolean' ? props.wide : viewportWide.value
)

const maxSlots = computed<number>(() => (isWideLayout.value ? 6 : 4))

const showOverflowMoreTile = computed<boolean>(
  () => resolvedApps.value.length > maxSlots.value
)

const displayedApps = computed<RecommendedAppEntry[]>(() =>
  showOverflowMoreTile.value
    ? resolvedApps.value.slice(0, maxSlots.value - 1)
    : resolvedApps.value
)

const failedIconIds = ref<Set<string>>(new Set())

const hasFailedIcon = (appId: string): boolean => failedIconIds.value.has(appId)

const markIconFailed = (appId: string): void => {
  if (!appId || failedIconIds.value.has(appId)) return
  const next = new Set(failedIconIds.value)
  next.add(appId)
  failedIconIds.value = next
}

const isBuiltinPlayground = (entry: RecommendedAppEntry): boolean =>
  Boolean(entry.isBuiltin) || entry.appId === BUILTIN_PLAYGROUND_APP_ID

const appInitial = (name: string): string => {
  const trimmed = String(name || '').trim()
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : 'A'
}

const hasParentListener = (camelName: string, kebabName: string): boolean => {
  const vnodeProps = instance?.vnode.props
  if (!vnodeProps) return false
  const candidate = vnodeProps[camelName] ?? vnodeProps[kebabName]
  return typeof candidate === 'function' || Array.isArray(candidate)
}

const handleSelectApp = (entry: RecommendedAppEntry): void => {
  emit('select-app', entry)
  if (!hasParentListener('onSelectApp', 'onSelect-app')) {
    void launchRecommendedApp(entry, {
      navigate: (view) => emit('navigate', view),
      studentId: props.studentId,
      t
    })
  }
}

const handleOpenMore = (): void => {
  emit('open-more')
  if (!hasParentListener('onOpenMore', 'onOpen-more')) {
    emit('navigate', 'app_center')
  }
}

defineExpose({
  handleSelectApp,
  handleOpenMore,
  markIconFailed
})
</script>

<template>
  <section
    v-if="resolvedApps.length > 0"
    class="home-recommended-apps bg-white rounded-2xl p-5 card-shadow"
    :aria-label="t('home.recommendedApps.title')"
  >
    <div class="flex justify-between items-center mb-4">
      <h3 class="font-bold text-lg text-gray-800">
        {{ t('home.recommendedApps.title') }}
      </h3>
      <button
        v-if="showMoreAction"
        type="button"
        class="home-recommended-apps__more-btn text-xs text-gray-400 hover:text-blue-500 flex items-center gap-1 transition-colors cursor-pointer"
        data-action="header-more"
        :aria-label="t('home.recommendedApps.moreAria')"
        @click="handleOpenMore"
      >
        <span>{{ t('home.recommendedApps.more') }}</span>
        <i class="fas fa-chevron-right text-[10px]" aria-hidden="true"></i>
      </button>
    </div>

    <div class="home-recommended-apps__grid grid grid-cols-4 md:grid-cols-6 gap-y-4 gap-x-2">
      <button
        v-for="entry in displayedApps"
        :key="entry.appId"
        type="button"
        class="home-recommended-apps__item flex flex-col items-center cursor-pointer group min-w-0"
        :data-app-id="entry.appId"
        @click="handleSelectApp(entry)"
      >
        <span
          v-if="isBuiltinPlayground(entry)"
          class="home-recommended-apps__icon home-recommended-apps__icon--playground w-12 h-12 rounded-[14px] flex items-center justify-center mb-1.5 shadow-sm transition-transform group-hover:scale-105"
        >
          <i class="fas fa-gamepad text-xl text-white" aria-hidden="true"></i>
        </span>
        <span
          v-else
          class="home-recommended-apps__icon home-recommended-apps__icon--remote w-12 h-12 rounded-[14px] flex items-center justify-center mb-1.5 overflow-hidden shadow-sm transition-transform group-hover:scale-105"
        >
          <img
            v-if="entry.iconUrl && !hasFailedIcon(entry.appId)"
            :src="entry.iconUrl"
            :alt="entry.name"
            loading="lazy"
            referrerpolicy="no-referrer"
            class="home-recommended-apps__img w-full h-full object-cover block"
            @error="markIconFailed(entry.appId)"
          />
          <span
            v-else
            class="home-recommended-apps__initial text-lg font-bold text-white leading-none"
            aria-hidden="true"
          >
            {{ appInitial(entry.name) }}
          </span>
        </span>

        <span class="home-recommended-apps__label text-xs text-gray-700 text-center truncate w-full px-0.5">
          {{ entry.name }}
        </span>
      </button>

      <button
        v-if="showOverflowMoreTile"
        type="button"
        class="home-recommended-apps__item home-recommended-apps__item--more flex flex-col items-center cursor-pointer group min-w-0"
        data-action="slot-more"
        :aria-label="t('home.recommendedApps.moreAria')"
        @click="handleOpenMore"
      >
        <span
          class="home-recommended-apps__icon home-recommended-apps__icon--more w-12 h-12 rounded-[14px] flex items-center justify-center mb-1.5 transition-transform group-hover:scale-105"
        >
          <i class="fas fa-th-large text-lg" aria-hidden="true"></i>
        </span>
        <span class="home-recommended-apps__label text-xs text-gray-700 text-center truncate w-full px-0.5">
          {{ t('home.recommendedApps.more') }}
        </span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.home-recommended-apps__grid {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

@media (min-width: 768px) {
  .home-recommended-apps__grid {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

.home-recommended-apps__item,
.home-recommended-apps__more-btn {
  border: 0;
  background: transparent;
  padding: 0;
  -webkit-tap-highlight-color: transparent;
}

.home-recommended-apps__icon--playground {
  background: linear-gradient(135deg, #8b5cf6 0%, #6366f1 100%);
  color: #ffffff;
}

.home-recommended-apps__icon--remote {
  background: linear-gradient(135deg, #3b82f6 0%, #4f46e5 100%);
  color: #ffffff;
}

.home-recommended-apps__icon--more {
  background: #f1f5f9;
  color: #64748b;
}
</style>

<style>
html.dark .home-recommended-apps .home-recommended-apps__icon--more {
  background: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

html.dark .home-recommended-apps .home-recommended-apps__more-btn {
  color: #94a3b8;
}

html.dark .home-recommended-apps .home-recommended-apps__more-btn:hover {
  color: #60a5fa;
}

html.dark .home-recommended-apps .home-recommended-apps__label {
  color: #cbd5e1;
}
</style>
