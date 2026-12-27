import {think} from './brain.js'
self.onmessage=({data:m})=>{try{const start=performance.now(),reply=think(m.board,m.p,m.options);self.postMessage({id:m.id,...reply,ms:performance.now()-start})}
catch{self.postMessage({id:m.id,error:true})}}
