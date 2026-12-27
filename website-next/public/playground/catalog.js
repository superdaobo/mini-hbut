export const sections=Object.freeze(['全部','敏捷挑战','益智茶歇','街机跑酷','好友对战'])
const rows=[
 ['hecheng_hugongda','合成湖工大','益智茶歇','把两枚校园记忆，合成一道新风景。','01','merge','茶园常青'],
 ['hbut_2048','湖工 2048','益智茶歇','留一个空格，给下一次翻倍。','02','grid','经典招牌'],
 ['jump_out_hbut','琉璃跳台','敏捷挑战','按住估量，松手越过下一座跳台。','03','jump','立体跳台'],
 ['hbut_campus_dash','湖工跑酷','街机跑酷','沿湖奔跑，在路障之间抢到茶点。','04','dash','全新游乐'],
 ['hbut_fox_trap','围住小狐','益智茶歇','一块一块封路，别让小狐溜到边缘。','05','fox','全新游乐'],
 ['hbut_stack','暮色叠塔','敏捷挑战','算准一瞬，搭出校园的天际线。','06','tower','节奏时刻'],
 ['clumsy_bird_hbut','校园纸飞机','敏捷挑战','抬起纸翼，穿过校园的风环。','07','bird','追风扇区'],
 ['hbut_match3','湖畔消消乐','益智茶歇','交换茶点，等一场连锁反应。','08','match','彩釉工坊'],
 ['hbut_miner','深潜寻宝','敏捷挑战','摆正钩爪，下潜打捞一舱宝物。','09','dive','茶晶调查所'],
 ['hbut_parking','湖工挪车','益智茶歇','松开校园车流，替小车找到出口。','10','parking','路线手帖'],
 ['hbut_memory_match','校园记忆牌','益智茶歇','掀起两张茶牌，找回上一眼的缘分。','11','cards','双生图志'],
 ['hbut_gomoku','暮色棋局','好友对战','三档本地棋力，或和朋友同屏执子。','12','gomoku','不计个人分']
]
export const games=Object.freeze(rows.map(([id,name,section,copy,serial,art,label])=>Object.freeze({id,name,section,copy,serial,art,label})))
export const byId=new Map(games.map(g=>[g.id,g]))
export const isNew=id=>id==='hbut_campus_dash'||id==='hbut_fox_trap'
export const apiBase='/api/game-platform/v1'
