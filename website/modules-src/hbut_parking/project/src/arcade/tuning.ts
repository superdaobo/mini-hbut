export const DEFAULTS=Object.freeze({ dragCells:.34, hintCooldownMs:3200, hintLimit:2, undoLimit:5, bounceMs:135, glowMs:270, hintVisibleMs:1900, hintPenalty:150, undoPenalty:60 })
export const LIMITS={dragCells:[.18,.8],hintCooldownMs:[1800,10000],hintLimit:[1,3],undoLimit:[1,12],bounceMs:[65,180],glowMs:[140,800],hintVisibleMs:[650,2300],hintPenalty:[50,300],undoPenalty:[10,100]} as const
