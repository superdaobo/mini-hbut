<script setup>
/**
 * 课表抽屉：学期选择 / 课程样式 / 自定义课程管理 / 云同步 / 数据导出。
 */
import { computed } from 'vue'
// #788 i18n：文案经 useI18n 响应式取词
import { useI18n } from '../../../utils/app_i18n'
import { useModalOverlay } from '../../../composables/useModalOverlay'
import GlassChoices from '../../appearance/glass/GlassChoices.vue'
import GlassSheetFace from '../../appearance/glass/GlassSheetFace.vue'
import { useSheetMotion } from '../../appearance/glass/sheetMotion'

const props = defineProps({
  showMenu: { type: Boolean, default: false },
  semesterOptions: { type: Array, default: () => [] },
  semesterDraft: { type: String, default: '' },
  semesterLoading: { type: Boolean, default: false },
  loading: { type: Boolean, default: false },
  semesterError: { type: String, default: '' },
  scheduleCourseCardStyle: { type: String, default: 'modern' },
  scheduleViewMode: { type: String, default: 'all' },
  // #1116：冲突显示方式（merged / side-by-side），与课程卡片外观独立
  scheduleConflictDisplayMode: { type: String, default: 'merged' },
  viewModeOptions: { type: Array, default: () => [] },
  styleOptions: { type: Array, default: () => [] },
  conflictDisplayOptions: { type: Array, default: () => [] },
  addingCourse: { type: Boolean, default: false },
  loadingManageCourses: { type: Boolean, default: false },
  syncUploading: { type: Boolean, default: false },
  syncDownloading: { type: Boolean, default: false },
  customCourseImporting: { type: Boolean, default: false },
  customCourseExporting: { type: Boolean, default: false },
  syncUploadCooldownText: { type: String, default: '' },
  syncDownloadCooldownText: { type: String, default: '' },
  syncStatusText: { type: String, default: '' },
  customCourseExportLocation: { type: String, default: '' },
  exporting: { type: Boolean, default: false },
  exportingMode: { type: String, default: '' },
  exportUrl: { type: String, default: '' },
  exportError: { type: String, default: '' },
  exportCopied: { type: Boolean, default: false },
})
const emit = defineEmits([
  'close',
  'update:semesterDraft',
  'semester-change',
  'set-view-mode',
  'set-style',
  'set-conflict-display',
  'open-add-arrangement',
  'open-manage-courses',
  'open-ai-import',
  'sync-upload',
  'sync-download',
  'export-json',
  'import-json',
  'file-input',
  'import-file',
  'export-calendar',
  'copy-export-url',
])

const semesterDraftModel = computed({
  get: () => props.semesterDraft,
  set: (value) => emit('update:semesterDraft', value),
})

// #1116：切换器下方只展示当前选中项的说明，避免两段说明挤在按钮里
const activeConflictDesc = computed(() => {
  const options = Array.isArray(props.conflictDisplayOptions) ? props.conflictDisplayOptions : []
  return options.find((item) => item?.key === props.scheduleConflictDisplayMode)?.desc || ''
})

// 响应式 t：语言切换后抽屉文案即时生效
const { t } = useI18n()
const motion = useSheetMotion(() => document.querySelector('.schedule-topbar .menu-btn'))
const glass = computed(() => !!motion.value.onEnter)
useModalOverlay(computed(() => props.showMenu), () => emit('close'), '.schedule-tools-frame')

const choices = options => options.map(({ key, label }) => ({ value: key, label }))
const viewChoices = computed(() => choices(props.viewModeOptions))
const styleChoices = computed(() => choices(props.styleOptions))
const conflictChoices = computed(() => choices(props.conflictDisplayOptions))
const registerFileInput = input => emit('file-input', input)
</script>

