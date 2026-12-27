import type { FinishInput } from '../../../../_sdk/src/index.js'
export interface FlightResultState { score:number; moves:number; t:number; distance:number; rings:number; dashes:number }
export declare function resultOf(state:FlightResultState, previousBest?:number):FinishInput
export declare const W:360,H:430,PX:82,R:9
export declare const defaults:Readonly<Record<'gravity'|'lift'|'speed'|'gap'|'minGap'|'spacing'|'firstX'|'charge'|'cooldown'|'ringRadius'|'grace',number>>
export declare const limits:Partial<Record<keyof typeof defaults,[number,number]>>
export declare function dailySeed(ms?:number):number
export declare function makeFlight(seed:number,tuning?:typeof defaults,emit?:(type:string,detail:Record<string,unknown>)=>void):{state:FlightResultState & Record<string,unknown>; start():void;down():void;up():void;tick(seconds:number):void}
