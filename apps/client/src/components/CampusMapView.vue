<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { isTestAccountSession } from '../utils/test_account.js'
import { isAppStoreBuild } from '../config/app_store_policy'
import { useCampusMap } from '../features/campus-map/composables/useCampusMap'
import { getBuildingCategoryLabel } from '../features/campus-map/data/search'
import { resolveCourseBuilding } from '../features/campus-map/data/courseBuilding'
import { showToast } from '../utils/toast'
import { TPageHeader } from './templates'
import { useLocale } from '../utils/app_i18n'

const { t } = useLocale()

/**
 * i18n 占位符插值：将 key 字典中的 {name} 占位替换为实际值。
 */
const tr = (key: string, params: Record<string, unknown> = {}) => {
  let text = t(key)
  for (const [name, value] of Object.entries(params)) {
    text = text.split(`{${name}}`).join(String(value))
  }
  return text
}

const props = defineProps({
  studentId: { type: String, default: '' },
  initialBuildingId: { type: String, default: null }
})

const emit = defineEmits(['back'])

const mapContainerRef = ref<HTMLElement | null>(null)

const localOnly = isTestAccountSession() || isAppStoreBuild()
const {
  loading, mapReady, errorKey, bundle, searchQuery, searchResults, selectedBuilding,
  locating, routeLoading, actionErrorKey, routeResult, loadMap, locate, selectBuilding,
  clearSelection, planWalkingRoute, formatWalkingDistance, formatWalkingDuration
} = useCampusMap(localOnly)

const handleRefresh = async () => {
  if (await loadMap(mapContainerRef.value, true)) showToast(t('map.toast.refreshed'))
}

onMounted(async () => {
  await loadMap(mapContainerRef.value)
  if (!props.initialBuildingId || !bundle.value || (!mapContainerRef.value && !localOnly)) return
  const building = resolveCourseBuilding(bundle.value.buildings, props.initialBuildingId)
  if (building) selectBuilding(building)
  else showToast(t('map.unknownBuilding'))
})
</script>

<template>
  <div class="campus-map-view">
    <TPageHeader :title="t('map.title')" icon="map" @back="emit('back')">
      <template #actions>
        <button v-if="!localOnly" class="header-action" type="button" :disabled="loading" @click="handleRefresh">
          {{ loading ? t('map.btn.loading') : t('map.btn.refresh') }}
        </button>
      </template>
    </TPageHeader>

    <section v-if="localOnly" class="status-banner">{{ t('map.localDemo') }}</section>
    <section v-else-if="bundle?.offline" class="status-banner warn">{{ t('map.localData') }}</section>
    <section v-if="errorKey" class="status-banner error">{{ t(errorKey) }}</section>
    <section
      v-else-if="mapReady && bundle && !bundle.buildings?.length"
      class="status-banner warn"
    >
      {{ t('map.empty.buildings') }}
    </section>

    <section class="search-panel">
      <input
        v-model="searchQuery"
        class="search-input"
        type="search"
        :placeholder="t('map.search.placeholder')"
        autocomplete="off"
      />
      <button v-if="!localOnly" class="locate-btn" type="button" :disabled="!mapReady || loading || locating || routeLoading"
              @click="locate">{{ t(locating ? 'map.locating' : 'map.btn.locate') }}</button>
    </section>

    <div v-if="actionErrorKey && !selectedBuilding" class="status-banner warn" role="status">{{ t(actionErrorKey) }}</div>
    <section v-if="!localOnly" v-show="!errorKey" class="map-shell">
      <div ref="mapContainerRef" class="map-host" :class="{ ready: mapReady }" />
      <div v-if="!mapReady" class="map-placeholder">{{ t('map.loading') }}</div>
    </section>

    <section v-if="selectedBuilding" class="detail-card">
      <div class="detail-head">
        <div>
          <h3>{{ selectedBuilding.name }}</h3>
          <p>{{ getBuildingCategoryLabel(selectedBuilding.category) }}</p>
        </div>
        <button class="ghost-btn" type="button" @click="clearSelection">{{ t('map.detail.close') }}</button>
      </div>
      <p v-if="selectedBuilding.aliases?.length" class="detail-meta">
        {{ t('map.detail.aliasesPrefix') }}{{ selectedBuilding.aliases.join('、') }}
      </p>
      <div v-if="mapReady" class="detail-actions">
        <button class="primary-btn" type="button" :disabled="loading || locating || routeLoading" @click="planWalkingRoute">
          {{ routeLoading ? t('map.btn.routing') : t('map.btn.walkNav') }}
        </button>
      </div>
      <p v-if="actionErrorKey" class="route-error" role="status">{{ t(actionErrorKey) }}</p>
      <p v-else-if="routeResult" class="route-meta">
        {{ t('map.route.approxPrefix') }}{{ formatWalkingDistance(routeResult.distanceMeters) }} ·
        {{ formatWalkingDuration(routeResult.durationSeconds) }}
      </p>
    </section>

    <section class="results-panel">
      <div class="results-head">
        <h2>{{ t('map.results.title') }}</h2>
        <span>{{ tr('map.results.count', { n: searchResults.length }) }}</span>
      </div>
      <ul class="results-list">
        <li v-for="item in searchResults" :key="item.id">
          <button type="button" class="result-item" :disabled="loading" @click="selectBuilding(item)">
            <strong>{{ item.name }}</strong>
            <span>{{ getBuildingCategoryLabel(item.category) }}</span>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.campus-map-view {
  min-height: 100vh;
  padding: 20px 20px 110px;
  background: var(--ui-bg-gradient, #f5f7fa);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.header-action {
  border: 1px solid var(--ui-surface-border);
  background: var(--ui-primary-soft);
  color: var(--ui-text);
  border-radius: 999px;
  padding: 8px 14px;
  font-size: 13px;
}

.status-banner {
  border-radius: 12px;
  padding: 10px 14px;
  font-size: 13px;
}

.status-banner.warn {
  background: rgba(245, 158, 11, 0.12);
  color: #b45309;
  border: 1px solid rgba(245, 158, 11, 0.25);
}

.status-banner.error {
  background: rgba(239, 68, 68, 0.12);
  color: #b91c1c;
  border: 1px solid rgba(239, 68, 68, 0.25);
}

.search-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
}

