// 原始中文值与 Rust 天气协议、历史缓存和图标主题共用。只在展示时翻译。
const labels = new Map<string, string>([
  ['晴', 'home.weather.sky.clear'],
  ['多云', 'home.weather.sky.clouds'],
  ['阴', 'home.weather.sky.overcast'],
  ['雾', 'home.weather.sky.fog'],
  ['毛毛雨', 'home.weather.sky.drizzle'],
  ['冻雨', 'home.weather.sky.freezingRain'],
  ['小雨', 'home.weather.sky.lightRain'],
  ['中雨', 'home.weather.sky.rain'],
  ['大雨', 'home.weather.sky.heavyRain'],
  ['小雪', 'home.weather.sky.lightSnow'],
  ['中雪', 'home.weather.sky.snow'],
  ['大雪', 'home.weather.sky.heavySnow'],
  ['雪粒', 'home.weather.sky.grains'],
  ['小阵雨', 'home.weather.sky.lightShowers'],
  ['中阵雨', 'home.weather.sky.showers'],
  ['大阵雨', 'home.weather.sky.heavyShowers'],
  ['阵雪', 'home.weather.sky.flurries'],
  ['雷阵雨', 'home.weather.sky.thunder'],
  ['雷暴冰雹', 'home.weather.sky.hail'],
  ['未知', 'home.weather.sky.unknown'],
  ['今天', 'home.weather.today'],
  ['明天', 'home.weather.tomorrow'],
  ['后天', 'home.weather.inTwoDays'],
  ['北风', 'home.weather.wind.n'],
  ['东北风', 'home.weather.wind.ne'],
  ['东风', 'home.weather.wind.e'],
  ['东南风', 'home.weather.wind.se'],
  ['南风', 'home.weather.wind.s'],
  ['西南风', 'home.weather.wind.sw'],
  ['西风', 'home.weather.wind.w'],
  ['西北风', 'home.weather.wind.nw'],
  ['现在', 'home.weather.now']
])
for (const [index, day] of [...'一二三四五六日'].entries()) {
  labels.set('周' + day, 'schedule.weekday.' + (index + 1))
}

export function weatherLabel(value: string, t: (key: string) => string): string {
  const key = labels.get(value)
  if (key) return t(key)
  const wind = /^([东西南北]{1,2}风)\s*(\d{1,2})级$/.exec(value)
  if (!wind) return value
  const direction = labels.get(wind[1])
  if (!direction) return value
  return t(direction) + ' ' + t('home.weather.force').replace('{n}', wind[2])
}
