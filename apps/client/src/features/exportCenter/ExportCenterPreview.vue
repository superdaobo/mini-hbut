<script setup lang="ts">
import { computed } from 'vue'
import { formatRelativeTime } from '../../utils/time.js'
import { useI18n, tf } from '../../utils/app_i18n'
import { personalEventTimeLabel } from '../schedule/utils/exportCenterSchedule'

interface ExportModuleMeta {
  id: string
  name: string
  icon: string
  semesterAware?: boolean
}

const props = defineProps<{
  studentId: string
  exportPayload: any
  prettySyncText: string
  topSummary: string
  selectedModuleMetas: ExportModuleMeta[]
}>()

const { t } = useI18n()

const periodTimeMap: Record<number, { start: string; end: string }> = {
  1: { start: '08:20', end: '09:05' },
  2: { start: '09:10', end: '09:55' },
  3: { start: '10:15', end: '11:00' },
  4: { start: '11:05', end: '11:50' },
  5: { start: '14:00', end: '14:45' },
  6: { start: '14:50', end: '15:35' },
  7: { start: '15:55', end: '16:40' },
  8: { start: '16:45', end: '17:30' },
  9: { start: '18:30', end: '19:15' },
  10: { start: '19:20', end: '20:05' },
  11: { start: '20:10', end: '20:55' }
}

const weekdayText = computed(() => [
  t('common.week.mon'),
  t('common.week.tue'),
  t('common.week.wed'),
  t('common.week.thu'),
  t('common.week.fri'),
  t('common.week.sat'),
  t('common.week.sun')
])

const studentInfoFieldMap = computed<Record<string, string>>(() => ({
  name: t('export.field.name'),
  student_id: t('export.field.studentId'),
  class_name: t('export.field.className'),
  college: t('export.field.college'),
  major: t('export.field.major'),
  grade: t('export.field.grade'),
  gender: t('export.field.gender'),
  ethnicity: t('export.field.ethnicity'),
  id_card: t('export.field.idCard'),
  id_number: t('export.field.idCard')
}))

const studentInfoFieldOrder = [
  'name',
  'student_id',
  'class_name',
  'college',
  'major',
  'grade',
  'gender',
  'ethnicity',
  'id_card',
  'id_number'
]

const getModuleResult = (id: string) => props.exportPayload?.modules?.[id] || null

const safeText = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
}

const formatScore = (value: unknown) => {
  if (value === null || value === undefined || value === '') return '-'
  return String(value)
}

const formatPeriod = (course: any) => {
  const start = Number(course.period || 0)
  if (!Number.isFinite(start) || start <= 0) return '-'
  const len = Number(course.duration || 1)
  const end = start + Math.max(1, len) - 1
  const startText = periodTimeMap[start]?.start || ''
  const endText = periodTimeMap[end]?.end || ''
  return `${start}-${end}${startText && endText ? ` (${startText}-${endText})` : ''}`
}

const formatWeekday = (weekday: unknown) => {
  const idx = Number(weekday || 0) - 1
  if (idx < 0 || idx >= weekdayText.value.length) return '-'
  return weekdayText.value[idx]
}

const formatTimestampText = (timestamp: unknown) => {
  if (!timestamp) return '-'
  return formatRelativeTime(new Date(timestamp as string | number).toISOString())
}

const normalizeStudentInfoEntries = (raw: any) => {
  const data = raw && typeof raw === 'object' ? raw : {}
  const entries: Array<{ label: string; value: string }> = []
  const used = new Set<string>()
  const idCardLabel = t('export.field.idCard')

  studentInfoFieldOrder.forEach((key) => {
    if (!(key in data)) return
    const label = studentInfoFieldMap.value[key] || key
    if (label === idCardLabel && used.has(idCardLabel)) return
    if (label === idCardLabel) used.add(idCardLabel)
    entries.push({ label, value: safeText(data[key]) })
  })

  Object.keys(data).forEach((key) => {
    if (studentInfoFieldOrder.includes(key)) return
    entries.push({ label: key, value: safeText(data[key]) })
  })

  return entries
}

const currentDormitoryLabel = () => {
  try {
    const raw = localStorage.getItem('last_dorm_selection')
    if (!raw) return '-'
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || !parsed.length) return '-'
    return (
      parsed
        .map((item) => {
          if (!item) return ''
          if (typeof item === 'string') return item
          return String(item.name || item.label || item.value || '').trim()
        })
        .filter(Boolean)
        .join(' / ') || '-'
    )
  } catch {
    return '-'
  }
}