<template>
  <Teleport to="body" :disabled="!glass">
    <Transition name="drawer-fade" v-bind="motion">
      <div v-if="showMenu" class="drawer-overlay" :data-sheet-entry="glass ? 'schedule-tools' : undefined"
           data-glass-skip @click.self="emit('close')">
        <div v-if="glass" class="glass-sheet-shade" aria-hidden="true"></div>
        <aside class="schedule-tools-frame" :class="{ 'drawer-panel': !glass, 'glass-rim-panel': glass }" role="dialog"
               aria-modal="true" :aria-label="t('schedule.drawer.title')" @click.stop>
          <GlassSheetFace v-if="glass" moving />
          <div class="drawer-title">
            <span class="material-symbols-outlined drawer-title-icon" aria-hidden="true">calendar_month</span>
            {{ t('schedule.drawer.title') }}
            <button v-if="glass" type="button" class="sheet-dismiss" :aria-label="t('common.close')" @click="emit('close')">
              <span class="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          </div>
          <div :class="glass ? 'drawer-panel' : 'drawer-contents'">
            <div class="drawer-section">
              <div class="drawer-subtitle" data-step="1">{{ t('schedule.drawer.section.semester') }}</div>
              <div class="drawer-semester-row" :class="{ 'drawer-select': glass }">
                <IOSSelect
                  glass
                  :title="t('schedule.drawer.section.semester')"
                  v-model="semesterDraftModel"
                  :disabled="semesterLoading || loading"
                  @change="emit('semester-change')"
                >
                  <option disabled value="">{{ t('schedule.drawer.semesterPlaceholder') }}</option>
                  <option v-for="sem in semesterOptions" :key="sem" :value="sem">{{ sem }}</option>
                </IOSSelect>
              </div>
              <div v-if="semesterError" class="drawer-error">{{ semesterError }}</div>
            </div>

            <div class="drawer-section">
              <div class="drawer-subtitle" data-step="2">{{ t('schedule.drawer.section.view') }}</div>
              <GlassChoices v-if="glass" class="drawer-control glass-segments" :choices="viewChoices" :label="t('schedule.viewMode.aria')"
                            :model-value="scheduleViewMode" @update:model-value="emit('set-view-mode', $event)" />
              <div v-else class="drawer-view-switch" role="tablist" :aria-label="t('schedule.viewMode.aria')">
                <button
                  v-for="item in viewModeOptions"
                  :key="item.key"
                  type="button"
                  class="drawer-view-chip"
                  :class="{ active: scheduleViewMode === item.key }"
                  role="tab"
                  :aria-pressed="scheduleViewMode === item.key"
                  :aria-selected="scheduleViewMode === item.key"
                  @click.stop="emit('set-view-mode', item.key)"
                >
                  <strong>{{ item.label }}</strong>
                </button>
              </div>
            </div>

            <div class="drawer-section">
              <div class="drawer-subtitle" data-step="3">{{ t('schedule.drawer.section.style') }}</div>
              <GlassChoices v-if="glass" class="drawer-control glass-segments" :choices="styleChoices" :label="t('schedule.drawer.styleSwitchAria')"
                            :model-value="scheduleCourseCardStyle" @update:model-value="emit('set-style', $event)" />
              <div v-else class="drawer-style-switch" role="tablist" :aria-label="t('schedule.drawer.styleSwitchAria')">
                <button
                  v-for="item in styleOptions"
                  :key="item.key"
                  type="button"
                  class="drawer-style-chip"
                  :class="{ active: scheduleCourseCardStyle === item.key }"
                  role="tab"
                  :aria-pressed="scheduleCourseCardStyle === item.key"
                  :aria-selected="scheduleCourseCardStyle === item.key"
                  @click.stop="emit('set-style', item.key)"
                >
                  <strong>{{ item.label }}</strong>
                </button>
              </div>
            </div>

            <!-- #1116：冲突显示方式是独立偏好，采用与「视图/样式」一致的左右分段切换 -->
            <div class="drawer-section">
              <div class="drawer-subtitle" data-step="4">{{ t('schedule.conflictDisplay.title') }}</div>
              <GlassChoices v-if="glass" class="drawer-control glass-segments" :choices="conflictChoices" :label="t('schedule.conflictDisplay.aria')"
                            :model-value="scheduleConflictDisplayMode" @update:model-value="emit('set-conflict-display', $event)" />
              <div v-else
                class="drawer-conflict-switch"
                role="group"
                :aria-label="t('schedule.conflictDisplay.aria')"
              >
                <button
                  v-for="item in conflictDisplayOptions"
                  :key="item.key"
                  type="button"
                  class="drawer-conflict-chip"
                  :class="{ active: scheduleConflictDisplayMode === item.key }"
                  :aria-pressed="scheduleConflictDisplayMode === item.key"
                  @click.stop="emit('set-conflict-display', item.key)"
                >
                  <strong>{{ item.label }}</strong>
                </button>
              </div>
              <p v-if="activeConflictDesc" class="drawer-conflict-hint">{{ activeConflictDesc }}</p>
            </div>

            <div class="drawer-actions">
              <div class="drawer-course-group">
                <div class="drawer-subtitle" data-step="5">{{ t('schedule.drawer.section.manage') }}</div>
                <div class="drawer-course-actions">
                  <button class="drawer-action add-course" :disabled="addingCourse" @click="emit('open-add-arrangement')">
                    <span class="material-symbols-outlined">add_circle</span>
                    {{ t('schedule.drawer.addArrangement') }}
                  </button>
                  <button class="drawer-action manage-course" :disabled="loadingManageCourses" @click="emit('open-manage-courses')">
                    <span class="material-symbols-outlined">folder_copy</span>
                    {{ loadingManageCourses ? t('schedule.topbar.loading') : t('schedule.drawer.manageCourses') }}
                  </button>
                  <button class="drawer-action ai-import-course" @click="emit('open-ai-import')">
                    <span class="material-symbols-outlined">auto_awesome</span>
                    {{ t('schedule.import.entry') }}
                  </button>
                </div>
              </div>
              <div class="drawer-sync-group">
                <div class="drawer-subtitle" data-step="6">{{ t('schedule.drawer.section.sync') }}</div>
                <div class="drawer-sync-actions">
                  <button
                    class="drawer-action sync-upload"
                    :disabled="syncUploading || syncDownloading || customCourseImporting || customCourseExporting"
                    @click="emit('sync-upload')"
                  >
                    <span class="material-symbols-outlined">cloud_upload</span>
                    {{ syncUploading ? t('schedule.drawer.syncUploading') : t('schedule.drawer.syncUpload') }}
                  </button>
                  <button
                    class="drawer-action sync-download"
                    :disabled="syncUploading || syncDownloading || customCourseImporting || customCourseExporting"
                    @click="emit('sync-download')"
                  >
                    <span class="material-symbols-outlined">cloud_download</span>
                    {{ syncDownloading ? t('schedule.drawer.syncDownloading') : t('schedule.drawer.syncDownload') }}
                  </button>
                </div>
                <div class="drawer-sync-actions drawer-sync-actions--json">
                  <button
                    class="drawer-action sync-json-export"
                    :disabled="syncUploading || syncDownloading || customCourseImporting || customCourseExporting"
                    @click="emit('export-json')"
                  >
                    <span class="material-symbols-outlined">data_object</span>
                    {{ customCourseExporting ? t('schedule.drawer.exporting') : t('schedule.drawer.exportJson') }}
                  </button>
                  <button
                    class="drawer-action sync-json-import"
                    :disabled="syncUploading || syncDownloading || customCourseImporting || customCourseExporting"
                    @click="emit('import-json')"
                  >
                    <span class="material-symbols-outlined">file_upload</span>
                    {{ customCourseImporting ? t('schedule.drawer.importing') : t('schedule.drawer.importJson') }}
                  </button>
                </div>
                <input
                  :ref="registerFileInput"
                  type="file"
                  accept=".json,application/json"
                  style="display: none"
                  @change="emit('import-file', $event)"
                >
                <div class="drawer-sync-status">
                  <span class="drawer-sync-cooldown">{{ t('schedule.drawer.uploadCooldown').replace('{t}', syncUploadCooldownText) }}</span>
                  <span class="drawer-sync-cooldown">{{ t('schedule.drawer.downloadCooldown').replace('{t}', syncDownloadCooldownText) }}</span>
                  <span v-if="syncStatusText" class="drawer-sync-running">{{ syncStatusText }}</span>
                  <span v-if="customCourseExportLocation" class="drawer-sync-export-path">{{ t('schedule.drawer.exportLocation').replace('{t}', customCourseExportLocation) }}</span>
                </div>
              </div>
              <div class="drawer-subtitle" data-step="7">{{ t('schedule.drawer.section.export') }}</div>
              <button
                class="drawer-action"
                :disabled="exporting"
                @click="emit('export-calendar', 'week')"
              >
                <span class="material-symbols-outlined">calendar_today</span>
                {{ exporting && exportingMode === 'week' ? t('schedule.drawer.generating') : t('schedule.drawer.exportWeek') }}
              </button>
              <button class="drawer-action ghost" :disabled="exporting" @click="emit('export-calendar', 'semester')">
                <span class="material-symbols-outlined">school</span>
                {{ exporting && exportingMode === 'semester' ? t('schedule.drawer.generating') : t('schedule.drawer.exportSemester') }}
              </button>
            </div>
            <div class="drawer-tip">{{ t('schedule.drawer.exportTip') }}</div>

            <div v-if="exportUrl" class="export-result">
              <div class="export-label">{{ t('schedule.drawer.exportResultLabel') }}</div>
              <div class="export-row">
                <input class="export-input" type="text" :value="exportUrl" readonly />
                <button class="export-copy" @click="emit('copy-export-url')">{{ t('schedule.drawer.copy') }}</button>
              </div>
              <div v-if="exportCopied" class="export-copied">{{ t('schedule.drawer.copied') }}</div>
            </div>

            <div v-if="exportError" class="export-error">{{ exportError }}</div>
          </div>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.drawer-overlay {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.35);
  backdrop-filter: blur(2px);
  z-index: 40;
}

