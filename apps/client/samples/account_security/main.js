import { createModuleClient } from './host.js'
import { parsePortalValue, portalRequests } from './parse.js'

const client = createModuleClient(window)
window.addEventListener('pagehide', (event) => {
  if (!event.persisted) client.dispose()
})

for (const section of document.querySelectorAll('[data-request]')) {
  const button = section.querySelector('button')
  const body = section.querySelector('output')
  const kind = section.dataset.request

  button.addEventListener('click', async () => {
    button.disabled = true
    body.textContent = '正在读取…'
    try {
      const { capability, query } = portalRequests(kind)
      const result = await client.request(capability, query)
      body.textContent = parsePortalValue(result, kind)
      button.textContent = '刷新'
    } catch (error) {
      body.textContent = error?.message || '暂时无法读取'
      button.textContent = '重试'
    } finally {
      button.disabled = false
    }
  })
}
