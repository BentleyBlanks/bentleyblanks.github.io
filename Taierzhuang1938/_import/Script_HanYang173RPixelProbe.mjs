// Readback-only browser QA. The mask borrows evaluated matrices, restores all
// materials and does not become a production render pass.
import * as THREE from 'three';
function ReadWoodPatch(mask,color,width,height,[u,v]){
 const anchorX=Math.floor((u+1)*width/2),anchorY=Math.floor((v+1)*height/2);
 let bestDistance=Infinity,nearest=null;
 // Pick by mask coverage alone. A fixed screen anchor can straddle the steel after an art revision.
 for(let y=Math.max(3,anchorY-12);y<=Math.min(height-4,anchorY+12);y++){
  for(let x=Math.max(3,anchorX-12);x<=Math.min(width-4,anchorX+12);x++){
   const distance=(x-anchorX)**2+(y-anchorY)**2;
   if(distance>=bestDistance||distance>12**2)continue;
   let wood=true;
   for(let dy=-3;dy<=3&&wood;dy++)for(let dx=-3;dx<=3;dx++){
    if(mask[((y+dy)*width+x+dx)*4+1]<250){wood=false;break;}
   }
   if(wood){nearest=[x,y];bestDistance=distance;}
  }
 }
 if(!nearest)return null;
 const [x,y]=nearest,rgb=[0,0,0];
 for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)for(let c=0;c<3;c++){
  rgb[c]+=color[((y+dy)*width+x+dx)*4+c]/25;
 }
 return {pixel:nearest,rgb};
}

export function MeasureHanYangPixels(game,woodProbeLocations=[]){
 const renderer=game.renderer,ldr=game.post.targets.ldr;
 // Read synchronously after StepFrames, before drawing the temporary mask.
 const w=ldr.width,h=ldr.height;
 const color=new Uint8Array(w*h*4);
 renderer.readRenderTargetPixels(ldr,0,0,w,h,color);
 const red=new THREE.MeshBasicMaterial({color:0xff0000,toneMapped:false}),green=new THREE.MeshBasicMaterial({color:0x00ff00,toneMapped:false}),black=new THREE.MeshBasicMaterial({color:0,toneMapped:false});
 const scene=new THREE.Scene();scene.matrixWorldAutoUpdate=false;scene.children.push(game.viewmodel.root);
 const target=new THREE.WebGLRenderTarget(w,h,{type:THREE.UnsignedByteType,minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});
 const previousTarget=renderer.getRenderTarget(),previousColor=renderer.getClearColor(new THREE.Color()),previousAlpha=renderer.getClearAlpha(),saved=[];
 const mask=new Uint8Array(w*h*4);
 try{
  game.viewmodel.root.traverse(o=>{if(!o.isMesh)return;saved.push([o,o.material]);o.material=o.userData.hanYang173RPart?(o.userData.weaponSurface==='wood'?green:red):black;});
  renderer.setRenderTarget(target);renderer.setClearColor(0,1);renderer.clear();renderer.render(scene,game.camera);renderer.readRenderTargetPixels(target,0,0,w,h,mask);
 }finally{
  for(const [o,m]of saved)o.material=m;renderer.setRenderTarget(previousTarget);renderer.setClearColor(previousColor,previousAlpha);
  target.dispose();red.dispose();green.dispose();black.dispose();scene.children.length=0;
 }
 const result={};
 for(const [name,c]of [['metal',0],['wood',1]]){
  const values=[];for(let y=2;y<h-2;y++)for(let x=2;x<w-2;x++){
   if([[0,0],[-2,0],[2,0],[0,-2],[0,2]].some(([dx,dy])=>mask[((y+dy)*w+x+dx)*4+c]<250))continue;
   const p=(y*w+x)*4;values.push(.2126*color[p]+.7152*color[p+1]+.0722*color[p+2]);
  }
  values.sort((a,b)=>a-b);result[name]={pixels:values.length,p10:values[Math.floor(values.length*.1)],p50:values[Math.floor(values.length*.5)],p90:values[Math.floor(values.length*.9)],p95:values[Math.floor(values.length*.95)],blackFraction:values.filter(v=>v<8).length/values.length};
 }
 if(woodProbeLocations.length){
  result.wood.samples=woodProbeLocations.map(point=>ReadWoodPatch(mask,color,w,h,point)).filter(Boolean);
 }
 return result;
}
