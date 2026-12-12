// A saved palette can be dark even with the system switch set to light.
// Keep native night-mode preference independent. Extend only our global html.dark
// selectors at build time, with identical specificity and no runtime observers.
const rootDark = /^html\.dark(?=$|[\s.:[#>+~])/
const palette = "html[data-theme='graphite_night']"
const either = 'html:is(.dark,[data-theme=graphite_night])'

export default {
  postcssPlugin: 'hbut-dark-preset',
  Rule(rule) {
    if (!rule.selector?.includes('html.dark')) return
    const file = rule.source?.input.file?.replaceAll('\\', '/') ?? ''
    if (!file.includes('/src/styles/')) return

    const before = rule.selectors
    const explicit = new Set(before.map(selector => selector.replaceAll('"', "'")))
    let changed = false
    const after = before.map(selector => {
      if (!rootDark.test(selector) || explicit.has(selector.replace(rootDark, palette).replaceAll('"', "'"))) {
        return selector
      }
      changed = true
      return selector.replace(rootDark, either)
    })
    if (changed) rule.selectors = after
  }
}
