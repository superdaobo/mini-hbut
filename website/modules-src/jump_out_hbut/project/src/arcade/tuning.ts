/** One place for every player-facing time/window curve. Iteration evidence is kept outside git. */
export const defaults = Object.freeze({ chargeMs:960, window:.142, perfect:.045, noviceBonus:.100, gateMs:11000,
  airMs:310, springRate:1.08, glideTime:1.41, graceEdge:.105, springHeight:86, glideBonus:.15, runway:6, landingMs:165, maxHold:1.23 })
export const limits = {chargeMs:[500,1300],window:[.06,.3],perfect:[.02,.12],noviceBonus:[0,.16],gateMs:[6000,20000],
  airMs:[200,600],springRate:[1,1.25],glideTime:[1.05,1.65],graceEdge:[0,.16],springHeight:[50,106],glideBonus:[.05,.24],runway:[3,12],landingMs:[90,350],maxHold:[1.1,1.45]} as const
