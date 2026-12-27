// First batch: portrait, one-hand play. Values are simulation units, not DOM pixels.
export const TUNING = Object.freeze({initialWidth:162,baseSpeed:112,speedStep:4.2,speedCap:258,perfectMin:3,perfectRatio:.068,wind:18,lateBoost:3.2,repairWidth:50,slowMs:175,shotMs:5200})
export const LIMITS={initialWidth:[86,205],baseSpeed:[75,185],speedStep:[1,15],speedCap:[160,300],perfectMin:[1,12],perfectRatio:[.015,.12],wind:[0,22],lateBoost:[0,8],repairWidth:[12,70],slowMs:[75,390],shotMs:[3200,8500]}
export function tune(obj,key,value){if(!Object.hasOwn(LIMITS,key)||!Number.isFinite(value))throw RangeError('Unknown tuning');const [a,b]=LIMITS[key];if(value<a||value>b)throw RangeError('Out of range');obj[key]=value}