.drawer-contents {
  display: contents;
}

.drawer-panel {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
  box-sizing: border-box;
}

.schedule-tools-frame.drawer-panel {
  position: fixed;
  top: calc(env(safe-area-inset-top, 0px) + 18px);
  left: 0;
  width: min(85vw, 360px);
  height: calc(100dvh - env(safe-area-inset-top, 0px) - 18px);
  background: #ffffff;
  border-right: none;
  border-top-right-radius: 24px;
  border-bottom-right-radius: 24px;
  padding: 24px 20px calc(28px + env(safe-area-inset-bottom, 0px));
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.12);
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 0;
}

.drawer-panel::-webkit-scrollbar {
  display: none;
}

/* 小屏：抽屉改为贴底布局，适配单手操作与底部安全区 */
@media (max-width: 768px) {
  .schedule-tools-frame.drawer-panel {
    top: calc(env(safe-area-inset-top, 0px) + 10px);
    bottom: 0;
    height: auto;
    max-height: none;
    padding-bottom: calc(100px + env(safe-area-inset-bottom, 0px) + 12px);
  }
}

.drawer-title {
  font-size: 20px;
  color: #1f2937;
  padding: 0 0 16px;
  margin-bottom: 20px;
  border-bottom: 1px solid #f0f0f0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.drawer-title-icon {
  font-size: 22px;
  color: var(--ui-primary, #2563eb);
  width: 40px;
  height: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--ui-primary, #2563eb) 8%, #ffffff 92%);
  border-radius: 12px;
}

.drawer-section {
  display: grid;
  gap: 12px;
  padding: 16px 0;
  border-bottom: 1px dashed #e5e7eb;
}

.drawer-section:last-child {
  border-bottom: none;
}

.drawer-subtitle {
  font-size: 15px;
  font-weight: 600;
  color: #1f2937;
  display: flex;
  align-items: center;
  gap: 8px;
}

.drawer-subtitle::before {
  content: attr(data-step);
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--ui-primary, #2563eb);
  color: #ffffff;
  font-size: 11px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.drawer-semester-row {
  display: grid;
  gap: 8px;
}

.drawer-error {
  font-size: 12px;
  color: #dc2626;
}

.drawer-view-switch,
.drawer-style-switch {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  width: 100%;
  gap: 0;
  padding: 4px;
  border-radius: 16px;
  border: 1px solid #f0f0f0;
  background: #f9fafb;
}

.drawer-view-chip,
.drawer-style-chip {
  border: none;
  background: transparent;
  color: #6b7280;
  border-radius: 12px;
  min-height: 36px;
  padding: 0 8px;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 500;
  transition: transform 0.18s ease, box-shadow 0.18s ease, background 0.18s ease, color 0.18s ease;
}

.drawer-view-chip strong,
.drawer-style-chip strong {
  font-size: 13px;
  font-weight: 600;
}

.drawer-view-chip.active,
.drawer-style-chip.active {
  color: #ffffff;
  background: var(--ui-primary, #2563eb);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--ui-primary, #2563eb) 30%, transparent 70%);
  font-weight: 600;
}

/* #1116：冲突显示方式采用与「视图/样式」一致的左右分段切换；
   选中态主色实底，说明改为切换器下方单行提示，避免两张高卡抢视觉重点。 */
.drawer-conflict-switch {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  width: 100%;
  gap: 0;
  padding: 4px;
  border-radius: 16px;
  border: 1px solid #f0f0f0;
  background: #f9fafb;
}

.drawer-conflict-chip {
  border: none;
  background: transparent;
  color: #6b7280;
  border-radius: 12px;
  min-height: 44px;
  padding: 6px 10px;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  white-space: normal;
  line-height: 1.25;
  font-size: 13px;
  font-weight: 500;
  transition: transform 0.18s ease, box-shadow 0.18s ease, background 0.18s ease, color 0.18s ease;
}

.drawer-conflict-chip strong {
  font-size: 13px;
  font-weight: 600;
}

.drawer-conflict-chip.active {
  color: #ffffff;
  background: var(--ui-primary, #2563eb);
  box-shadow: 0 4px 12px color-mix(in srgb, var(--ui-primary, #2563eb) 30%, transparent 70%);
  font-weight: 600;
}

.drawer-conflict-hint {
  margin: 8px 2px 0;
  font-size: 11px;
  line-height: 1.45;
  color: #64748b;
}

.drawer-action {
  padding: 14px 16px;
  border-radius: 14px;
  border: none;
  background: linear-gradient(135deg, #3b82f6, #06b6d4);
  color: white;
  font-weight: 600;
  font-size: 14px;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(59, 130, 246, 0.2);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: transform 0.15s ease;
}

.drawer-action:active {
  transform: scale(0.98);
}

.drawer-actions {
  display: grid;
  gap: 10px;
}

.drawer-course-group {
  display: grid;
  gap: 10px;
}

.drawer-course-actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

/* AI 课表导入：普通用户主入口，独占整行 */
.drawer-course-actions .ai-import-course {
  grid-column: 1 / -1;
}

.drawer-course-actions button,
.drawer-course-actions .drawer-action {
  padding: 20px 12px;
  border-radius: 16px;
  font-size: 14px;
  font-weight: 600;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.drawer-course-actions button:first-child,
.drawer-course-actions .drawer-action:first-child {
  background: linear-gradient(135deg, #f97316, #ec4899);
  box-shadow: 0 6px 16px rgba(249, 115, 22, 0.2);
}

.drawer-course-actions button:last-child,
.drawer-course-actions .drawer-action:last-child {
  background: linear-gradient(135deg, #6366f1, #3b82f6);
  box-shadow: 0 6px 16px rgba(99, 102, 241, 0.2);
}

.drawer-sync-group {
  display: grid;
  gap: 10px;
}

.drawer-sync-actions {
  display: grid;
  gap: 10px;
}

.drawer-sync-actions button,
.drawer-sync-actions .drawer-action {
  padding: 14px 16px;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  transition: transform 0.15s ease;
}

.drawer-sync-actions button:active,
.drawer-sync-actions .drawer-action:active {
  transform: scale(0.98);
}

.drawer-sync-actions--json {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.drawer-action.ghost {
  background: #111827;
  box-shadow: 0 8px 16px rgba(15, 23, 42, 0.2);
}

.drawer-action.add-course {
  background: linear-gradient(135deg, #f97316, #ec4899);
  box-shadow: 0 10px 18px rgba(236, 72, 153, 0.26);
}

.drawer-action.manage-course {
  background: linear-gradient(135deg, #8b5cf6, #2563eb);
  box-shadow: 0 10px 18px rgba(79, 70, 229, 0.22);
}

.drawer-action.sync-upload {
  background: linear-gradient(135deg, #0ea5e9, #2563eb);
  box-shadow: 0 10px 18px rgba(37, 99, 235, 0.24);
}

.drawer-action.sync-download {
  background: linear-gradient(135deg, #10b981, #0f766e);
  box-shadow: 0 10px 18px rgba(15, 118, 110, 0.24);
}

.drawer-action.sync-json-export {
  background: linear-gradient(135deg, #6366f1, #2563eb);
  box-shadow: 0 10px 18px rgba(79, 70, 229, 0.24);
}

.drawer-action.sync-json-import {
  background: linear-gradient(135deg, #f97316, #ea580c);
  box-shadow: 0 10px 18px rgba(234, 88, 12, 0.24);
}

.drawer-action:disabled {
  opacity: 0.7;
  cursor: not-allowed;
}

.drawer-sync-status {
  display: grid;
  gap: 4px;
}

.drawer-sync-cooldown,
.drawer-sync-running {
  font-size: 12px;
  color: #6b7280;
  line-height: 1.4;
}

.drawer-sync-running {
  color: #0f766e;
  font-weight: 600;
}

.drawer-sync-export-path {
  font-size: 12px;
  color: #2563eb;
  font-weight: 600;
  line-height: 1.4;
  word-break: break-all;
}

.drawer-tip {
  font-size: 12px;
  color: #6b7280;
  line-height: 1.5;
}

.export-result {
  padding: 10px;
  background: #f9fafb;
  border-radius: 12px;
  border: 1px solid #e5e7eb;
}

.export-label {
  font-size: 12px;
  color: #6b7280;
  margin-bottom: 6px;
}

.export-row {
  display: flex;
  gap: 8px;
}

.export-input {
  flex: 1;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #e5e7eb;
  font-size: 12px;
  color: #111827;
  background: white;
}

.export-copy {
  padding: 8px 10px;
  border-radius: 10px;
  border: none;
  background: #111827;
  color: white;
  font-size: 12px;
  cursor: pointer;
}

.export-copied {
  margin-top: 6px;
  font-size: 12px;
  color: #059669;
  font-weight: 600;
}

.export-error {
  font-size: 12px;
  color: #dc2626;
  background: #fff1f2;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid #fecdd3;
}

.drawer-fade-enter-active,
.drawer-fade-leave-active {
  transition: opacity 0.25s ease;
}

.drawer-fade-enter-from,
.drawer-fade-leave-to {
  opacity: 0;
}

.drawer-fade-enter-active .schedule-tools-frame,
.drawer-fade-leave-active .schedule-tools-frame {
  transition: transform 0.25s ease;
}

.drawer-fade-enter-from .schedule-tools-frame,
.drawer-fade-leave-to .schedule-tools-frame {
  transform: translateX(-100%);
}
</style>
<style src="../styles/schedule-tools-glass.css" scoped></style>
