// src/features/home/dashboardSearchHelpers.js
//
// 首页搜索条目图标与天气弹窗主题纯函数（#1407 从 Dashboard.vue 抽出，零行为变化）。

const WEATHER_MODAL_THEMES = Object.freeze({
  晴: {
    gradient: 'bg-gradient-to-br from-orange-50 to-amber-100',
    text: 'text-amber-900',
    glow: 'bg-amber-300/20',
    temp: 'text-amber-600',
    pillText: 'text-amber-800'
  },
  多云: {
    gradient: 'bg-gradient-to-br from-blue-50 to-indigo-50',
    text: 'text-indigo-900',
    glow: 'bg-blue-300/20',
    temp: 'text-indigo-600',
    pillText: 'text-indigo-800'
  },
  阴: {
    gradient: 'bg-gradient-to-br from-slate-100 to-slate-200',
    text: 'text-slate-800',
    glow: 'bg-slate-400/20',
    temp: 'text-slate-600',
    pillText: 'text-slate-700'
  },
  小雨: {
    gradient: 'bg-gradient-to-br from-cyan-50 to-blue-100',
    text: 'text-blue-900',
    glow: 'bg-blue-400/20',
    temp: 'text-blue-600',
    pillText: 'text-blue-800'
  },
  中雨: {
    gradient: 'bg-gradient-to-br from-cyan-50 to-blue-100',
    text: 'text-blue-900',
    glow: 'bg-blue-400/20',
    temp: 'text-blue-600',
    pillText: 'text-blue-800'
  },
  大雨: {
    gradient: 'bg-gradient-to-br from-gray-200 to-zinc-300',
    text: 'text-zinc-900',
    glow: 'bg-zinc-500/20',
    temp: 'text-zinc-700',
    pillText: 'text-zinc-800'
  },
  雷阵雨: {
    gradient: 'bg-gradient-to-br from-gray-200 to-zinc-300',
    text: 'text-zinc-900',
    glow: 'bg-zinc-500/20',
    temp: 'text-zinc-700',
    pillText: 'text-zinc-800'
  },
  雪: {
    gradient: 'bg-gradient-to-br from-sky-50 to-indigo-100',
    text: 'text-indigo-900',
    glow: 'bg-indigo-300/20',
    temp: 'text-indigo-600',
    pillText: 'text-indigo-800'
  },
  雾: {
    gradient: 'bg-gradient-to-br from-stone-100 to-stone-200',
    text: 'text-stone-800',
    glow: 'bg-stone-400/20',
    temp: 'text-stone-600',
    pillText: 'text-stone-700'
  }
})

const DEFAULT_WEATHER_MODAL_THEME = WEATHER_MODAL_THEMES.多云

export const resolveWeatherModalTheme = (condition) =>
  WEATHER_MODAL_THEMES[condition] || DEFAULT_WEATHER_MODAL_THEME

export const buildHourlyForecastEntries = (weather, nowLabel) => {
  if (Array.isArray(weather?.hourly) && weather.hourly.length > 0) {
    return weather.hourly
  }
  const now = new Date()
  const baseTemp = Number(weather?.temp) || 25
  const result = []
  for (let i = 0; i < 24; i += 1) {
    const h = new Date(now.getTime() + i * 3600000)
    const hour = h.getHours()
    const tempOffset = Math.round(Math.sin(((hour - 14) * Math.PI) / 12) * 5)
    result.push({
      time: i === 0 ? nowLabel : `${String(hour).padStart(2, '0')}:00`,
      temp: baseTemp + tempOffset,
      condition: weather?.condition,
      icon: weather?.icon
    })
  }
  return result
}

export const buildHomeSearchSuggestionItems = (quickEntryItems, t) =>
  (Array.isArray(quickEntryItems) ? quickEntryItems : []).map((item) => ({
    type: 'service',
    id: item.id,
    title: item.name,
    subtitle:
      item.id === 'schedule' ? t('home.search.subtitleSchedule') : t('home.search.subtitleService'),
    target: item.id,
    iconClass: item.icon,
    colorClass: item.color,
    iconColor: item.iconColor
  }))

export const resolveHomeSearchItemIcon = (item, featureIcons, quickEntryMeta) => {
  if (item?.type === 'course') return 'fa-calendar-day'
  if (item?.type === 'notice') return 'fa-bullhorn'
  if (item?.type === 'recommended_app') {
    return item?.isBuiltin ? 'fa-gamepad' : 'fa-th-large'
  }
  const id = item?.target || item?.id
  return item?.iconClass || featureIcons?.[id] || quickEntryMeta?.[id]?.icon || 'fa-cube'
}

export const resolveHomeSearchIconClass = (item, quickEntryMeta) => {
  if (item?.type === 'course') return 'bg-blue-50 text-blue-500'
  if (item?.type === 'notice') return 'bg-amber-50 text-amber-500'
  if (item?.type === 'recommended_app') {
    return item?.isBuiltin ? 'bg-violet-50 text-violet-500' : 'bg-indigo-50 text-indigo-500'
  }
  const id = item?.target || item?.id
  const meta = quickEntryMeta?.[id]
  return [
    item?.colorClass || meta?.color || 'bg-gray-50',
    item?.iconColor || meta?.iconColor || 'text-gray-500'
  ]
}