const normalizeClassroomRows = (cachePayload: any) => {
  const inner = cachePayload?.data
  const list = Array.isArray(inner?.data) ? inner.data : Array.isArray(inner) ? inner : []
  return list.map((item: any, index: number) => ({
    id: item.id || `${item.building || ''}-${item.name || ''}-${index}`,
    name: safeText(item.name),
    building: safeText(item.building),
    campus: safeText(item.campus),
    floor: safeText(item.floor),
    seats: safeText(item.seats),
    status: safeText(item.status),
    roomType: safeText(item.type)
  }))
}

const normalizeElectricityInfo = (cachePayload: any) => {
  const inner = cachePayload?.data && typeof cachePayload.data === 'object' ? cachePayload.data : {}
  return {
    dormitory: currentDormitoryLabel(),
    quantity: safeText(inner.quantity ?? inner.power),
    balance: safeText(inner.balance),
    status: safeText(inner.status),
    syncTime: safeText(inner.sync_time)
  }
}

const normalizeCampusMaps = (cachePayload: any) => {
  const inner = cachePayload?.data
  if (Array.isArray(inner)) return inner
  if (Array.isArray(inner?.maps)) return inner.maps
  if (Array.isArray(inner?.list)) return inner.list
  return []
}
</script>

<template>
  <div class="export-preview-inner">
    <div class="preview-header">
      <div>
        <h2>{{ t('export.preview.title') }}</h2>
        <p>{{ t('export.preview.studentId') }}：{{ studentId || t('export.preview.notLoggedIn') }}</p>
        <p>{{ t('export.preview.exportedAt') }}：{{ exportPayload.generatedAt }}</p>
        <p v-if="prettySyncText">{{ t('export.preview.lastSync') }}：{{ prettySyncText }}</p>
      </div>
      <div class="preview-summary">{{ topSummary }}</div>
    </div>

    <article v-for="meta in selectedModuleMetas" :key="meta.id" class="preview-module">
      <header class="preview-module-header">
        <h3>{{ meta.icon }} {{ meta.name }}</h3>
      </header>

      <div v-if="!getModuleResult(meta.id)" class="module-empty">{{ t('export.preview.moduleEmpty') }}</div>
      <div v-else-if="!getModuleResult(meta.id).success" class="module-empty error">
        {{ getModuleResult(meta.id).error }}
      </div>

      <template v-else>
        <div v-if="meta.id === 'grades'" class="module-block">
          <div class="module-kv">
            <span>{{ t('export.preview.totalCourses') }}</span>
            <strong>{{ getModuleResult(meta.id).data.total }}</strong>
          </div>
          <div
            v-for="term in getModuleResult(meta.id).data.grouped"
            :key="`grade-${term.semester}`"
            class="term-block"
          >
            <h4>{{ term.semester }}（{{ term.list.length }} {{ t('export.preview.courseCountUnit') }}）</h4>
            <table class="detail-table">
              <thead>
                <tr>
                  <th>{{ t('export.preview.table.course') }}</th>
                  <th>{{ t('export.preview.table.score') }}</th>
                  <th>{{ t('export.preview.table.credit') }}</th>
                  <th>{{ t('export.preview.table.nature') }}</th>
                  <th>{{ t('export.preview.table.teacher') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in term.list" :key="`${term.semester}-${item.course_name}-${item.teacher}`">
                  <td>{{ item.course_name }}</td>
                  <td>{{ formatScore(item.final_score) }}</td>
                  <td>{{ item.course_credit || '-' }}</td>
                  <td>{{ item.course_nature || '-' }}</td>
                  <td>{{ item.teacher || '-' }}</td>
                </tr>
                <tr v-if="term.list.length === 0">
                  <td colspan="5">{{ t('export.preview.noTermData') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="meta.id === 'ranking'" class="module-block">
          <div v-for="row in getModuleResult(meta.id).data" :key="`ranking-${row.semester}`" class="term-block">
            <h4>{{ row.semester }}</h4>
            <p v-if="row.error" class="warn-text">{{ row.error }}</p>
            <template v-else>
              <div class="module-kv-grid">
                <div class="module-kv"><span>{{ t('export.preview.gpa') }}</span><strong>{{ row.data?.gpa || '-' }}</strong></div>
                <div class="module-kv"><span>{{ t('export.preview.avgScore') }}</span><strong>{{ row.data?.avg_score || '-' }}</strong></div>
                <div class="module-kv"><span>{{ t('export.preview.majorGpaRank') }}</span><strong>{{ row.data?.gpa_major_rank || '-' }}/{{ row.data?.gpa_major_total || '-' }}</strong></div>
                <div class="module-kv"><span>{{ t('export.preview.classGpaRank') }}</span><strong>{{ row.data?.gpa_class_rank || '-' }}/{{ row.data?.gpa_class_total || '-' }}</strong></div>
              </div>
            </template>
          </div>
        </div>

        <div v-else-if="meta.id === 'schedule'" class="module-block">
          <div
            v-for="term in getModuleResult(meta.id).data.grouped"
            :key="`schedule-${term.semester}`"
            class="term-block"
          >
            <h4>{{ term.semester }}（{{ term.list.length }} {{ t('export.preview.itemCountUnit') }}）</h4>
            <table class="detail-table">
              <thead>
                <tr>
                  <th>{{ t('export.preview.table.weekday') }}</th>
                  <th>{{ t('export.preview.table.period') }}</th>
                  <th>{{ t('export.preview.table.course') }}</th>
                  <th>{{ t('export.preview.table.location') }}</th>
                  <th>{{ t('export.preview.table.teacher') }}</th>
                  <th>{{ t('export.preview.table.weeks') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in term.list" :key="`${term.semester}-${item.course_name}-${item.weekday}-${item.period}-${item.room}`">
                  <td>{{ formatWeekday(item.weekday) }}</td>
                  <td>{{ formatPeriod(item) }}</td>
                  <td>{{ item.course_name || '-' }}</td>
                  <td>{{ item.room || '-' }}</td>
                  <td>{{ item.teacher || '-' }}</td>
                  <td>{{ item.weeks || '-' }}</td>
                </tr>
                <tr v-if="term.list.length === 0">
                  <td colspan="6">{{ t('export.preview.noScheduleData') }}</td>
                </tr>
              </tbody>
            </table>
            <div v-if="term.events?.length" class="schedule-event-export-block">
              <h5>{{ t('export.preview.personalEvents') }}（{{ term.events.length }} {{ t('export.preview.itemCountUnit') }}）</h5>
              <table class="detail-table">
                <thead>
                  <tr>
                    <th>{{ t('export.preview.table.date') }}</th>
                    <th>{{ t('export.preview.table.time') }}</th>
                    <th>{{ t('export.preview.table.title') }}</th>
                    <th>{{ t('export.preview.table.location') }}</th>
                    <th>{{ t('export.preview.table.note') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="event in term.events" :key="`schedule-event-${term.semester}-${event.id}`">
                    <td>{{ event.date }}</td>
                    <td>{{ personalEventTimeLabel(event) }}</td>
                    <td>{{ event.title }}</td>
                    <td>{{ event.location || '-' }}</td>
                    <td>{{ event.note || '-' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div v-else-if="meta.id === 'exams'" class="module-block">
          <div v-for="term in getModuleResult(meta.id).data" :key="`exam-${term.semester}`" class="term-block">
            <h4>{{ term.semester }}（{{ term.list.length }} {{ t('export.preview.examCountUnit') }}）</h4>
            <p v-if="term.error" class="warn-text">{{ term.error }}</p>
            <table v-else class="detail-table">
              <thead>
                <tr>
                  <th>{{ t('export.preview.table.course') }}</th>
                  <th>{{ t('export.preview.table.examDate') }}</th>
                  <th>{{ t('export.preview.table.examTime') }}</th>
                  <th>{{ t('export.preview.table.location') }}</th>
                  <th>{{ t('export.preview.table.seat') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in term.list" :key="`${term.semester}-${item.course_name}-${item.exam_date}-${item.exam_time}`">
                  <td>{{ item.course_name || item.name || '-' }}</td>
                  <td>{{ item.exam_date || '-' }}</td>
                  <td>{{ item.exam_time || '-' }}</td>
                  <td>{{ item.exam_room || item.room || '-' }}</td>
                  <td>{{ item.seat_no || '-' }}</td>
                </tr>
                <tr v-if="term.list.length === 0">
                  <td colspan="5">{{ t('export.preview.noExamData') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="meta.id === 'calendar'" class="module-block">
          <div v-for="term in getModuleResult(meta.id).data" :key="`cal-${term.semester}`" class="term-block">
            <h4>{{ term.semester }}（{{ term.list.length }} {{ t('export.preview.weekCountUnit') }}）</h4>
            <p v-if="term.error" class="warn-text">{{ term.error }}</p>
            <table v-else class="detail-table">
              <thead>
                <tr>
                  <th>{{ t('export.preview.table.month') }}</th>
                  <th>{{ t('export.preview.table.weeks') }}</th>
                  <th>{{ t('common.week.mon') }}</th>
                  <th>{{ t('common.week.tue') }}</th>
                  <th>{{ t('common.week.wed') }}</th>
                  <th>{{ t('common.week.thu') }}</th>
                  <th>{{ t('common.week.fri') }}</th>
                  <th>{{ t('common.week.sat') }}</th>
                  <th>{{ t('common.week.sun') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in term.list" :key="`${term.semester}-${item.ny}-${item.zc}`">
                  <td>{{ item.ny || '-' }}</td>
                  <td>{{ item.zc || '-' }}</td>
                  <td>{{ item.monday || '-' }}</td>
                  <td>{{ item.tuesday || '-' }}</td>
                  <td>{{ item.wednesday || '-' }}</td>
                  <td>{{ item.thursday || '-' }}</td>
                  <td>{{ item.friday || '-' }}</td>
                  <td>{{ item.saturday || '-' }}</td>
                  <td>{{ item.sunday || '-' }}</td>
                </tr>
                <tr v-if="term.list.length === 0">
                  <td colspan="9">{{ t('export.preview.noCalendarData') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="meta.id === 'student_info'" class="module-block module-kv-grid">
          <div
            v-for="item in normalizeStudentInfoEntries(getModuleResult(meta.id).data.data)"
            :key="`stu-${item.label}`"
            class="module-kv"
          >
            <span>{{ item.label }}</span>
            <strong>{{ item.value }}</strong>
          </div>
        </div>

        <div v-else-if="meta.id === 'academic_progress'" class="module-block">
          <div class="module-kv-grid">
            <div v-for="(value, key) in getModuleResult(meta.id).data.data.summary || {}" :key="`prog-${key}`" class="module-kv">
              <span>{{ key }}</span>
              <strong>{{ value || '-' }}</strong>
            </div>
          </div>
          <p class="hint-line">{{ t('export.preview.treeNodes') }}：{{ (getModuleResult(meta.id).data.data.tree || []).length }}</p>
        </div>

        <div v-else-if="meta.id === 'training_plan'" class="module-block">
          <div class="module-kv"><span>{{ t('export.preview.totalCoursesPlan') }}</span><strong>{{ getModuleResult(meta.id).data.total || getModuleResult(meta.id).data.list.length }}</strong></div>
          <table class="detail-table">
            <thead>
              <tr>
                <th>{{ t('export.preview.table.courseCode') }}</th>
                <th>{{ t('export.preview.table.courseName') }}</th>
                <th>{{ t('export.preview.table.credit') }}</th>
                <th>{{ t('export.preview.table.nature') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in getModuleResult(meta.id).data.list" :key="`${item.kcbh || item.course_code}-${item.kcmc || item.course_name}`">
                <td>{{ item.kcbh || item.course_code || '-' }}</td>
                <td>{{ item.kcmc || item.course_name || '-' }}</td>
                <td>{{ item.xf || item.course_credit || '-' }}</td>
                <td>{{ item.kcxzmc || item.course_nature || '-' }}</td>
              </tr>
              <tr v-if="(getModuleResult(meta.id).data.list || []).length === 0">
                <td colspan="4">{{ t('export.preview.noPlanData') }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-else-if="meta.id === 'transactions'" class="module-block">
          <div class="module-kv">
            <span>{{ t('export.preview.txTotal') }}</span>
            <strong>{{ safeText(getModuleResult(meta.id).data.total) }}</strong>
          </div>
          <div v-for="item in getModuleResult(meta.id).data.grouped" :key="`tx-${item.month}`" class="term-block">
            <h4>{{ item.label }}（{{ item.list.length }} {{ t('export.preview.recordCountUnit') }}）</h4>
            <p v-if="item.error" class="warn-text">{{ item.error }}</p>
            <table v-else class="detail-table">
              <thead>
                <tr>
                  <th>{{ t('export.preview.table.time') }}</th>
                  <th>{{ t('export.preview.table.merchant') }}</th>
                  <th>{{ t('export.preview.table.amount') }}</th>
                  <th>{{ t('export.preview.table.remark') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="(row, idx) in item.list"
                  :key="`tx-row-${item.month}-${idx}`"
                >
                  <td>{{ safeText(row.date || row.tradeTime || row.time) }}</td>
                  <td>{{ safeText(row.merchantName || row.summary || row.title) }}</td>
                  <td>{{ safeText(row.amt || row.amount || row.money) }}</td>
                  <td>{{ safeText(row.summary || row.remark) }}</td>
                </tr>
                <tr v-if="item.list.length === 0">
                  <td colspan="4">{{ t('export.preview.noTxData') }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div v-else-if="meta.id === 'electricity'" class="module-block">
          <p v-if="!getModuleResult(meta.id).data.found" class="warn-text">{{ getModuleResult(meta.id).data.message || t('export.cache.electricityEmpty') }}</p>
          <template v-else>
            <p class="hint-line">{{ t('export.cache.hitTime') }}：{{ formatTimestampText(getModuleResult(meta.id).data.timestamp) }}</p>
            <div class="module-kv-grid">
              <div class="module-kv">
                <span>{{ t('export.preview.dormitory') }}</span>
                <strong>{{ normalizeElectricityInfo(getModuleResult(meta.id).data).dormitory }}</strong>
              </div>
              <div class="module-kv">
                <span>{{ t('export.preview.remainQuantity') }}</span>
                <strong>{{ normalizeElectricityInfo(getModuleResult(meta.id).data).quantity }}</strong>
              </div>
              <div class="module-kv">
                <span>{{ t('export.preview.balance') }}</span>
                <strong>{{ normalizeElectricityInfo(getModuleResult(meta.id).data).balance }}</strong>
              </div>
              <div class="module-kv">
                <span>{{ t('export.preview.status') }}</span>
                <strong>{{ normalizeElectricityInfo(getModuleResult(meta.id).data).status }}</strong>
              </div>
            </div>
          </template>
        </div>

        <div v-else-if="meta.id === 'classroom'" class="module-block">
          <p v-if="!getModuleResult(meta.id).data.found" class="warn-text">{{ getModuleResult(meta.id).data.message || t('export.cache.classroomEmpty') }}</p>
          <template v-else>
            <p class="hint-line">{{ t('export.cache.hitTime') }}：{{ formatTimestampText(getModuleResult(meta.id).data.timestamp) }}</p>
            <div class="classroom-grid">
              <div
                v-for="room in normalizeClassroomRows(getModuleResult(meta.id).data).slice(0, 24)"
                :key="`cls-${room.id}`"
                class="classroom-card"
              >
                <h5>{{ room.name }}</h5>
                <p>{{ room.campus }} · {{ room.building }} · {{ tf('export.field.floorSuffix', { floor: room.floor }) }}</p>
                <p>{{ t('export.field.seatsLabel') }}：{{ room.seats }} · {{ t('export.field.statusLabel') }}：{{ room.status }}</p>
              </div>
            </div>
          </template>
        </div>

        <div v-else-if="meta.id === 'campus_map'" class="module-block">
          <p v-if="!getModuleResult(meta.id).data.found" class="warn-text">{{ getModuleResult(meta.id).data.message || t('export.cache.campusMapEmpty') }}</p>
          <template v-else>
            <p class="hint-line">{{ t('export.cache.hitTime') }}：{{ formatTimestampText(getModuleResult(meta.id).data.timestamp) }}</p>
            <div class="module-kv-grid">
              <div class="module-kv">
                <span>{{ t('export.preview.mapCount') }}</span>
                <strong>{{ normalizeCampusMaps(getModuleResult(meta.id).data).length }}</strong>
              </div>
            </div>
            <table class="detail-table">
              <thead>
                <tr>
                  <th>{{ t('export.preview.table.name') }}</th>
                  <th>{{ t('export.preview.table.description') }}</th>
                  <th>{{ t('export.preview.table.link') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, idx) in normalizeCampusMaps(getModuleResult(meta.id).data)" :key="`map-${idx}`">
                  <td>{{ safeText(item.name || item.title) }}</td>
                  <td>{{ safeText(item.desc || item.description) }}</td>
                  <td>{{ safeText(item.url || item.image) }}</td>
                </tr>
                <tr v-if="normalizeCampusMaps(getModuleResult(meta.id).data).length === 0">
                  <td colspan="3">{{ t('export.preview.noMapDetail') }}</td>
                </tr>
              </tbody>
            </table>
          </template>
        </div>

        <div v-else class="module-block">
          <pre class="cache-preview">{{ JSON.stringify(getModuleResult(meta.id).data || {}, null, 2) }}</pre>
        </div>
      </template>
    </article>
  </div>
</template>

<style scoped>
/* 导出预览纸张区域始终保持白底深字，防止在暗色模式下继承浅色前景色导致预览/截图发白 */
.export-preview-inner {
  color: #0f172a;
}

.hint-line {
  font-size: 13px;
  color: #64748b;
}

.warn-text {
  color: #b45309;
  font-weight: 600;
}

.preview-header {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  background: #fff;
  border-radius: 12px;
  border: 1px solid rgba(148, 163, 184, 0.25);
  padding: 10px 12px;
  margin-bottom: 12px;
}

.preview-header h2 {
  margin: 0 0 4px;
  font-size: 22px;
}

.preview-header p {
  margin: 2px 0;
  font-size: 13px;
  color: #475569;
}

.preview-summary {
  align-self: center;
  flex: 1 1 280px;
  min-width: 220px;
  max-width: none;
  font-size: 13px;
  color: #334155;
  line-height: 1.6;
  text-align: right;
  overflow-wrap: anywhere;
}

.preview-module {
  background: #fff;
  border-radius: 14px;
  border: 1px solid rgba(148, 163, 184, 0.3);
  margin-bottom: 12px;
}

.preview-module-header {
  padding: 10px 14px;
  border-bottom: 1px solid rgba(148, 163, 184, 0.25);
  background: linear-gradient(90deg, rgba(59, 130, 246, 0.12), rgba(14, 165, 233, 0.05));
  border-radius: 14px 14px 0 0;
}

.preview-module-header h3 {
  margin: 0;
  font-size: 18px;
  color: #0f172a;
}

.module-block {
  padding: 12px 14px;
}

.module-empty {
  padding: 12px 14px;
  color: #64748b;
}

.module-empty.error {
  color: #b91c1c;
}

.module-kv-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 8px;
}

.module-kv {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  align-items: center;
  border-radius: 10px;
  border: 1px solid rgba(148, 163, 184, 0.28);
  padding: 8px 10px;
  background: rgba(248, 250, 252, 0.75);
  font-size: 13px;
}

.module-kv span {
  color: #475569;
}

.module-kv strong {
  color: #0f172a;
}

.term-block {
  border: 1px solid rgba(148, 163, 184, 0.25);
  border-radius: 12px;
  padding: 10px;
  margin-bottom: 10px;
}

.term-block h4 {
  margin: 0 0 8px;
  font-size: 15px;
  color: #1e3a8a;
}

.detail-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  table-layout: fixed;
}

.detail-table th,
.detail-table td {
  border: 1px solid rgba(148, 163, 184, 0.28);
  padding: 6px 7px;
  text-align: left;
  vertical-align: top;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.detail-table th {
  background: rgba(241, 245, 249, 0.95);
  color: #334155;
  font-weight: 700;
}

.classroom-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
}

.classroom-card {
  border-radius: 12px;
  border: 1px solid rgba(148, 163, 184, 0.3);
  background: rgba(248, 250, 252, 0.85);
  padding: 10px;
}

.classroom-card h5 {
  margin: 0 0 6px;
  font-size: 14px;
  color: #1e3a8a;
}

.classroom-card p {
  margin: 4px 0;
  color: #475569;
  font-size: 14px;
}

.cache-preview {
  margin: 10px 0 0;
  max-height: 220px;
  overflow: auto;
  background: rgba(15, 23, 42, 0.94);
  color: #e2e8f0;
  border-radius: 10px;
  padding: 10px;
  font-size: 14px;
}

@media (max-width: 768px) {
  .preview-header {
    flex-direction: column;
  }

  .preview-summary {
    max-width: 100%;
    text-align: left;
    font-size: 13px;
    min-width: 0;
  }

  .preview-header h2 {
    font-size: 19px;
  }

  .preview-header p {
    font-size: 12px;
  }

  .preview-module-header h3 {
    font-size: 16px;
  }

  .module-kv,
  .detail-table {
    font-size: 12px;
  }
}
</style>
