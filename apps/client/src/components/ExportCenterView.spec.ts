import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { computed, reactive, ref, watch } from 'vue'
import { describe, expect, it, vi } from 'vitest'

const source = () => readFileSync(new URL('./ExportCenterView.vue', import.meta.url), 'utf8')

describe('ExportCenterView initialization contract (#863)', () => {
  it('脚本侧遍历 computed moduleGroups 时显式解包 value，避免进入页面即白屏', () => {
    const vue = source()

    expect(vue).toContain('const moduleGroups = computed(() => [')
    expect(vue).toContain('moduleGroups.value.forEach((group) => {')
    expect(vue).not.toContain('moduleGroups.forEach((group) => {')
  })

  it('moduleMap 仍由响应式 computed 提供给首屏派生状态', () => {
    const vue = source()

    expect(vue).toContain('const moduleMap = computed(() => {')
    expect(vue).toContain('moduleMap.value.get(id)?.semesterAware')
    expect(vue).toContain('.map((id) => moduleMap.value.get(id))')
  })
})

describe('导出内容遵循最新选择', () => {
  const setup = () => {
    const script = source().split('<script setup>')[1].split('</script>')[0]
      .replace(/^import\s+(?:(?!^import)[\s\S])*?\sfrom\s+['"][^'"]+['"][ \t]*\r?$/gm, '')
      .replace('import.meta.env.VITE_API_BASE', 'undefined')
    const props = reactive({ studentId: 'fixture' })
    const post = vi.fn().mockResolvedValue({ data: { success: true, data: [] } })
    const saved: { studentId: string; modules: Record<string, unknown> }[] = []
    const view = runInNewContext(script + `
      ;({ selectedModules, exportPayload, toggleModule, collectExportData, exportJson })`, {
      ref, computed, watch, defineProps: () => props, defineEmits: () => () => {}, onMounted: () => {},
      useI18n: () => ({ t: (key: string) => key }), normalizeSemesterList: (list: string[]) => list,
      isTauriRuntime: () => true, isCapacitorRuntime: () => false, axios: { post }, btoa, unescape,
      invoke: async (_name: string, { req }: { req: { contentBase64: string } }) => {
        saved.push(JSON.parse(Buffer.from(req.contentBase64, 'base64').toString('utf8')))
        return { path: 'fixture.json' }
      }
    })
    return { view, post, saved, props }
  }

  it('保存时不包含预览后取消的模块，取消最后一项也不恢复默认勾选', async () => {
    const { view, saved } = setup()
    view.selectedModules.value = ['grades', 'exams']
    await view.collectExportData()
    view.toggleModule('grades')
    await view.exportJson()
    expect(Object.keys(saved[0].modules)).toEqual(['exams'])

    view.toggleModule('exams')
    await view.exportJson()
    expect(view.selectedModules.value).toEqual([])
    expect(saved).toHaveLength(1)
  })

  it('取数期间切换账号会丢弃旧预览，即使选项后来恢复也不会保存旧结果', async () => {
    const { view, post, saved, props } = setup()
    view.selectedModules.value = ['exams']
    let complete!: (value: unknown) => void
    post.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    const operation = view.exportJson()
    props.studentId = 'other'
    props.studentId = 'fixture'
    complete({ data: { success: true, data: [] } })
    await operation
    expect(saved).toHaveLength(0)
    expect(view.exportPayload.value).toBeNull()
  })
})
