import { computed, ref, type InjectionKey } from 'vue'
import { requireSuccess } from './accountApi'

export type Fields = { nickname: string | null, avatar_url: string | null, bio: string | null }
type Profile = Fields & { version: number }
const keys = ['nickname', 'avatar_url', 'bio'] as const
const empty = (): Fields => ({ nickname: null, avatar_url: null, bio: null })

// B02 仅提供本人的历史展示字段，未提供的字段保持不变。未接入时不读社区、不显示导入。
export const legacyPreviewKey: InjectionKey<() => Promise<Partial<Fields>>> = Symbol('legacyPreview')

function text(value: unknown, max: number): string | null {
  if (value === null || value === '') return null
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > max ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) throw new Error('invalid_text')
  return value.trim()
}

function normalize(input: Record<string, unknown>): Fields {
  const avatar = input.avatar_url
  if (avatar !== null && (typeof avatar !== 'string' || avatar.length > 43715 ||
      !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar) ||
      atob(avatar.split(',')[1]).length > 32768)) throw new Error('invalid_avatar')
  return { nickname: text(input.nickname, 32), bio: text(input.bio, 160), avatar_url: avatar }
}

function snapshot(result: Record<string, unknown>): Profile {
  const version = result.version
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0 ||
      keys.some(k => !(k in result))) throw new Error('bad_response')
  return { version, ...normalize(result) }
}

export async function compressAvatar(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('invalid_avatar')
  }
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx || !image.naturalWidth || !image.naturalHeight) throw new Error('invalid_avatar')
    for (const size of [512, 320, 192, 128]) {
      const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight))
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      const data = canvas.toDataURL('image/jpeg', 0.82)
      if (data.startsWith('data:image/jpeg;base64,') && atob(data.split(',')[1]).length <= 32768) return data
    }
    throw new Error('invalid_avatar')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function useProfile() {
  const saved = ref<Profile>()
  const draft = ref<Fields>(empty())
  const incoming = ref<Profile>()
  const legacy = ref<Fields>()
  const busy = ref(false)
  const notice = ref('')
  const needsRefresh = ref(false)
  const dirty = computed(() => keys.some(k => draft.value[k] !== saved.value?.[k]))
  const invalid = computed(() => {
    try { normalize(draft.value); return false } catch { return true }
  })

  function adopt(profile: Profile, keep = false) {
    const next = empty()
    for (const k of keys) {
      next[k] = keep && draft.value[k] !== saved.value?.[k] ? draft.value[k] : profile[k]
    }
    saved.value = profile
    draft.value = next
    incoming.value = legacy.value = undefined
    needsRefresh.value = false
    notice.value = ''
  }

  async function refresh() {
    if (busy.value) return
    busy.value = true
    notice.value = ''
    legacy.value = undefined
    try {
      const latest = snapshot(await requireSuccess('profile/get', {}))
      if (saved.value && dirty.value && latest.version !== saved.value.version) {
        incoming.value = latest
      } else if (!saved.value || !dirty.value) {
        adopt(latest)
      }
      needsRefresh.value = false
    } catch {
      notice.value = 'readError'
    } finally {
      busy.value = false
    }
  }

  async function save() {
    if (!saved.value || !dirty.value || busy.value || incoming.value || legacy.value ||
        needsRefresh.value || invalid.value) return
    busy.value = true
    notice.value = ''
    const version = saved.value.version
    try {
      const changes: Partial<Fields> = {}
      const values = normalize(draft.value)
      for (const k of keys) if (values[k] !== saved.value[k]) changes[k] = values[k]
      if (!Object.keys(changes).length) return adopt(saved.value)
      const response = await requireSuccess('profile/update', { version, ...changes })
      const updated = snapshot(response)
      if (updated.version !== version + 1) throw new Error('bad_response')
      adopt(updated)
      notice.value = 'saved'
    } catch (e) {
      needsRefresh.value = true
      notice.value = e instanceof Error && e.message === 'version_conflict' ? 'conflict' : 'saveError'
    } finally {
      busy.value = false
    }
  }

  async function preview(load: () => Promise<Partial<Fields>>) {
    if (busy.value) return
    busy.value = true
    notice.value = ''
    try {
      const source = await load()
      const next = { ...draft.value }
      if (!keys.some(k => source[k] != null)) throw new Error('empty')
      for (const k of keys) if (source[k] != null) next[k] = source[k]
      legacy.value = normalize(next)
    } catch {
      notice.value = 'legacyError'
    } finally {
      busy.value = false
    }
  }

  async function pick(event: Event) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file || busy.value) return
    busy.value = true
    notice.value = ''
    try { draft.value.avatar_url = await compressAvatar(file) }
    catch { notice.value = 'avatarError' }
    finally { busy.value = false }
  }

  return { saved, draft, incoming, legacy, busy, invalid, needsRefresh, dirty, notice, adopt, refresh, save, preview, pick }
}