.search-input,
.locate-btn,
.result-item,
.primary-btn,
.ghost-btn {
  border-radius: 12px;
  border: 1px solid var(--ui-surface-border);
  background: var(--ui-surface);
  color: var(--ui-text);
}

.search-input {
  min-width: 0;
  padding: 12px 14px;
  font-size: 15px;
}

.locate-btn {
  padding: 0 16px;
  background: var(--ui-primary-soft);
}

.map-shell {
  position: relative;
  height: min(52vh, 420px);
  border-radius: 16px;
  overflow: hidden;
  border: 1px solid var(--ui-surface-border);
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-soft);
}

.map-host {
  width: 100%;
  height: 100%;
}

.map-placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--ui-text-muted, #64748b);
  font-size: 14px;
  pointer-events: none;
}

.detail-card,
.results-panel {
  border-radius: 16px;
  border: 1px solid var(--ui-surface-border);
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-soft);
  padding: 14px;
}

.detail-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: start;
}

.detail-head h3 {
  margin: 0;
  font-size: 18px;
}

.detail-head p,
.detail-meta,
.route-meta,
.route-error {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--ui-text-muted, #64748b);
}

.route-error {
  color: #b91c1c;
}

.detail-actions {
  margin-top: 12px;
}

.primary-btn {
  width: 100%;
  padding: 12px;
  background: #6366f1;
  color: #fff;
  border-color: transparent;
}

.ghost-btn {
  padding: 8px 12px;
  background: var(--ui-primary-soft);
}

.results-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.results-head h2 {
  margin: 0;
  font-size: 16px;
}

.results-head span {
  font-size: 12px;
  color: var(--ui-text-muted, #64748b);
}

.results-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
  max-height: 240px;
  overflow: auto;
}

.result-item {
  width: 100%;
  text-align: left;
  padding: 12px;
  display: flex;
  justify-content: space-between;
  gap: 12px;
}

.result-item strong {
  font-size: 14px;
}

.result-item span {
  font-size: 12px;
  color: var(--ui-text-muted, #64748b);
  white-space: nowrap;
}
</style>
