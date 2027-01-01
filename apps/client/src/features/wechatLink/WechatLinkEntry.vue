<script setup lang="ts">
import { onDeactivated, ref } from 'vue'
import WechatLinkPanel from './WechatLinkPanel.vue'

defineProps<{ accountKey: string }>()
const opened = ref(false)
onDeactivated(() => { opened.value = false })
</script>

<template>
  <section class="wechat-entry">
    <button type="button" :aria-expanded="opened" @click="opened = !opened">
      <span>微信小程序</span>
      <span class="caption">{{ opened ? '收起' : '关联与只读权限' }}</span>
    </button>
    <WechatLinkPanel v-if="opened" :account-key="accountKey" />
  </section>
</template>

<style scoped>
.wechat-entry { margin-block: 1rem; color: inherit; }
.wechat-entry > button {
  width: 100%; min-height: 48px; display: flex; gap: .5rem; flex-wrap: wrap;
  align-items: center; justify-content: space-between; border: 0; padding: .9rem 1rem;
  border-radius: 1rem; background: color-mix(in srgb, currentColor 6%, transparent);
  text-align: start; color: inherit; font: inherit; font-weight: 600;
}
.caption { font-size: .9em; font-weight: 400; }
</style>
