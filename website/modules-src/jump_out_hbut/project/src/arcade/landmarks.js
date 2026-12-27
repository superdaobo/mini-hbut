import * as THREE from 'three'
import {create,getSize} from '../renderer/buildings/BuildingFactory.js'
/** Cache a real orthographic model render per landmark. Repeat/new sessions never allocate new geometry. */
export function createAtlas(light){
 const camera=new THREE.OrthographicCamera(-2.75,2.75,2.75,-2.75,.1,60),cache=new Map(),scene=new THREE.Scene()
 camera.position.set(4.6,4,6.4);camera.lookAt(0,.75,0);camera.updateProjectionMatrix();camera.updateMatrixWorld()
 scene.add(new THREE.HemisphereLight(light?0xffefd8:0xa7c4ff,light?0x9cac9b:0x39445e,light?2:1.55))
 const lamp=new THREE.DirectionalLight(0xffcb8e,2.15);lamp.position.set(-4,7,3);scene.add(lamp)
 const rim=new THREE.DirectionalLight(0x73b6ae,1.2);rim.position.set(3,2,-5);scene.add(rim)
 let gl
 try{const el=document.createElement('canvas'),context=el.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true})
  if(context){gl=new THREE.WebGLRenderer({canvas:el,context,alpha:true,antialias:true,preserveDrawingBuffer:true});gl.setSize(224,224,false);gl.setClearColor(0,0);gl.outputColorSpace=THREE.SRGBColorSpace;gl.toneMapping=THREE.ACESFilmicToneMapping;gl.toneMappingExposure=light?1.13:.99}
 }catch{gl=null}
 const xy=v=>{v.project(camera);return [(v.x+1)*112,(1-v.y)*112]}
 const mats=new Set(),geos=new Set()
 // Canvas fallback still projects the actual THREE meshes/instances (not an unrelated generic icon).
 function raster(g,ctx){const faces=[],instance=new THREE.Matrix4(),wm=new THREE.Matrix4(),lightDir=new THREE.Vector3(-.32,.78,.48).normalize()
   g.traverse(mesh=>{if(!mesh.isMesh)return
    const attr=mesh.geometry.getAttribute('position'),idx=mesh.geometry.index,mat=Array.isArray(mesh.material)?mesh.material[0]:mesh.material
    for(let n=0;n<(mesh.isInstancedMesh?mesh.count:1);n++){wm.copy(mesh.matrixWorld);if(mesh.isInstancedMesh){mesh.getMatrixAt(n,instance);wm.multiply(instance)}
      const count=idx?idx.count:attr.count
      for(let j=0;j<count;j+=3){const vs=[0,1,2].map(o=>new THREE.Vector3().fromBufferAttribute(attr,idx?idx.getX(j+o):j+o).applyMatrix4(wm))
       const normal=vs[1].clone().sub(vs[0]).cross(vs[2].clone().sub(vs[0])).normalize()
       if(normal.dot(camera.position.clone().sub(vs[0]))<=0)continue
       const shade=.56+.62*Math.max(0,normal.dot(lightDir)),col=mat.color.clone().lerp(new THREE.Color(light?0xffd7a2:0xe6ba8a),.12).multiplyScalar(shade)
       const z=vs.reduce((a,v)=>a+v.clone().applyMatrix4(camera.matrixWorldInverse).z,0)/3
       faces.push({z,c:'#'+col.getHexString(),ps:vs.map(xy)})}
    }})
   faces.sort((a,b)=>a.z-b.z);for(const f of faces){ctx.beginPath();ctx.moveTo(...f.ps[0]);ctx.lineTo(...f.ps[1]);ctx.lineTo(...f.ps[2]);ctx.closePath();ctx.fillStyle=f.c;ctx.fill()}
 }
 function get(type){
  if(cache.has(type))return cache.get(type)
  const g=create(type),size=getSize(type),c=document.createElement('canvas');c.width=c.height=224
  const ctx=c.getContext('2d');g.updateMatrixWorld(true)
  g.traverse(o=>{if(o.isMesh){geos.add(o.geometry);for(const m of (Array.isArray(o.material)?o.material:[o.material]))mats.add(m)}})
  if(gl){scene.add(g);try{gl.render(scene,camera);ctx.drawImage(gl.domElement,0,0)}catch{raster(g,ctx)}scene.remove(g)}else raster(g,ctx)
  const anchor=xy(new THREE.Vector3(0,size.height+.12,0)),out={image:c,anchor,label:g.userData.displayName};cache.set(type,out);return out
 }
 return {get,backend:()=>gl?'three-webgl-atlas':'three-projected-atlas',size:()=>cache.size,destroy(){for(const g of geos)g.dispose();for(const m of mats)m.dispose();cache.clear();gl?.dispose();gl?.forceContextLoss()}}
}
