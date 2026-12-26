<script setup lang="ts">
import { computed } from 'vue'
import { TModal } from '../../components/templates'
import { useI18n } from '../../utils/app_i18n'
import { copyTextWithFallback } from '../../utils/copy_text'
import { showToast } from '../../utils/toast'
import TeacherTodayCard from '../teacher/components/TeacherTodayCard.vue'
import { courseBuildingId } from '../campus-map/data/courseBuilding'
import type { AgendaItem } from './agenda'

const props = defineProps<{ item: AgendaItem; date: string; teacher: boolean; campusMap: boolean }>()
const emit = defineEmits<{ close: []; schedule: []; building: [id: string] }>()
const building = computed(() => props.campusMap && props.item.kind === 'course' ? courseBuildingId(props.item.room) : null)
const { t } = useI18n()
async function copyRoom() {
  const copied = await copyTextWithFallback(props.item.room)
  showToast(t(copied ? 'home.agenda.copied' : 'official.toast.copyFailed'))
}
</script>

<template>
  <TModal visible :title="date + ' · ' + (item.start || t('schedule.exam.timeTbd')) + (item.end ? '\u2060–\u2060' + item.end : '')" @close="emit('close')">
    <div class="agenda-detail">
      <h3>{{ item.kind === 'exam' ? t('schedule.exam.badge') + ' · ' : '' }}{{ item.name }}</h3>
      <TeacherTodayCard v-if="teacher && item.kind === 'course'" :course="item" variant="muted" />
      <template v-else>
        <p v-if="item.room && item.room !== '-'">
          <i class="fas fa-map-marker-alt" aria-hidden="true"></i> {{ item.room }}
        </p>
        <p v-if="item.teacher && item.teacher !== '-'">
          <i class="fas fa-user" aria-hidden="true"></i> {{ item.teacher }}
        </p>
      </template>
      <button v-if="building" type="button" class="building-link" @click="emit('building', building)">
        {{ t('map.detail.building') }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
      </button>
    </div>
    <template #footer>
      <div class="agenda-actions">
        <button v-if="item.room && item.room !== '-'" type="button" class="copy-room" data-lg-touch @click="copyRoom">
          {{ t('home.agenda.copyRoom') }}
        </button>
        <button type="button" class="btn-primary" data-lg-touch="segment" @click="emit('schedule')">
          {{ t('home.today.viewSchedule') }}
        </button>
      </div>
    </template>
  </TModal>
</template>

<style scoped>
.agenda-detail {
  overflow-wrap: anywhere;
  line-height: 1.6;
  color: var(--ui-text);
  user-select: text;
}
.agenda-detail h3 { margin-bottom: .5rem; font-size: 1.3rem; font-weight: 750; }
.agenda-detail p { color: var(--ui-text); margin-bottom: .25rem; }
.agenda-detail p i { width: 1.3rem; font-size: .85rem; color: var(--ui-muted); }
.building-link { color: var(--ui-muted); font-size: .875rem; min-height: 2.75rem; }
.building-link i { font-size: .625rem; margin-left: .25rem; }
.agenda-actions { display: flex; width: 100%; gap: .625rem; }
.agenda-actions button {
  flex: 1;
  min-width: 0;
  border-radius: 1.5rem;
  min-height: 44px;
  padding: .625rem .35rem;
  font-size: .9rem;
  line-height: 1.35;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.copy-room { color: var(--ui-text); background: var(--ui-primary-soft); }
.agenda-actions .btn-primary {
  --lg-control: #1554ca;
  color: white;
  background: var(--lg-control);
  box-shadow: inset 0 1px 2px #ffffff65, 0 3px 8px #1747c920;
}
</style>
