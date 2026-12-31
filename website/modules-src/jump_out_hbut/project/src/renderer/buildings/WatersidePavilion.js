import * as THREE from 'three'
// Original four-pillar tea pavilion; normalized with the same footprint as existing landmarks.
export function create(){
 const g=new THREE.Group(),mat=c=>new THREE.MeshLambertMaterial({color:c})
 const part=(geo,c,x,y,z)=>{const m=new THREE.Mesh(geo,mat(c));m.position.set(x,y,z);g.add(m);return m}
 part(new THREE.BoxGeometry(2.05,.14,1.6),0x798a84,0,.07,0)
 for(const x of [-.75,.75])for(const z of [-.53,.53])part(new THREE.CylinderGeometry(.075,.1,.79,8),0x884c36,x,.51,z)
 part(new THREE.BoxGeometry(2.1,.08,1.62),0xba8756,0,.93,0)
 const roof=part(new THREE.ConeGeometry(1.17,.6,4),0x4e7d78,0,1.25,0);roof.geometry.rotateY(Math.PI/4);roof.scale.z=.84
 part(new THREE.SphereGeometry(.09,8,5),0xf3bf7e,0,1.57,0)
 return g
}
