<script setup lang="ts">
import { BookOpen, Code2, FileText, GraduationCap, Sparkles } from 'lucide-vue-next'

defineProps<{
  disabled?: boolean
  modelLabel: string
}>()

const emit = defineEmits<{
  pick: [prompt: string]
}>()

const prompts = [
  {
    icon: GraduationCap,
    title: '校园生活与教务',
    subtitle: '查询图书馆闭馆时间、选课或成绩规则',
    text: '湖北工业大学图书馆平时几点闭馆？自习预约有什么注意事项？'
  },
  {
    icon: Code2,
    title: '代码与算法解析',
    subtitle: '拆解数据结构、报错排查或写出清晰示例',
    text: '请用清晰对比表讲清楚红黑树、AVL 树和 B+ 树的区别，并给出适用场景。'
  },
  {
    icon: FileText,
    title: '长文档与笔记提炼',
    subtitle: '支持拖入 PDF、Word、Excel、PPT 或代码文件',
    text: '帮我梳理一份计算机专业期末复习的高效时间分配模板（按 7 天倒计时排布）。'
  },
  {
    icon: BookOpen,
    title: '论文润色与大纲',
    subtitle: '优化学术表达、精简段落或生成汇报框架',
    text: '帮我把一份课程设计答辩 PPT 拆成 8 页结构清晰的大纲，并给出每页核心要点。'
  }
]
</script>

<template>
  <section class="cdx-empty" aria-label="开始新对话">
    <div class="cdx-empty-hero">
      <div class="cdx-empty-mark" aria-hidden="true">
        <Sparkles :size="20" />
      </div>
      <h1 class="cdx-empty-title">湖工小实 · 校园工作台</h1>
      <p class="cdx-empty-sub">
        当前使用 <span>{{ modelLabel }}</span> · 支持多会话并行、代码与办公文档直读、实时朗读
      </p>
    </div>

    <div class="cdx-prompt-grid">
      <button
        v-for="item in prompts"
        :key="item.title"
        type="button"
        class="cdx-prompt-card"
        :disabled="disabled"
        @click="emit('pick', item.text)"
      >
        <div class="cdx-prompt-head">
          <component :is="item.icon" :size="15" class="cdx-prompt-icon" />
          <span class="cdx-prompt-title">{{ item.title }}</span>
        </div>
        <p class="cdx-prompt-desc">{{ item.subtitle }}</p>
      </button>
    </div>
  </section>
</template>

<style scoped>
.cdx-empty {
  width: 100%;
  max-width: 760px;
  margin: auto;
  padding: 28px 20px 18px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 28px;
  animation: cdxFadeUp 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

.cdx-empty-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
}

.cdx-empty-mark {
  width: 44px;
  height: 44px;
  border-radius: 14px;
  border: 1px solid var(--cdx-border);
  background: var(--cdx-surface);
  color: var(--cdx-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--cdx-shadow-xs);
}

.cdx-empty-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--cdx-text);
}

.cdx-empty-sub {
  margin: 0;
  font-size: 13px;
  color: var(--cdx-text-muted);
  line-height: 1.5;
}

.cdx-empty-sub span {
  color: var(--cdx-text-secondary);
  font-weight: 500;
}

.cdx-prompt-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.cdx-prompt-card {
  text-align: left;
  padding: 14px 16px;
  border-radius: 14px;
  border: 1px solid var(--cdx-border);
  background: var(--cdx-surface);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: border-color 180ms ease, background-color 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 180ms ease;
}

.cdx-prompt-card:hover:not(:disabled) {
  border-color: var(--cdx-border-strong);
  background: var(--cdx-surface-raised);
  transform: translateY(-2px);
  box-shadow: var(--cdx-shadow-sm);
}

.cdx-prompt-card:active:not(:disabled) {
  transform: translateY(0) scale(0.99);
}

.cdx-prompt-card:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.cdx-prompt-head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cdx-prompt-icon {
  color: var(--cdx-text-secondary);
  flex-shrink: 0;
}

.cdx-prompt-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--cdx-text);
}

.cdx-prompt-desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--cdx-text-muted);
}

@keyframes cdxFadeUp {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (max-width: 640px) {
  .cdx-empty {
    padding: 18px 14px 12px;
    gap: 20px;
  }

  .cdx-empty-title {
    font-size: 19px;
  }

  .cdx-prompt-grid {
    grid-template-columns: 1fr;
  }
}
</style>
