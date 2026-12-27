import type { FinishInput } from '../../../../_sdk/src/index.js'
export interface DiveResultState {score:number;level:number;t:number;moves:number;reason:string;levelName:string;target:number;bombsUsed:number}
export declare function resultOf(state:DiveResultState):FinishInput
export declare const W:360,H:440,AX:180,AY:50,PAD:22,HOME:22,LAST:24
export declare const defaults:Readonly<Record<'swing'|'extend'|'reel'|'aimHelp'|'firstQuota'|'seconds'|'comboBonus',number>>
export declare const limits:Record<keyof typeof defaults,[number,number]>
export declare function clamp(v:number,a:number,b:number):number
export declare function maxLength(angle:number):number
export declare function tip(angle:number,length:number):{x:number;y:number}
export declare function site(seed:number,level:number,tune?:typeof defaults):Record<string,unknown>
export declare function makeDive(seed:number,tune?:typeof defaults,emit?:(type:string,detail:Record<string,unknown>)=>void):{state:DiveResultState & Record<string,unknown>;start():void;drop():void;bomb():void;nudge(delta:number):void;tick(seconds:number):void}
