<script setup lang="ts">
import { TModal } from '../../components/templates'
import { useI18n } from '../../utils/app_i18n'
import { copyTextWithFallback } from '../../utils/copy_text'
import { showToast } from '../../utils/toast'
import TeacherTodayCard from '../teacher/components/TeacherTodayCard.vue'
import type { AgendaItem } from './agenda'

const props = defineProps<{ item: AgendaItem; date: string; teacher: boolean }>()
const emit = defineEmits<{ close: []; schedule: [] }>()
const { t } = useI18n()
async function copyRoom() {
  const copied = await copyTextWithFallback(props.item.room)
  showToast(t(copied ? 'home.agenda.copied' : 'official.toast.copyFailed'))
}
</script>

<template>
  <TModal visible :title="date + ' · ' + item.start + ' – ' + item.end" @close="emit('close')">
    <div class="agenda-detail">
      <h3>{{ item.name }}</h3>
      <TeacherTodayCard v-if="teacher && !item.isEvent" :course="item" variant="muted" />
      <template v-else>
        <p v-if="item.room && item.room !== '-'">{{ item.room }}</p>
        <p v-if="item.teacher && item.teacher !== '-'">{{ item.teacher }}</p>
      </template>
    </div>
    <template #footer>
      <button v-if="item.room && item.room !== '-'" type="button" class="copy-room" @click="copyRoom">
        {{ t('home.agenda.copyRoom') }}
      </button>
      <button type="button" class="btn-primary" @click="emit('schedule')">{{ t('home.today.viewSchedule') }}</button>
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
.agenda-detail p { color: var(--ui-text-muted); }
.copy-room { color: var(--ui-primary); padding: .625rem .75rem; min-height: 44px; font-weight: 600; }
</style>
