export const KINDS=['瓷杯','银杏','书本','月饼','咖啡','纸鸢']
export const CHAPTERS=['南湖初沏','图书馆茶叙','银杏市集','钟楼夜宴']
export const TITLES=['风来茶席','湖边早读','拾一叶金','借书小憩','松纹茶盘','白瓷回信','借阅时光','青釉杯盏','杏香月饼','走廊风声','一窗晚霞','留灯自习','市集开席','纸鸢远行','落叶沙沙','糖霜月色','返青手记','银杏落款','钟楼开灯','咖啡回甘','夜读札记','金桂席面','夜航灯会','南湖大宴']
export const SIZE=6
export const TUNING=Object.freeze({startMoves:17,firstQuota:9,waveMs:144,hintMs:2900,bonusEvery:3,comboBonus:15,craftBonus:36,swipePx:19})
export const RANGES={startMoves:[10,30],firstQuota:[6,24],waveMs:[55,350],hintMs:[1600,8000],bonusEvery:[2,7],comboBonus:[3,30],craftBonus:[0,90],swipePx:[11,35]}
export function tune(t,k,v){const r=RANGES[k];if(!r||!Number.isFinite(v)||v<r[0]||v>r[1])throw RangeError('调参越界');t[k]=Math.round(v)}
export function order(level,t=TUNING){level=Math.max(0,Math.min(23,level|0));const chapter=Math.floor(level/6),colors=level>=12?6:5
 const main=(level+chapter)%colors,side=(main+2+chapter%2)%colors,third=(main+1)%colors
 const targets={[main]:t.firstQuota+(level%6)};if(level>=2)targets[side]=5+chapter+level%3;if(level>=15)targets[third]=4+level%4
 return {level,chapter,colors,title:TITLES[level],moves:t.startMoves+Math.ceil(chapter*1.5)+Math.floor((level%6)/3),targets}
}
