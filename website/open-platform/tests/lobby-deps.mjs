// Optional for isolated worktrees: use dependencies already installed in the specified
// checkout. Normal npm ci + node --test needs no resolver.
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
if(process.env.FOX_LOBBY_DEPS){const parentURL=pathToFileURL(path.join(process.env.FOX_LOBBY_DEPS,'package.json')).href
 registerHooks({resolve(spec,ctx,next){try{return next(spec,ctx)}catch(e){if(e.code!=='ERR_MODULE_NOT_FOUND'||!['express','express-rate-limit','jose','openid-client','playwright-core'].includes(spec))throw e
 return next(spec,{...ctx,parentURL})}}})}
