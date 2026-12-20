import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decideHomeNavigate, canOpenModule } from './moduleAccess'
import { readAppContractSources, readVueContractSource } from './contract_source_test'

/**
 * 入口接线 + 生产路径字符串门闩。
 * 失败条件：删除 decideHomeNavigate/canOpenModule 调用、旁路 emit、猜 cmd 名、去掉 setbindroom。
 * 策略行为见 moduleAccess.spec.ts；Rust 纯函数见 cargo tests。
 */
const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8')

describe('campus entry wiring uses decideHomeNavigate / canOpenModule', () => {
  it('Dashboard.navigateTo calls decideHomeNavigate before emit navigate', () => {
    // #1021：模块表/分类表已抽到 config/dashboard_modules.ts，首页契约随之覆盖该文件
    const dash =
      readVueContractSource('src/components/Dashboard.vue') + '\n' + read('src/config/dashboard_modules.ts')
    expect(dash).toContain("from '../utils/moduleAccess'")
    expect(dash).toContain('decideHomeNavigate')
    // Limit the assertion to this function so an unrelated emit later in the file cannot pass it.
    const nav = dash.match(/const navigateTo = \(moduleId\b[^)]*\) => \{([\s\S]*?)\r?\n\}/)?.[1] ?? ''
    const access = nav.indexOf('decideHomeNavigate(')
    const emit = nav.indexOf("emit('navigate'")
    expect(access).toBeGreaterThan(-1)
    expect(emit).toBeGreaterThan(access)
    expect(nav.slice(access, emit)).toMatch(/if \(!access\.ok\)[\s\S]*return/)
    expect(dash).toContain("navigateTo('ai', { studyPlan })")
    // sports_venue 数据行必须 available: false（与 gate 双保险）
    expect(dash).toMatch(/id:\s*'sports_venue'[\s\S]{0,200}available:\s*false/)
  })

  it('App.goToView calls canOpenModule before goToViewInternal', () => {
    const app = readAppContractSources()
    expect(app).toContain("from '../../utils/moduleAccess'")
    const go = app.indexOf('const goToView = (view')
    const access = app.indexOf('canOpenModule(', go)
    const internal = app.indexOf('goToViewInternal(normalized', go)
    expect(go).toBeGreaterThan(-1)
    expect(access).toBeGreaterThan(go)
    expect(internal).toBeGreaterThan(access)
  })

  it('runtime decideHomeNavigate blocks sports_venue (not only static available flag)', () => {
    // 即使 available:true 也硬拦 —— 证明不是「只改数据不拦 navigate」
    const r = decideHomeNavigate(
      'sports_venue',
      [{ id: 'sports_venue', available: true, requiresLogin: true }],
      { isLoggedIn: true }
    )
    expect(r.ok).toBe(false)
    const r2 = canOpenModule(
      { id: 'sports_venue', available: true, requiresLogin: true },
      { isLoggedIn: true }
    )
    expect(r2.ok).toBe(false)
  })
})

describe('SWAE setbindroom production path (not guessed multi-cmd)', () => {
  it('one_code bind helper only uses setbindroom + apply_room_selection on usage path', () => {
    const rs = read('src-tauri/crates/mini-hbut-core/src/modules/one_code/electricity.rs')
    // 写接口名唯一：setbindroom（fixture 已证明）
    expect(rs).toContain('let method = "setbindroom"')
    expect(rs).toContain('try_swae_bind_room_with_response')
    expect(rs).toContain('apply_room_selection')
    const bindFn = rs.indexOf('async fn try_swae_bind_room_with_response')
    const planCall = rs.indexOf('apply_room_selection(pref, label, &prior_bound')
    expect(bindFn).toBeGreaterThan(-1)
    expect(planCall).toBeGreaterThan(bindFn)
    expect(rs).toMatch(/if !query\.update_binding \|\| pref == prior_bound[\s\S]*?return Binding/)
    expect(rs).toMatch(/binding\(&gateway,\s*query\)\.await[\s\S]*read_room\(&gateway,\s*query/)
    expect(read('src-tauri/crates/mini-hbut-core/src/modules/one_code.rs')).toContain('update_binding.unwrap_or(false)')
    // 禁止已删除的多 cmd 猜测循环
    expect(rs).not.toMatch(/const METHODS:\s*&\[[^\]]*bindroom/)
    expect(rs).not.toContain('try_swae_bind_room(')
  })

  it('setbindroom ok fixture is committed and structurally success', () => {
    const raw = read('src-tauri/tests/fixtures/swae_setbindroom_ok.json')
    const fixture = JSON.parse(raw) as {
      ret?: number
      msg?: string
      body?: { roomverify?: string; ret?: number }
    }
    expect(fixture.ret === 0 || fixture.body?.ret === 0).toBe(true)
    expect(String(fixture.msg || '') + String((fixture as { body?: { msg?: string } }).body?.msg || '')).toMatch(
      /成功|绑定/
    )
    expect(fixture.body?.roomverify || '').toMatch(/\d/)
  })
})

describe('electricity room switch trend empty-state (#488)', () => {
  it('ElectricityView reloads usage on full path and clears on partial path', () => {
    const vue = read('src/components/ElectricityView.vue')
    const trends = read('src/features/electricity/useMeterTrends.ts')
    expect(vue).toContain('useMeterTrends(')
    expect(trends).toContain("invokeNative<Trend>('electricity_usage_stats'")
    expect(trends).toContain('roomVerify:')
    expect(vue).toContain('void loadUsageStats()')
    // 改选中间级时清空旧房曲线，避免误导
    expect(vue).toMatch(/path\.length === 4[\s\S]*loadUsageStats\(\{ updateBinding: true/)
    expect(trends).toContain('slots.light.value = empty()')
    expect(trends).toContain('slots.ac.value = empty()')
    // 空态区分：不得再写死「暂无用电数据，请先选择宿舍」
    expect(vue).not.toContain('暂无用电数据，请先选择宿舍')
    expect(vue).toContain('usageEmptyText')
    expect(vue).toContain('usageSnapshotOnly')
    expect(vue).toContain('resolveUsageEmptyText')
    expect(vue).toContain('isUsageSnapshotOnly')
  })

  it('usage empty helper rejects 请先选择宿舍 when room already selected', () => {
    const ui = read('src/utils/electricity_usage_ui.ts')
    expect(ui).toContain('请先选择宿舍查看用电趋势')
    expect(ui).toContain('该房间暂无分日/分月用电曲线')
    expect(ui).toContain('!/请先选择宿舍/')
  })
})
