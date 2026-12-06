import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {HANYANG_173R as D} from './Data_HanYang173R.mjs';
import {MaterialLibrary} from './Script_Materials.mjs';
import {PatchesOf} from './Script_MaterialPatches.mjs';
import {ConfigureHanYang173R,HanYang173RBaseGain,InstantiateHanYang173R,RepairHanYangWinding} from './Script_HanYang173R.mjs';
import { MESHES } from './Data_Meshes.mjs';
import { AllMeshUrls } from './Script_Meshes.mjs';
import {DEFAULT_PLAYER_WEAPON,LOADOUTS} from './Data_Weapons.mjs';
import {StrictRule} from './Script_StrictTextureRules.mjs';
import sharp from 'sharp';
import * as THREE from 'three';
const dir=path.join(path.dirname(fileURLToPath(import.meta.url)),'Model/HanYang173R');
const report=JSON.parse(fs.readFileSync(path.join(dir,'Data_GameGeometry.json'),'utf8'));
assert(!fs.existsSync(path.join(dir,'../Model_HanYang.tzm.json'))&&!MESHES.HanYang,'retired HanYang TZM must not be shipped or registered');
assert(AllMeshUrls().every(url=>!url.includes('Model_HanYang.tzm.json')));
assert.equal(DEFAULT_PLAYER_WEAPON,'HanYang');
assert(Object.values(LOADOUTS).every(loadout=>loadout.primary===null||loadout.primary===DEFAULT_PLAYER_WEAPON),'all armed player defaults use HanYang');
assert.throws(()=>InstantiateHanYang173R(null),/173R/,'missing authored model must fail explicitly, never resurrect the old gun');
const bytes=fs.readFileSync(path.join(dir,'Model_HanYang173R.glb'));
assert.equal(createHash('sha256').update(bytes).digest('hex'),report.gameSha256);
assert.equal(report.sourceSha256,D.sourceSha256);
assert.equal(bytes.readUInt32LE(0),0x46546c67);assert.equal(bytes.readUInt32LE(8),bytes.length);
const length=bytes.readUInt32LE(12),doc=JSON.parse(bytes.subarray(20,20+length)),bin=bytes.subarray(28+length);
assert.equal(doc.meshes.length,44);
assert.equal(doc.asset.extras.hanYangBatching,1);
assert.equal(report.batching.originalMeshes,44);
assert.equal(report.batching.renderMeshes,13);
assert.equal(doc.materials.length,13);
assert.equal(doc.images.length,41);
assert.equal(doc.images.length,report.batching.images);
assert(!doc.skins?.length&&!doc.animations?.length);
assert(doc.buffers.every(b=>!b.uri)&&doc.images.every(i=>!i.uri));
const required=new Set([...D.wood,...D.bolt,...D.cocking,D.trigger,...D.frontSight,...D.rearSight]);
for(const n of doc.nodes)required.delete(n.name);assert.equal(required.size,0,`missing ${[...required]}`);
const widths={SCALAR:1,VEC2:2,VEC3:3,VEC4:4};
function Read(index){const a=doc.accessors[index],v=doc.bufferViews[a.bufferView],width=widths[a.type],stride=v.byteStride||width*4,offset=(v.byteOffset||0)+(a.byteOffset||0);assert.equal(a.componentType,5126);return Array.from({length:a.count},(_,i)=>Array.from({length:width},(_,c)=>bin.readFloatLE(offset+i*stride+c*4)));}
let triangles=0,vertices=0;
for(const mesh of doc.meshes)for(const p of mesh.primitives){
 triangles+=doc.accessors[p.indices].count/3;
 const ps=Read(p.attributes.POSITION),ns=Read(p.attributes.NORMAL),ts=Read(p.attributes.TANGENT),uvs=Read(p.attributes.TEXCOORD_0);vertices+=ps.length;
 assert.equal(ps.length,ts.length);assert.equal(ps.length,uvs.length);
 for(let i=0;i<ps.length;i++){
  assert([...ps[i],...ns[i],...ts[i],...uvs[i]].every(Number.isFinite));
  assert(Math.abs(Math.hypot(...ns[i])-1)<1e-3);
  assert(Math.abs(Math.hypot(...ts[i].slice(0,3))-1)<1e-3);
  assert(Math.abs(ns[i].reduce((s,x,j)=>s+x*ts[i][j],0))<2e-4);
  assert.equal(Math.abs(ts[i][3]),1);
 }
}
assert.equal(triangles,report.triangles);assert.equal(triangles,80400);
assert.equal(doc.asset.extras.gameTriangles,triangles);
assert.equal(report.exteriorFinish.triangleLimit,80400);assert(triangles<=report.exteriorFinish.triangleLimit);
assert.equal(new URL(D.url,import.meta.url).searchParams.get("v"),D.version.toLowerCase());
const refinedTriangles=report.exteriorFinish.tailSurfaceRefinement.addedTriangles;
assert.deepEqual(refinedTriangles,{MainWood_ContinuousLowerShoulder:152,RearOuterCover_RoundedSideReturn:230});
for(const node of doc.nodes.filter(node=>node.mesh!==undefined)){
 const primitive=doc.meshes[node.mesh].primitives[0];
 assert.equal(doc.accessors[primitive.indices].count/3,report.parts.find(part=>part.part===node.name).gameTriangles,node.name);
}
for(const image of doc.images){const v=doc.bufferViews[image.bufferView],raw=bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength),expected=report.texturePayloads.find(i=>i.name===image.name);assert(expected);assert.equal(createHash('sha256').update(raw).digest('hex'),expected.sha256);}
const detailCharts=new Set(['HY150_ExteriorSideRelief_Neg','HY150_ExteriorSideRelief_Pos','HY151_LowRearShoulder','Trigger_FlatCurvedExternalStrip']);
const heelName='RearBand_ExternalAttachmentBridge';
const bevelParts=new Set(['ReceiverOuterCollar','Sight_LowContinuousLeaf_NoUnknownNumbers','Sight_LowCrossPiece','Sight_ShallowRoundSeat','HandleRoot','LowerPlateGuard_FlatSideNarrowReturn','FrontBandSideStrip','RearOuterCover_RoundedSideReturn','RearTab','RearTopExternalLever','RearSmallCover','RearCockingExterior','MiddleSideDisk','SideWoodButton']);
assert.equal(doc.asset.extras.calibratedBaseColor,true);
assert(doc.materials.every(mat=>(mat.pbrMetallicRoughness.baseColorFactor||[1,1,1,1]).every(v=>v===1)),'native albedo is stored in the texture');
// Sample the exposed steel pigment on the mesh. Padding outside the UV islands
// is excluded from the area-weighted linear color.
for(const [name,minLuma,maxLuma] of [
 ['HandleSphere',.024,.047],
 ['LowerPlateGuard_FlatSideNarrowReturn',.017,.039],
 ['ReceiverOuterCollar',.021,.045],
]){
 const node=doc.nodes.find(n=>n.name===name),primitive=doc.meshes[node.mesh].primitives[0];
 const positions=Read(primitive.attributes.POSITION),uvs=Read(primitive.attributes.TEXCOORD_0);
 const slot=doc.materials[primitive.material].pbrMetallicRoughness.baseColorTexture;
 const image=doc.images[doc.textures[slot.index].extensions.EXT_texture_webp.source];
 const {data,info}=await sharp(Payload(image.bufferView)).removeAlpha().raw().toBuffer({resolveWithObject:true});
 const indices=doc.accessors[primitive.indices],bytes=Payload(indices.bufferView);
 const triangle=new THREE.Triangle(),centre=new THREE.Vector2(),total=new THREE.Vector3(),colour=new THREE.Color();
 let surface=0;
 for(let corner=0;corner<indices.count;corner+=3){
  centre.set(0,0);
  for(const [j,point] of [triangle.a,triangle.b,triangle.c].entries()){
   const id=indices.componentType===5125?bytes.readUInt32LE((corner+j)*4):bytes.readUInt16LE((corner+j)*2);
   point.fromArray(positions[id]);centre.x+=uvs[id][0];centre.y+=uvs[id][1];
  }
  const x=Math.min(info.width-1,Math.floor(centre.x/3*info.width)),y=Math.min(info.height-1,Math.floor(centre.y/3*info.height));
  const offset=(x+y*info.width)*info.channels,area=triangle.getArea();
  colour.setRGB(data[offset]/255,data[offset+1]/255,data[offset+2]/255,THREE.SRGBColorSpace);
  total.x+=area*colour.r;total.y+=area*colour.g;total.z+=area*colour.b;surface+=area;
 }
 const mean=total.divideScalar(surface).toArray();
 const luma=mean[0]*.2126+mean[1]*.7152+mean[2]*.0722;
 assert(luma>minLuma&&luma<maxLuma,name+' retains dark oxidized steel at unit colour gain');
 assert(Math.max(...mean)-Math.min(...mean)<.017,name+' retains a low-chroma steel finish');
}
const publishRules=JSON.parse(fs.readFileSync(new URL('./Data_PublishPathRules.json',import.meta.url),'utf8'));
const sourcePath='Taierzhuang1938/Model/HanYang173R/Model_HanYang173R.glb';
let packedTexels=0;
for(const [index,image] of doc.images.entries()){
 const rule=StrictRule(publishRules,sourcePath,index);
 const size=await sharp(Payload(image.bufferView)).metadata();
 assert.equal(rule.format,'ktx2-bc7');
 assert(rule.maxSize>=Math.max(size.width,size.height),'publication preserves the atlas density');
 packedTexels+=size.width*size.height;
}
const authoredTexels=report.parts.reduce((sum,part)=>sum+3*part.rebake.textureSize**2,2*1024**2);
assert(packedTexels<=authoredTexels*1.05,'texture gutters and packing keep the texel budget near the authored asset');
const reshaped=new Set(report.mechanismRepair.shapeParts);
const frontWood='FrontWood_ContinuousOval';
const profiledBands=new Set(['FrontBand_ContinuousEnvelopeContact','RearBand_ControlledCrown']);
for(const part of report.parts){
 const delta=report.exteriorFinish.surfaceComparisons[part.part];
 assert.equal(part.gameToSourceMaxM,delta.toDotsM);assert.equal(part.sourceToGameMaxM,delta.fromDotsM);
 if(part.part.startsWith('MainWood_')||part.part.startsWith('ButtCap_')){
  assert(delta.toR2M<.014&&delta.fromR2M<.014&&Math.max(delta.toR2M,delta.fromR2M)>.001,'rounded rear profile is localized');
  continue;
 }
 if(part.part===heelName){
  assert(delta.toR2M>.005&&delta.toR2M<.012&&delta.fromR2M<.003,'solid lower face stays local to the band display trim');
  continue;
 }
 if(profiledBands.has(part.part)){
  assert(delta.toR2M<.005&&delta.fromR2M<.005&&Math.max(delta.toR2M,delta.fromR2M)>.001,part.part);
  continue;
 }
 if(part.part===frontWood){assert(delta.toR2M>.018&&delta.toR2M<.019&&delta.fromR2M<.003);continue;}
 if(part.part==='UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront'){
  assert(delta.fromR2M>.0045&&delta.fromR2M<.0056&&delta.toR2M<.0055,'the visible timber shoulder is deliberately lowered');
  const timber=doc.nodes.find(node=>node.name===part.part),attributes=doc.meshes[timber.mesh].primitives[0].attributes;
  const coords=Read(attributes.POSITION);
  const bounds=doc.accessors[attributes.POSITION];
  const stations=coords.map(point=>(bounds.max[2]-point[2])/(bounds.max[2]-bounds.min[2]));
  const crestAt=end=>(Math.max(...coords.filter((point,i)=>stations[i]<end).map(point=>point[1]))-bounds.min[1])/(bounds.max[1]-bounds.min[1]);
  const woodArt=report.exteriorFinish.visibleTimberArtwork;
  assert.equal(woodArt.part,part.part);
  assert.equal(woodArt.movedVertices,2002);
  assert.deepEqual(woodArt.referenceFaces,{near:921,opposite:2586});
  assert.equal(woodArt.grain.sampledTexels,194925);
  assert(crestAt(.002)<.72&&crestAt(.004)>.74&&crestAt(.004)<.77
    &&crestAt(.015)>.95&&crestAt(.025)<.98,'the shortened end rounds into the broader timber crown');
  for(const [select,count,digest] of [
   [t=>t<.305||t>.85,4411,'ff70cfc63fc003efca6297d17e51f83e19583582cc48e72e09d33c3f03172a7c'],
   [t=>t>=.20,4393,'e9ece20b41882a40d11b012ccee82d65f74865bf9c1517599ff2774c056df089'],
  ]){
   const indices=stations.flatMap((station,i)=>select(station)?[i]:[]);
   assert.equal(indices.length,count);
   const frames=createHash('sha256');
   for(const [semantic,stride] of [['POSITION',12],['NORMAL',12],['TANGENT',16]]){
    const bytes=Payload(doc.accessors[attributes[semantic]].bufferView);
    for(const index of indices)frames.update(bytes.subarray(index*stride,(index+1)*stride));
   }
   assert.equal(frames.digest('hex'),digest,'reviewed timber crest and original frames beyond the sculpt');
  }
  const maps=createHash('sha256');
  for(const channel of ['BaseColor','ORM','Normal']){
   const image=doc.images.find(row=>row.name===part.part+'_'+channel);
   maps.update(Payload(image.bufferView));
  }
  assert.equal(maps.digest('hex'),'c11750bcac03cda8d09ad2bfb4c0af2aa38696a3b6a4098d73361dd409e4112b','reviewed upper timber finish');
  continue;
 }
 if(part.part==='RearOuterCover_RoundedSideReturn')continue;
 if(part.part==='MiddleSideDisk'||part.part==='SideWoodButton'){
  assert(delta.fromR2M<.00045&&delta.toR2M<.0011,'round the exposed rim and seat the hidden disk body');
  continue;
 }
 assert(Math.max(delta.toR2M,delta.fromR2M)<=.0005,`${part.part}: retain previous silhouette`);
 if(!part.gameplayAdaptation&&part.part!=='RearBand_ControlledCrown'&&!reshaped.has(part.part))assert(Math.max(delta.toDotsM,delta.fromDotsM)<=.0005,part.part);
}
assert.equal(report.mechanismRepair.version,'173R-20261113');
assert.equal(report.materialMatch.version,D.version);
assert.equal(doc.asset.extras.materialMatch,D.version);
const scanManifest=JSON.parse(fs.readFileSync(path.resolve(dir,'../../_import/Data_HanYangScanSources.json'),'utf8'));
assert.deepEqual(report.materialMatch.sourceAssets,scanManifest);
assert(report.materialMatch.previousSourceAssets.length===2&&report.materialMatch.previousSourceAssets.every(source=>source.tier===1));
for(const [asset,roles] of Object.entries({
 black_walnut_veneer_02:['Diffuse','Displacement','Rough','nor_gl'],
 fine_grained_wood:['Diffuse','Rough','nor_gl'],
 metal_plate_02:['Diffuse','Metal','Rough','nor_gl'],
 rusty_metal_04:['Diffuse','Displacement','Metal','Rough','nor_gl'],
})){
 const sources=scanManifest.filter(item=>item.asset===asset);assert.deepEqual(sources.map(item=>item.role).sort(),roles);
 assert(sources.every(item=>item.license==='CC0-1.0'&&/^[0-9a-f]{64}$/.test(item.sha256)&&new URL(item.url).hostname==='dl.polyhaven.org'));
}
const woodBases=new Set();
const woodSideLightness=[];
for(const name of D.wood){
 const part=report.parts.find(part=>part.part===name);
 const size=name.startsWith('MainWood_')?4096:2048;
 assert.equal(part.rebake.tiledUv,false);assert.equal(part.rebake.tileMeters,null);
 assert.equal(part.rebake.textureSize,size);assert(part.rebake.uvCoverage>.15);
 const node=doc.nodes.find(node=>node.name===name),primitive=doc.meshes[node.mesh].primitives[0];
 const material=doc.materials[primitive.material];
 const uv=Read(primitive.attributes.TEXCOORD_0);
 assert.equal(material.extensions?.KHR_materials_specular?.specularFactor,name.startsWith('UpperWood_')?.29:.17,'the polished handguard and the other walnut parts have their authored dielectric response');
 for(const slot of [material.pbrMetallicRoughness.baseColorTexture,material.pbrMetallicRoughness.metallicRoughnessTexture,material.normalTexture]){
  const sampler=doc.samplers[doc.textures[slot.index].sampler];
  assert.equal(sampler.wrapS,33071);assert.equal(sampler.wrapT,33071);
  const texture=doc.textures[slot.index],image=doc.images[texture.extensions.EXT_texture_webp.source],view=doc.bufferViews[image.bufferView];
  const payload=bin.subarray(view.byteOffset||0,(view.byteOffset||0)+view.byteLength),meta=await sharp(payload).metadata();
  assert.equal(meta.width,size);assert.equal(meta.height,size);
  if(slot===material.pbrMetallicRoughness.metallicRoughnessTexture){
   const woodOrm=await sharp(payload).stats();
   assert.equal(woodOrm.channels[2].max,0,'polished timber is never metallic');
   assert(woodOrm.channels[1].stdev>5,'local polish must vary wood roughness');
  }
  if(slot===material.pbrMetallicRoughness.baseColorTexture){
   woodBases.add(createHash('sha256').update(payload).digest('hex'));
   const albedo=await sharp(payload).removeAlpha().raw().toBuffer({resolveWithObject:true});
   const normals=Read(primitive.attributes.NORMAL);
   for(const side of [-1,1]){
    const warmth=[],lightness=[];
    for(let index=0;index<normals.length;index++){
     if(side*normals[index][0]<.80)continue;
     const col=THREE.MathUtils.clamp(Math.floor(uv[index][0]*size),0,size-1);
     const row=THREE.MathUtils.clamp(Math.floor(uv[index][1]*size),0,size-1);
     const offset=(row*size+col)*albedo.info.channels;
     const [red,green,blue]=albedo.data.subarray(offset,offset+3);
     warmth.push(red-blue);
     lightness.push(.2126*red+.7152*green+.0722*blue);
    }
    assert(warmth.length>=25 && MedianOil(warmth)>18,`${name} retains brown walnut pigment on both flanks`);
    woodSideLightness.push(MedianOil(lightness));
   }
  }
 }
 assert(uv.every(pair=>pair.every(component=>component>=-1e-5&&component<=1+1e-5)),'wood uses its own bounded atlas');
 const normalTexture=doc.textures[material.normalTexture.index];
 const normalImage=doc.images[normalTexture.extensions?.EXT_texture_webp?.source??normalTexture.source];
 const normalView=doc.bufferViews[normalImage.bufferView];
 const normalBytes=bin.subarray(normalView.byteOffset||0,(normalView.byteOffset||0)+normalView.byteLength);
 const stats=await sharp(normalBytes).stats();
 assert(stats.channels[0].stdev>2&&stats.channels[1].stdev>2,'wood fibres retain a two-direction normal response');
}
assert.equal(woodBases.size,3,'three unique timber base maps');
assert(Math.max(...woodSideLightness)<1.5*Math.min(...woodSideLightness),'walnut albedo stays in the same value range across the three pieces');
const lacquered=doc.materials.filter(material=>material.extensions?.KHR_materials_clearcoat);
assert.equal(lacquered.length,2);
const stockMaterialEntry=lacquered.find(material=>material.name.includes('MainWood_'));
const oilFilm=stockMaterialEntry.extensions.KHR_materials_clearcoat;
assert.equal(oilFilm.clearcoatFactor,.99);assert.equal(oilFilm.clearcoatRoughnessFactor,.32);
assert.equal(oilFilm.clearcoatRoughnessTexture.index,oilFilm.clearcoatTexture.index);
assert.equal(oilFilm.clearcoatNormalTexture.index,stockMaterialEntry.normalTexture.index,'the varnish uses the existing wood relief atlas');
assert.equal(oilFilm.clearcoatNormalTexture.scale,(stockMaterialEntry.normalTexture.scale??1)*.36);
const oilTexture=doc.textures[oilFilm.clearcoatTexture.index],oilImage=doc.images[oilTexture.extensions.EXT_texture_webp.source];
const oilBufferView=doc.bufferViews[oilImage.bufferView],oilBytes=bin.subarray(oilBufferView.byteOffset,oilBufferView.byteOffset+oilBufferView.byteLength);
const {data:oilMask,info:oilInfo}=await sharp(oilBytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
assert.equal(oilInfo.width,1024);assert.equal(oilInfo.height,1024);
const mainStock=doc.nodes.find(node=>node.name.startsWith('MainWood_')),stockPrim=doc.meshes[mainStock.mesh].primitives[0];
const stockPoints=Read(stockPrim.attributes.POSITION),stockUvs=Read(stockPrim.attributes.TEXCOORD_0),stockNormals=Read(stockPrim.attributes.NORMAL);
const topOil=[],sideOil=[],brightOil=[],dryOil=[],brightCoatRoughness=[],dryCoatRoughness=[];
for(let index=0;index<stockPoints.length;index++){
 const point=stockPoints[index],normal=stockNormals[index],uv=stockUvs[index];
 const col=Math.min(1023,Math.max(0,Math.floor(1024*uv[0]))),row=Math.min(1023,Math.max(0,Math.floor(1024*uv[1])));
 const pixel=(row*1024+col)*oilInfo.channels;
 const value=oilMask[pixel]*oilFilm.clearcoatFactor/.49;
 const rough=oilMask[pixel+1]*oilFilm.clearcoatRoughnessFactor/255;
 const length=(.258-point[2])/(.258+.087);
 if(point[2]>=.075){
  if(normal[1]>.85)topOil.push(value);
  if(Math.abs(normal[0])>.93&&Math.abs(normal[1])<.13)sideOil.push(value);
 }
 if(normal[1]>.85&&length>=.27&&length<=.415){brightOil.push(value);brightCoatRoughness.push(rough);}
 if(normal[1]>.85&&length>=.54&&length<=.62){dryOil.push(value);dryCoatRoughness.push(rough);}
}
assert(topOil.length>40&&sideOil.length>40);
assert(MedianOil(topOil)>115&&MedianOil(sideOil)<15,'oil film follows the actual crest, not the whole timber atlas');
assert(brightOil.length>40&&dryOil.length>40);
assert(MedianOil(brightOil)>4*MedianOil(dryOil),'the mapped dry section breaks the polished crest');
assert(MedianOil(brightCoatRoughness)>MedianOil(dryCoatRoughness)+.04,'the green oil channel widens the satin sheen in the retained strip');
const foreMaterialEntry=lacquered.find(material=>material.name.includes('FrontWood_'));
const foreFilm=foreMaterialEntry.extensions.KHR_materials_clearcoat;
assert.equal(foreFilm.clearcoatFactor,.99);assert.equal(foreFilm.clearcoatRoughnessFactor,.29);
assert.equal(foreFilm.clearcoatRoughnessTexture.index,foreFilm.clearcoatTexture.index);
assert.equal(foreFilm.clearcoatNormalTexture.index,foreMaterialEntry.normalTexture.index);
assert.equal(foreFilm.clearcoatNormalTexture.scale,(foreMaterialEntry.normalTexture.scale??1)*.49);
const foreFilmImage=doc.textures[foreFilm.clearcoatTexture.index].extensions.EXT_texture_webp.source;
assert.equal(doc.images[foreFilmImage].name,'FrontWood_ContinuousOval_OilFilm');
assert.equal(oilImage.name,'MainWood_ContinuousLowerShoulder_OilFilm');
assert.equal(StrictRule(publishRules,'Taierzhuang1938/Model/HanYang173R/Model_HanYang173R.glb',foreFilmImage).format,'ktx2-bc7');
const {data:foreMask,info:foreInfo}=await sharp(Payload(doc.images[foreFilmImage].bufferView)).removeAlpha().raw().toBuffer({resolveWithObject:true});
assert.equal(foreInfo.width,1024);assert.equal(foreInfo.height,1024);
const forePrimitive=doc.meshes[doc.nodes.find(node=>node.name===frontWood).mesh].primitives[0];
const forePos=Read(forePrimitive.attributes.POSITION),foreNorm=Read(forePrimitive.attributes.NORMAL),foreUv=Read(forePrimitive.attributes.TEXCOORD_0),foreBounds=doc.accessors[forePrimitive.attributes.POSITION];
const foreSamples={side:[],ends:[],underside:[]};
for(let index=0;index<forePos.length;index++){
 const height=(forePos[index][1]-foreBounds.min[1])/(foreBounds.max[1]-foreBounds.min[1]);
 const along=(foreBounds.max[2]-forePos[index][2])/(foreBounds.max[2]-foreBounds.min[2]);
 const [col,row]=foreUv[index].map(value=>Math.max(0,Math.min(1023,Math.floor(1024*value))));
 const weight=foreMask[(row*1024+col)*foreInfo.channels]*foreFilm.clearcoatFactor/.36;
 if(Math.abs(foreNorm[index][0])>.85&&height>.33&&height<.70&&along>.14&&along<.87)foreSamples.side.push(weight);
 if(along<.02||along>.98)foreSamples.ends.push(weight);
 if(height<.10)foreSamples.underside.push(weight);
}
assert(Object.values(foreSamples).every(samples=>samples.length>40));
// Intact islands concentrate the reflected light on the worn forewood flank.
const foreFilmMedian=MedianOil(foreSamples.side);
const wornFilm=foreSamples.side[Math.floor(.1*foreSamples.side.length)];
const intactFilm=foreSamples.side[Math.floor(.9*foreSamples.side.length)];
assert(foreFilmMedian>96&&foreFilmMedian<180&&MedianOil(foreSamples.ends)<18&&MedianOil(foreSamples.underside)<18,
 'worn forewood retains a thin side film with dry ends and underside');
assert(wornFilm<40&&intactFilm>620&&intactFilm>4*foreFilmMedian,
 'intact varnish islands retain a strong upper tail above the abraded areas');
const foreSurface=new THREE.BufferGeometry();
foreSurface.setAttribute('position',new THREE.Float32BufferAttribute(forePos.flat(),3));
foreSurface.setAttribute('uv',new THREE.Float32BufferAttribute(foreUv.flat(),2));
const foreIndices=doc.accessors[forePrimitive.indices],foreIndexBytes=Payload(foreIndices.bufferView);
foreSurface.setIndex(Array.from({length:foreIndices.count},(_,i)=>foreIndices.componentType===5125?foreIndexBytes.readUInt32LE(i*4):foreIndexBytes.readUInt16LE(i*2)));
const foreDetail=doc.materials[forePrimitive.material].pbrMetallicRoughness.metallicRoughnessTexture;
const foreOrmImage=doc.images[doc.textures[foreDetail.index].extensions.EXT_texture_webp.source];
const foreOrm=await sharp(Payload(foreOrmImage.bufferView)).removeAlpha().raw().toBuffer({resolveWithObject:true});
const foreMesh=new THREE.Mesh(foreSurface,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));
function ForeFinishAt(section,height){
 const creaseHeight=THREE.MathUtils.lerp(.011292,.0363,height);
 const origin=new THREE.Vector3(1,creaseHeight,THREE.MathUtils.lerp(foreBounds.max[2],foreBounds.min[2],section));
 const hit=new THREE.Raycaster(origin,new THREE.Vector3(-1,0,0)).intersectObject(foreMesh,false)[0];
 assert(hit&&hit.point.x>0,'marks fall on the visible timber flank');
 function Texel(info,channel){return (Math.floor(hit.uv.y*info.height)*info.width+Math.floor(hit.uv.x*info.width))*info.channels+channel;}
 return [foreMask[Texel(foreInfo,0)]*foreFilm.clearcoatFactor/.36,foreOrm.data[Texel(foreOrm.info,1)],foreOrm.data[Texel(foreOrm.info,0)]];
}
const wearLandmarks=[[.2812,.5033],[.3265,.4615],[.3689,.6864],[.3736,.5303],[.5314,.7145],[.5619,.7034],[.5235,.3122],[.5301,.3578],[.5723,.1989],[.1909,.4042]];
const impressed=wearLandmarks.map(([section,height])=>ForeFinishAt(section,height));
const surrounding=wearLandmarks.map(([section,height])=>ForeFinishAt(section+.014,height+.095));
assert(impressed.every(([film])=>film<20),'both branches of the fork and the other registered impressions interrupt the oil film on the actual UV islands');
assert(MedianOil(impressed.map(v=>v[1]))>MedianOil(surrounding.map(v=>v[1]))+17,'abraded fibre beds remain rougher than the surrounding satin finish');
assert(MedianOil(impressed.map(v=>v[2]))+24<MedianOil(surrounding.map(v=>v[2])),
 'timber micro-AO darkens the registered scratch beds on the same UVs as the normal and wear maps');
function MedianOil(samples){return samples.sort((left,right)=>left-right)[Math.floor(samples.length/2)];}
const handguardProfile=report.exteriorFinish.photographSurfaceFinish.handguardProfile;
assert.equal(handguardProfile.part,'UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront');
assert(handguardProfile.vertices>300&&handguardProfile.peakCrownReductionFraction>.10&&handguardProfile.peakCrownReductionFraction<.15);
const baselineSurface=createHash('sha256');
const referenceFinish=report.exteriorFinish.referenceFinish;
const sightLeaf='Sight_LowContinuousLeaf_NoUnknownNumbers';
const sightSeat='Sight_ShallowRoundSeat';
const sightCross='Sight_LowCrossPiece';
const photographDetails=report.exteriorFinish.photographDetails;
const shoulderParts=new Set([sightCross,'Sight_SideRoundHead_1','Sight_SideRoundHead_-1']);
assert.deepEqual(new Set(Object.keys(photographDetails.geometry)),shoulderParts);
assert(Object.values(photographDetails.geometry).every(part=>part.upperWidthGain===.24));
assert(photographDetails.geometry[sightCross].seatVertices>0&&photographDetails.geometry[sightCross].centreVertices>0);
const roundedSightProfiles=new Set([sightLeaf,sightSeat]);
assert.deepEqual(new Set(Object.keys(referenceFinish.upperRolls)),roundedSightProfiles);
assert.equal(referenceFinish.photographs.length,3);
assert.equal(referenceFinish.picturedProfile,'bottom standard rifle');
for(const [part,roll] of Object.entries(referenceFinish.upperRolls)){
 assert(roll.vertices>100&&roll.newRadiusM-roll.priorRadiusM>.00015,part+' has a wider circular top roll');
 if(part===sightSeat)assert(roll.lowerContactExact,'the base preserves the seating face');
 if(part===sightLeaf)assert(roll.tipTaper,'the visible tip has the photographed narrow return');
}
const closedFineReturns=new Set(['MiddleSideDisk','SideWoodButton','Sight_ShallowRoundSeat', 'Sight_LowContinuousLeaf_NoUnknownNumbers', 'RearTab', 'RearTopExternalLever', 'RearSmallCover', 'RearCockingExterior']);
const rolledBands=new Set(['FrontBand_ContinuousEnvelopeContact','RearBand_ControlledCrown']);
const changedMeshes=new Set([
 'RearOuterCover_RoundedSideReturn','MiddleSideDisk','SideWoodButton','UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront',
]);
const frontBandPrimitive=doc.meshes[doc.nodes.find(node=>node.name==='FrontBand_ContinuousEnvelopeContact').mesh].primitives[0];
function Payload(viewId){
 const view=doc.bufferViews[viewId],offset=view.byteOffset||0;
 return bin.subarray(offset,offset+view.byteLength);
}
function PartImage(image,name){
 const input=sharp(Payload(image.bufferView));
 const tile=report.batching.tiles[name];
 if(!tile)return input;
 const [left,top,width,height]=tile.placement;
 return input.extract({left,top,width,height});
}
const atlasRectangles=new Map();
for(const node of doc.nodes.filter(node=>node.mesh!==undefined)){
 const tile=report.batching.tiles[node.name];
 if(!tile)continue;
 const [left,top,width,height]=tile.placement;
 const [atlasWidth,atlasHeight]=tile.size;
 const primitive=doc.meshes[node.mesh].primitives[0];
 const group=atlasRectangles.get(primitive.material)||[];
 for(const other of group){
  const [x,y,w,h]=other;
  assert(left+width<=x||x+w<=left||top+height<=y||y+h<=top,'atlas tiles do not overlap');
 }
 group.push(tile.placement);
 atlasRectangles.set(primitive.material,group);
 assert.equal(tile.sourceSize,report.parts.find(part=>part.part===node.name).rebake.textureSize);
 const padding=report.batching.gutter-.008;
 for(const [u,v] of Read(primitive.attributes.TEXCOORD_0)){
  const x=u*atlasWidth,y=v*atlasHeight;
  assert(x>=left+padding&&x<=left+width-padding&&y>=top+padding&&y<=top+height-padding,
    node.name+' keeps texel padding on every UV boundary');
 }
}
assert(atlasRectangles.size>0&&[...atlasRectangles.values()].every(group=>group.length>1));
for(const node of doc.nodes.filter(node=>node.mesh!==undefined)){
 const primitive=doc.meshes[node.mesh].primitives[0],attrs=primitive.attributes;
 const indexAccessor=doc.accessors[primitive.indices],indexData=Payload(indexAccessor.bufferView);
 const IndexAt=offset=>indexAccessor.componentType===5125?indexData.readUInt32LE(offset*4):indexData.readUInt16LE(offset*2);
 if(!changedMeshes.has(node.name)){
  baselineSurface.update(indexData);
  for(const semantic of ['POSITION','NORMAL','TEXCOORD_0','TANGENT']){
   if(semantic==='TEXCOORD_0'&&report.batching.tiles[node.name])continue;
   if(node.name===sightSeat&&semantic==='POSITION')continue;
   if((node.name===sightLeaf||shoulderParts.has(node.name))&&semantic!=='TEXCOORD_0')continue;
   baselineSurface.update(Payload(doc.accessors[attrs[semantic]].bufferView));
  }
 }
 if(detailCharts.has(node.name)){
  const points=Read(attrs.POSITION),uvs=Read(attrs.TEXCOORD_0);
  for(let offset=0;offset<indexAccessor.count;offset+=3){
   const corners=[IndexAt(offset),IndexAt(offset+1),IndexAt(offset+2)];
   const [a,b,c]=corners.map(i=>new THREE.Vector3(...points[i]));
   const pixelScale=new THREE.Vector2(...(report.batching.tiles[node.name]?.size||[1,1]));
   const [ta,tb,tc]=corners.map(i=>new THREE.Vector2(...uvs[i]).multiply(pixelScale));
   const e1=b.sub(a),e2=c.sub(a),length=e1.length(),u=e1.dot(e2)/length,v=e1.clone().cross(e2).length()/length;
   const du=tb.sub(ta).multiplyScalar(1/length),dv=tc.sub(ta).addScaledVector(du,-u).multiplyScalar(1/v);
   const squared=du.lengthSq()+dv.lengthSq(),det=Math.abs(du.cross(dv));
   const ratio=(squared+Math.sqrt(Math.max(0,squared*squared-4*det*det)))/(2*det);
   assert(det>0&&ratio<1.45,node.name+' detail atlas has bounded directional stretch');
  }
 }
 if(/^(MainWood_|UpperWood_)/.test(node.name)){
  const positions=Read(attrs.POSITION),normals=Read(attrs.NORMAL);
  const firstEdge=new THREE.Vector3(),secondEdge=new THREE.Vector3(),origin=new THREE.Vector3(),cornerNormal=new THREE.Vector3();
  for(let offset=0;offset<indexAccessor.count;offset+=3){
   const corners=[IndexAt(offset),IndexAt(offset+1),IndexAt(offset+2)];
   origin.fromArray(positions[corners[0]]);
   firstEdge.fromArray(positions[corners[1]]).sub(origin);secondEdge.fromArray(positions[corners[2]]).sub(origin);
   const plane=firstEdge.cross(secondEdge);
   if(plane.lengthSq()<=1e-24)continue;
   plane.normalize();const dots=corners.map(corner=>plane.dot(cornerNormal.fromArray(normals[corner])));
   assert(!(Math.min(...dots)<-.65&&Math.max(...dots)>.65),`${node.name}: opposing corner normals on face ${offset/3}`);
  }
 }

}
assert.equal(baselineSurface.digest('hex'),'22db6203963b549c15ac7f73004579ba27f2111bd8eb545f8601834c7e7a115b','the mesh streams include the reviewed walnut impression and chart joins');
assert.deepEqual(new Set(Object.keys(report.exteriorFinish.inspectionBevels)),bevelParts);
const coverAddedTriangles=report.exteriorFinish.rearContourFit.addedCoverTriangles;
assert.equal(coverAddedTriangles,88,'local cover refinement uses the allocated triangles');
const reliefAddedTriangles=report.exteriorFinish.oppositeRelief.addedCoverTriangles;
assert.equal(reliefAddedTriangles,16,'the side relief uses the remaining allocated triangles');
const shoulderAddedTriangles=report.exteriorFinish.rearContactFinish.shoulderTrianglesAdded;
assert.equal(shoulderAddedTriangles,18,'the static cover uses the final eighteen triangles at its rounded shoulder');
const reviewedFinish=createHash('sha256');
const rearPrimitive=doc.meshes[doc.nodes.find(node=>node.name===D.stockReturn).mesh].primitives[0];
for(const index of [rearPrimitive.indices,...['POSITION','NORMAL','TANGENT','TEXCOORD_0'].map(key=>rearPrimitive.attributes[key])]){
 reviewedFinish.update(Payload(doc.accessors[index].bufferView));
}
for(const channel of ['BaseColor','ORM','Normal']){
 const image=doc.images.find(row=>row.name==='MainWood_ContinuousLowerShoulder_'+channel);
 reviewedFinish.update(Payload(image.bufferView));
}
assert.equal(reviewedFinish.digest('hex'),'40a24747883e5b080a74708851d570e9ed4ae577d21187f0e61013080789dfa1',
 'the reviewed side detail and walnut impression ship with the matching wood maps');
const wristWear=report.exteriorFinish.wristImpression;
assert.equal(wristWear.woodPart,'MainWood_ContinuousLowerShoulder');
assert.equal(wristWear.donorSha256,'185188967d39dc1a7cdc47fe2e7960b17ae3d49c8c43af83cf74e3c0eafb78ed');
assert.equal(wristWear.sourceFaces,5);
assert.equal(wristWear.reliefTrianglesAdded,292);
assert.equal(wristWear.flatTrianglesRemoved,wristWear.reliefTrianglesAdded);
assert.deepEqual(wristWear.changedTexels,{color:571,occlusion:616,film:37});
const flank=report.exteriorFinish.flankArtwork;
assert.equal(flank.panelTrianglesAdded,194);
assert.equal(flank.panelVerticesAdded,97);
assert.equal(flank.woodStitchTrianglesAdded,5);
assert.equal(flank.woodFlatTrianglesRemoved,198);
assert.equal(flank.woodPoreTexels,168755);
const panelPositions=Read(rearPrimitive.attributes.POSITION),panelNormals=Read(rearPrimitive.attributes.NORMAL);
for(const [i,source] of [957,1068,1078].entries()){
 const duplicate=panelPositions.length-flank.panelVerticesAdded-3+i;
 assert.deepEqual(panelPositions[duplicate],panelPositions[source],'the panel reveal shares one physical edge');
 assert(Math.hypot(...panelNormals[source].map((v,k)=>v-panelNormals[duplicate][k]))>.05,'the two facets have distinct shading frames');
}
const shoulder=report.exteriorFinish.shoulderArtwork;
assert.equal(shoulder.triangles,796);
assert.equal(shoulder.capShadingVertices,267);
assert.equal(shoulder.normalTexels,1787);
assert.equal(report.texturePayloads.find(row=>row.name==='HanYang173R_boltBody_Atlas6_Normal').sha256,
 'cb0c7748ae7999b24bfc218ed34c96316303b5c26affad0ec258abb2aefc85f1','the reviewed steel normal map includes the local top detail');
const crown=report.exteriorFinish.castCrownArtwork;
assert.equal(crown.upperFaces,194);
assert.equal(crown.triangleDelta,-1);
assert.equal(report.texturePayloads.find(row=>row.name==='HanYang173R_boltBody_Atlas6_ORM').sha256,
 '822d1a9fd2886a08a5ee287aa763c61fec16ad9199b61b23e1d86b816da8fe94','the cast crown uses the reviewed local roughness atlas');
for(const [name,{before,after,roundedFaces}] of Object.entries(report.exteriorFinish.inspectionBevels)){
 const coverDelta=name===D.stockReturn?coverAddedTriangles+reliefAddedTriangles+refinedTriangles[name]+shoulderAddedTriangles+flank.panelTrianglesAdded:0;
 const crownDelta=name==='HandleRoot'?crown.triangleDelta:0;
 assert(after!==before&&report.parts.find(part=>part.part===name).gameTriangles===after+coverDelta+crownDelta,name+' exports the rounded edges');
 assert(Number.isInteger(roundedFaces)&&roundedFaces>0&&roundedFaces<after,name+' identifies the faces used to bake edge wear');
}
assert.deepEqual(report.exteriorFinish.closedFittings,{RearBand_ExternalAttachmentBridge:{before:18,after:76},RearStock_ExternalAttachmentBridge:{before:18,after:68}});
for(const node of doc.nodes.filter(item=>item.name?.endsWith('ExternalAttachmentBridge')||rolledBands.has(item.name)||item.name==='RearOuterCover_RoundedSideReturn'||closedFineReturns.has(item.name))){
 const prim=doc.meshes[node.mesh].primitives[0],positions=Read(prim.attributes.POSITION),uvs=Read(prim.attributes.TEXCOORD_0),indices=doc.accessors[prim.indices],bytes=Payload(indices.bufferView),edges=new Map();
 const key=point=>point.map(value=>Math.round(value*1e7)).join(',');
 for(let offset=0;offset<indices.count;offset+=3){
  const verts=[0,1,2].map(corner=>indices.componentType===5125?bytes.readUInt32LE((offset+corner)*4):bytes.readUInt16LE((offset+corner)*2));
  for(let corner=0;corner<3;corner++){
   const first=key(positions[verts[corner]]),next=key(positions[verts[(corner+1)%3]]),edge=[first,next].sort().join(';'),entry=edges.get(edge)||[0,0];
   entry[0]++;entry[1]+=first<next?1:-1;edges.set(edge,entry);
  }
  const [first,second,third]=verts.map(index=>uvs[index]);
  assert(Math.abs((second[0]-first[0])*(third[1]-first[1])-(second[1]-first[1])*(third[0]-first[0]))>1e-10,'closed shell triangle has nondegenerate UVs');
 }
 assert([...edges.values()].every(([count,balance])=>count===2&&balance===0),`${node.name}: no open bevel edges or inverted neighbours after welding chart splits`);
 if(node.name==='RearOuterCover_RoundedSideReturn'){
  const adjacent=new Map();
  for(const edge of edges.keys()){
   const [a,b]=edge.split(';');
   if(!adjacent.has(a))adjacent.set(a,[]);
   if(!adjacent.has(b))adjacent.set(b,[]);
   adjacent.get(a).push(b);
   adjacent.get(b).push(a);
  }
  const remaining=[adjacent.keys().next().value],visited=new Set(remaining);
  while(remaining.length){
   for(const point of adjacent.get(remaining.pop())){
    if(visited.has(point))continue;
    visited.add(point);
    remaining.push(point);
   }
  }
  assert.equal(visited.size,adjacent.size,'the rear return is one continuous shell');
 }
}
for(const node of doc.nodes.filter(item=>item.name?.endsWith('ExternalAttachmentLoop'))){
 const pos=Read(doc.meshes[node.mesh].primitives[0].attributes.POSITION),turn=new THREE.Quaternion().fromArray(node.rotation),offset=new THREE.Vector3().fromArray(node.translation);
 assert(Math.abs(turn.length()-1)<1e-8&& !node.scale,'display pose is rigid');
 const travel=Math.max(...pos.map(point=>{const before=new THREE.Vector3().fromArray(point);return before.clone().applyQuaternion(turn).add(offset).distanceTo(before);}));
 assert(Math.abs(travel-report.exteriorFinish.ringPresentation[node.name].maxVertexTravelM)<1e-6);
}
assert.deepEqual(report.exteriorFinish.timberFrameRepairs,{MainWood_ContinuousLowerShoulder:52,UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront:9});
const ao=report.exteriorFinish.contactVisibility;
const usage=report.exteriorFinish.usageWear;
assert.equal(usage.tailPlate,D.stockReturn);
assert.deepEqual([...usage.wood].sort(),[...D.wood].sort());
assert.deepEqual(Object.keys(report.exteriorFinish.materialOcclusion.parts).sort(),[...D.wood].sort());
const stockWear=report.exteriorFinish.stockWear;
assert.equal(report.exteriorFinish.version,D.version);
assert.equal(doc.asset.extras.materialMatch,D.version);
assert.deepEqual(Object.keys(stockWear.parts).sort(),[...D.wood].sort());
const stockAtlases=[];
for(const [name,finish] of Object.entries(stockWear.parts)){
 const node=doc.nodes.find(node=>node.name===name);
 const material=doc.materials[doc.meshes[node.mesh].primitives[0].material];
 const pbr=material.pbrMetallicRoughness;
 const film=material.extensions?.KHR_materials_clearcoat?.clearcoatTexture;
 assert.equal(finish.oilFilm,!!film);
 assert(finish.regions>=4&&finish.strokes>=10,name+' has placed handling marks');
 const {matte,polish,fibre,cavity}=finish.coverageAt24;
 assert(matte>.05&&polish>.05&&fibre>.005&&cavity>.004,name+' has visible paint and relief coverage');
 const slots=[pbr.baseColorTexture,pbr.metallicRoughnessTexture,material.normalTexture,...(film?[film]:[])];
 for(const slot of slots)stockAtlases.push(doc.images[doc.textures[slot.index].extensions.EXT_texture_webp.source].name);
}
assert.equal(new Set(stockAtlases).size,11);
assert.deepEqual(stockAtlases.sort(),stockWear.changedAtlases);
const contactNodes=doc.nodes.filter(node=>node.mesh!==undefined&&node.name!==D.trigger);
const fixedAoRoles=new Set(['body','frontSight','rearSight']);
assert.equal(contactNodes.length,43);
assert.deepEqual(ao.parts,contactNodes.map(node=>node.name).sort());
assert.deepEqual(ao.unbaked,[D.trigger]);
for(const [group,names] of Object.entries(ao.groups)){
 assert.deepEqual([...names].sort(),contactNodes.filter(({extras})=>
  (fixedAoRoles.has(extras.hanYangRole)?'fixed':extras.hanYangRole)===group).map(node=>node.name).sort());
}
assert.deepEqual(Object.keys(ao.groups).sort(),['boltBody','cockingPiece','fixed']);
const contactJoints=new Set([
 'ButtCap_LimitedProfileBlend','FrontBand_ContinuousEnvelopeContact','RearBand_ControlledCrown',
 'LowerPlateGuard_FlatSideNarrowReturn','ReceiverOuterCollar','RearOuterCover_RoundedSideReturn',
 'MainWood_ContinuousLowerShoulder','FrontWood_ContinuousOval','UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront',
]);
for(const node of doc.nodes.filter(node=>node.mesh!==undefined)){
 const material=doc.materials[doc.meshes[node.mesh].primitives[0].material],slot=material.occlusionTexture;
 if(node.name===D.trigger){assert(!slot,'the thin double-sided trigger stays on live shading');continue;}
 assert.equal(slot.index,material.pbrMetallicRoughness.metallicRoughnessTexture.index);
 assert.equal(slot.strength,1);
 if(!contactJoints.has(node.name))continue;
 const image=doc.images[doc.textures[slot.index].extensions.EXT_texture_webp.source];
 const {data,info}=await PartImage(image,node.name).raw().toBuffer({resolveWithObject:true});
 const red=(await sharp(data,{raw:{width:info.width,height:info.height,channels:info.channels}}).stats()).channels[0];
 assert(red.min<227&&red.max===255&&red.stdev>1,`${node.name}: the joint is shaded and exposed texels stay clear`);
}
const bandMesh=doc.meshes[doc.nodes.find(node=>node.name==='RearBand_ControlledCrown').mesh].primitives[0];
const bandPbr=doc.materials[bandMesh.material].pbrMetallicRoughness;
const bandPlanes=await Promise.all([bandPbr.baseColorTexture,bandPbr.metallicRoughnessTexture].map(slot=>{
 const image=doc.images[doc.textures[slot.index].extensions.EXT_texture_webp.source];
 return sharp(Payload(image.bufferView)).removeAlpha().raw().toBuffer({resolveWithObject:true});
}));
const bandPositions=Read(bandMesh.attributes.POSITION),bandUvs=Read(bandMesh.attributes.TEXCOORD_0),bandBounds=doc.accessors[bandMesh.attributes.POSITION];
const indicesAccessor=doc.accessors[bandMesh.indices],indicesPayload=Payload(indicesAccessor.bufferView);
const bandIndex=offset=>indicesAccessor.componentType===5125?indicesPayload.readUInt32LE(4*offset):indicesPayload.readUInt16LE(2*offset);
const bandNormals=Read(bandMesh.attributes.NORMAL);
const samples={returnEdge:[],ridge:[],flank:[]};
for(let offset=0;offset<indicesAccessor.count;offset+=3){
 const verts=[bandIndex(offset),bandIndex(offset+1),bandIndex(offset+2)];
 for(const weights of [[.6,.2,.2],[.2,.6,.2],[.2,.2,.6],[.48,.04,.48],[.48,.48,.04],[.04,.48,.48]]){
  const interpolate=(array,axis)=>verts.reduce((sum,vert,index)=>sum+array[vert][axis]*weights[index],0);
  const sidePosition=interpolate(bandPositions,0);
  if(Math.abs(sidePosition)<.55*bandBounds.max[0])continue;
  const section=(bandBounds.max[2]-interpolate(bandPositions,2))/(bandBounds.max[2]-bandBounds.min[2]);
  const height=(interpolate(bandPositions,1)-bandBounds.min[1])/(bandBounds.max[1]-bandBounds.min[1]);
  if(interpolate(bandNormals,0)*sidePosition<=.005||height<.29||height>.69)continue;
  const rim=Math.min(section,1-section);
  const region=rim<.10?'returnEdge':section>.43&&section<.59?'ridge':rim>.16&&rim<.33?'flank':null;
  if(!region)continue;
  const result=bandPlanes.map(({data,info},plane)=>{
   const col=Math.min(info.width-1,Math.max(0,Math.floor(interpolate(bandUvs,0)*info.width)));
   const row=Math.min(info.height-1,Math.max(0,Math.floor(interpolate(bandUvs,1)*info.height)));
   return data[(row*info.width+col)*info.channels+plane];
  });
  samples[region].push(result);
 }
}
function MedianChannel(region,channel){const values=samples[region].map(row=>row[channel]).sort((left,right)=>left-right);assert(values.length>=3,`band ${region} has surface samples`);return values[Math.floor(values.length/2)];}
assert(Math.abs(MedianChannel('ridge',0)-MedianChannel('flank',0))<18,'the raised ridge retains the underlying steel pigment');
assert(MedianChannel('returnEdge',1)+8<MedianChannel('flank',1),'the rolled return is smoother than the aged flank');
for(const name of Object.keys(report.surfaceRepair.sourceSurfaceErrors)){
 const part=report.parts.find(p=>p.part===name);
 assert(part.rebake.uvCoverage>0,name);
 for(const texture of report.texturePayloads.filter(t=>t.name.startsWith(name+'_')))
  assert(texture.islandCoverage>=part.rebake.uvCoverage*.8,`${name}: bake and export use the same UV layer`);
}
const coverBake=report.parts.find(p=>p.part==='RearOuterCover_RoundedSideReturn').rebake;
assert(coverBake.uvCoverage>.5&&coverBake.pxPerMm>=15,'degenerate cover triangles must not collapse the texture atlas into thin strips');
function PartPositions(name){
 const node=doc.nodes.find(n=>n.name===name),matrix=node.matrix?new THREE.Matrix4().fromArray(node.matrix):new THREE.Matrix4().compose(new THREE.Vector3().fromArray(node.translation||[0,0,0]),new THREE.Quaternion().fromArray(node.rotation||[0,0,0,1]),new THREE.Vector3().fromArray(node.scale||[1,1,1]));
 return Read(doc.meshes[node.mesh].primitives[0].attributes.POSITION).map(p=>new THREE.Vector3(...p).applyMatrix4(matrix));
}
const rearSaddle=PartPositions('RearOuterCover_RoundedSideReturn');
const buttNode=doc.nodes.find(node=>node.name.startsWith('ButtCap_'));
const butt=doc.meshes[buttNode.mesh].primitives[0],endPoints=Read(butt.attributes.POSITION);
const capBounds=doc.accessors[butt.attributes.POSITION],widthAcross=capBounds.max[0]-capBounds.min[0];
function SliceDepth(primitive,points,axis,at){
 const indices=doc.accessors[primitive.indices],bytes=Payload(indices.bufferView);
 const vertex=offset=>points[indices.componentType===5125?bytes.readUInt32LE(4*offset):bytes.readUInt16LE(2*offset)];
 let near=Infinity,far=-Infinity;
 for(let face=0;face<indices.count;face+=3)for(let edge=0;edge<3;edge++){
  const a=vertex(face+edge),b=vertex(face+(edge+1)%3),span=b[axis]-a[axis];
  if(Math.abs(span)<1e-10)continue;
  const t=(at-a[axis])/span;
  if(t<0||t>1)continue;
  const depth=THREE.MathUtils.lerp(a[2],b[2],t);
  near=Math.min(near,depth);far=Math.max(far,depth);
 }
 assert(Number.isFinite(near)&&Number.isFinite(far));
 return {near,far};
}
function RearOutlineAt(fraction){
 const across=(capBounds.max[0]+capBounds.min[0]+fraction*widthAcross)*.5;
 return -SliceDepth(butt,endPoints,0,across).far;
}
assert(RearOutlineAt(0)<(RearOutlineAt(-.65)+RearOutlineAt(.65))*.5-.01*widthAcross,'the top-view rear silhouette bows out through the centre');
const heelBounds=new THREE.Box3().setFromPoints(PartPositions(heelName));
const loopBounds=new THREE.Box3().setFromPoints(PartPositions('RearBand_ExternalAttachmentLoop'));
const bandBoundsWorld=new THREE.Box3().setFromPoints(PartPositions('RearBand_ControlledCrown'));
const bandHeight=bandBoundsWorld.max.y-bandBoundsWorld.min.y;
assert(heelBounds.min.y<bandBoundsWorld.min.y-.16*bandHeight&&heelBounds.max.y>bandBoundsWorld.min.y,'solid heel is visible below the rear band and meets its silhouette');
assert(loopBounds.min.y<heelBounds.min.y&&loopBounds.max.y>heelBounds.min.y,'the resting loop overlaps the lower face in side view');
const nose=new THREE.Box3().setFromPoints(PartPositions('FrontWood_ContinuousOval'));
const frontBand=new THREE.Box3().setFromPoints(PartPositions('FrontBand_ContinuousEnvelopeContact'));
const frontBandSize=frontBand.getSize(new THREE.Vector3());
assert(frontBandSize.x/frontBandSize.y>.71&&frontBandSize.x/frontBandSize.y<.78,'the front band has the taller profile visible in the reference photograph');
const bandCentres=[[],[],[]];
for(const point of PartPositions('FrontBand_ContinuousEnvelopeContact')){
 const height=(point.y-frontBand.min.y)/(frontBand.max.y-frontBand.min.y);
 if(height<.05)bandCentres[0].push(point.z);
 else if(height>.35&&height<.65)bandCentres[1].push(point.z);
 else if(height>.95)bandCentres[2].push(point.z);
}
const sectionCentres=bandCentres.map(values=>(Math.min(...values)+Math.max(...values))*.5);
assert(Math.min(sectionCentres[0],sectionCentres[2])-sectionCentres[1]>.0015,'both front-band ends roll back from the central silhouette');
const rearExtent=new THREE.Box3().setFromPoints(PartPositions('RearBand_ControlledCrown')).getSize(new THREE.Vector3());
assert(rearExtent.z/rearExtent.y>.28&&rearExtent.z/rearExtent.y<.31,'the photographed rear band has a slimmer side outline than the front band');
const frontTrim=new THREE.Box3().setFromPoints(PartPositions('FrontSideBoss_LowRoundedExterior'));
assert(frontTrim.min.y<frontBand.min.y&&frontTrim.max.y>frontBand.min.y,'the profile detail meets the lower outline of the front band');
assert(Math.abs(frontTrim.getCenter(new THREE.Vector3()).x)<.001&&frontTrim.min.z>frontBand.min.z&&frontTrim.max.z<frontBand.max.z,'the small trim is centred under the band in the authored display pose');
const bandVertices=Read(frontBandPrimitive.attributes.POSITION);
for(let i=1;i<32;i++){
 const level=THREE.MathUtils.lerp(nose.min.y,nose.max.y,i/32);
 assert(SliceDepth(forePrimitive,forePos,1,level).near>=SliceDepth(frontBandPrimitive,bandVertices,1,level).near-1e-6,'timber stays within the visible outer curve at each sampled height');
}
assert(Math.abs(nose.min.z-frontBand.min.z)<.002,'front wood visually fills the band instead of stopping behind it');

function SeamSurface(name){
 const node=doc.nodes.find(item=>item.name===name);
 const primitive=doc.meshes[node.mesh].primitives[0],indices=doc.accessors[primitive.indices];
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(Read(primitive.attributes.POSITION).flat(),3));
 const bytes=Payload(indices.bufferView),width=indices.componentType===5125?4:2;
 geometry.setIndex(Array.from({length:indices.count},(_,i)=>bytes.readUIntLE((indices.byteOffset||0)+i*width,width)));
 return new THREE.Mesh(geometry,foreMesh.material);
}

function CheckBandSeating(band,wood,depths,section,curvedLip=false){
 const ray=new THREE.Raycaster();
 let pairedSamples=0;
 for(const depth of depths){
  for(let i=0;i<72;i++){
   const angle=(i+.5)*Math.PI/36;
   const outward=new THREE.Vector3(Math.cos(angle),Math.sin(angle),0);
   ray.set(new THREE.Vector3(0,.027,depth).addScaledVector(outward,.05),outward.clone().negate());
   const steel=ray.intersectObject(band,false)[0];
   const timber=ray.intersectObjects(wood,false)[0];
   if(curvedLip&&(!steel||!timber||steel.distance>=.05||steel.face.normal.dot(outward)<.25))continue;
   assert(steel&&timber,`${section}: each sampled cross-section meets both surfaces`);
   pairedSamples++;
   assert(timber.distance>steel.distance+.00005,`${section}: timber intersects the exposed face at ${angle}`);
  }
 }
 assert(pairedSamples>100,`${section}: the sweep samples the exposed steel over timber`);
}

// Side-on projections miss a low shoulder slipping through the band.
const frontSeam=SeamSurface('FrontBand_ContinuousEnvelopeContact');
const rearSeam=SeamSurface('RearBand_ControlledCrown');
const lowerTimber=SeamSurface('MainWood_ContinuousLowerShoulder');
const upperTimber=SeamSurface('UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront');
CheckBandSeating(frontSeam,[foreMesh],Array.from({length:17},(_,i)=>-.9073+i*.00094),'front band');
const frontDepths=Array.from({length:17},(_,i)=>THREE.MathUtils.lerp(frontBand.max.z-.0023,frontBand.max.z-.0001,i/16));
CheckBandSeating(frontSeam,[foreMesh],frontDepths,'bowed rear lip of the front band',true);
CheckBandSeating(rearSeam,[foreMesh],[-.5905,-.5900],'fore-end under the rear band');
CheckBandSeating(rearSeam,[lowerTimber,upperTimber],[-.5803,-.5797],'stock under the rear band');
const woodJoint=new THREE.Raycaster();
for(const side of [-1,1]){
 const stockFlank=Array.from({length:17},(_,i)=>{
  woodJoint.set(new THREE.Vector3(side,.031,-.282+i*.0005),new THREE.Vector3(-side,0,0));
  const hit=woodJoint.intersectObject(lowerTimber,false)[0];
  assert(hit,'the timber shoulder is present across the joint');
  return hit.distance;
 });
 assert(stockFlank.slice(1).every((x,i)=>Math.abs(x-stockFlank[i])<.00014),'the stock flank is continuous through the former ledge');
}

for(const side of [-1,1]) for(const depth of [-.2745,-.273,-.271,-.269,-.267,-.26665]){
 for(const height of [.034,.036,.038,.040]){
  woodJoint.set(new THREE.Vector3(side,height,depth),new THREE.Vector3(-side,0,0));
  const stock=woodJoint.intersectObject(lowerTimber,false)[0];
  const handguard=woodJoint.intersectObject(upperTimber,false)[0];
  assert(stock&&handguard&&handguard.distance>stock.distance+.00003,'the handguard heel stays below the stock flank on both sides');
 }
}
assert.equal(report.exteriorFinish.rearBandRibTriangles,indicesAccessor.count/3);
const ribProbe=new THREE.Raycaster();
const ribRadii=(side)=>{
 const direction=new THREE.Vector3(-side,0,0);
 return [.25,.51,.75].map(fraction=>{
  const depth=THREE.MathUtils.lerp(bandBounds.min[2],bandBounds.max[2],fraction);
  ribProbe.set(new THREE.Vector3(side,.026,depth),direction);
  const hit=ribProbe.intersectObject(rearSeam,false)[0];
  assert(hit,'rear strap is present at each section');
  return Math.abs(hit.point.x);
 });
};
for(const side of [-1,1]){
 const [front,crest,rear]=ribRadii(side);
 assert(crest>Math.max(front,rear)+.00027,'the rear-band ridge is present on both sides in the mesh');
}
const fitted=report.exteriorFinish.fitCleanup;
assert.deepEqual(Object.keys(fitted.parts).sort(),[D.stockReturn,...D.wood.filter(name=>name.startsWith('UpperWood_'))].sort());
assert.equal(Object.keys(fitted.contactMaps).length,5,'contact AO covers both fitted joints');
const finalTail=SeamSurface(D.stockReturn);
const finalCollar=SeamSurface('ReceiverOuterCollar');
const finalSeat=SeamSurface('Sight_ShallowRoundSeat');
const fitRay=new THREE.Raycaster();
let joinSamples=0;
for(const side of [-1,1]){
 for(const z of [-.141,-.139,-.137,-.134,-.130,-.126,-.123,-.121,-.12015]){
  for(const height of [.032,.035,.037,.0385,.040,.0415,.0422,.0431,.0438,.0465,.0487]){
   fitRay.set(new THREE.Vector3(side,height,z),new THREE.Vector3(-side,0,0));
   const tail=fitRay.intersectObject(finalTail,false)[0],collar=fitRay.intersectObject(finalCollar,false)[0];
   if(!tail||!collar||side*tail.point.x<=0||side*collar.point.x<=0)continue;
   joinSamples++;
   assert(collar.distance<tail.distance+.000007,'the leading steel return sits beneath the receiver at the overlap');
  }
 }
 for(const z of [-.0753,-.075,-.0744]){
  fitRay.set(new THREE.Vector3(side*.01168,1,z),new THREE.Vector3(0,-1,0));
  const lip=fitRay.intersectObject(finalTail,false),wood=fitRay.intersectObject(lowerTimber,false)[0];
  assert(lip.length>=2&&wood&&lip.at(-1).distance>wood.distance+.0006
    &&lip[0].distance>wood.distance-.00150,'the lower lip seats in the wood with a narrow visible reveal');
 }
}
assert(joinSamples>=22,'the rays sample the fitted overlap where both near-side surfaces exist');
for(const [height,z] of [[.0385,-.111],[.039,-.1045],[.0392,-.098],[.0375,-.092]]){
 fitRay.set(new THREE.Vector3(-1,height,z),new THREE.Vector3(1,0,0));
 const relief=fitRay.intersectObject(finalTail,false)[0],wood=fitRay.intersectObject(lowerTimber,false)[0];
 assert(relief&&wood&&relief.distance+.00065<wood.distance,
   'the photographed opposite relief stands clear of its wood inlet');
}
const seatBounds=new THREE.Box3().setFromPoints(PartPositions('Sight_ShallowRoundSeat'));
for(const z of [seatBounds.min.z-.00032,seatBounds.max.z+.00036]){
 for(const x of [-.0012,0,.0012]){
  fitRay.set(new THREE.Vector3(x,1,z),new THREE.Vector3(0,-1,0));
  const wood=fitRay.intersectObject(upperTimber,false)[0];
  assert(wood&&wood.point.y>seatBounds.max.y+.00015,'the wooden crown meets both rounded ends of the seat');
 }
}
for(const section of [.17,.36,.64,.83])for(const x of [-.005,0,.005]){
 const z=THREE.MathUtils.lerp(seatBounds.min.z,seatBounds.max.z,section);
 fitRay.set(new THREE.Vector3(x,1,z),new THREE.Vector3(0,-1,0));
 const steel=fitRay.intersectObject(finalSeat,false)[0],wood=fitRay.intersectObject(upperTimber,false)[0];
 assert(steel&&wood&&steel.distance<wood.distance,'the fitted seat remains exposed above the wood');
}
const cap=PartPositions('RearSmallCover'),capBox=new THREE.Box3().setFromPoints(cap),capSize=capBox.getSize(new THREE.Vector3());
assert(capSize.x>.015&&capSize.y>.015,'rear disc has a complete circular silhouette');
const saddleBounds=new THREE.Box3().setFromPoints(rearSaddle);
const aftCheeks=rearSaddle.filter(point=>point.z>capBox.min.z);
assert(aftCheeks.every(point=>point.y<capBox.max.y+.0002),'the rear cheek returns fall below the cap crown');
const tailCentre=capBox.getCenter(new THREE.Vector3());
const capFaceAxisY=.04194;
assert(saddleBounds.max.z>capBox.max.z+.001
 && rearSaddle.filter(p=>p.z>capBox.max.z).every(p=>p.y<tailCentre.y-.004),
 'the tapered tail stays low against the stock behind the cap');
assert(rearSaddle.some(p=>Math.abs(p.x)<.0002&&p.y<capBox.min.y&&p.z<capBox.min.z),
 'there is a continuous lower return below the cap');
const outerDisks=PartPositions('MiddleSideDisk'),innerDisks=PartPositions('SideWoodButton');
for(const side of [-1,1]){
 const depth=outerDisks.map(p=>side*p.x);
 const inset=innerDisks.filter(p=>p.x*side>0).map(p=>p.x*side);
 assert(Math.min(...inset)<Math.max(...depth)&&Math.max(...inset)>Math.max(...depth),
    'the raised round center sits against its outer disk on both sides');
}
const wing=SeamSurface('RearTab'),rearBody=SeamSurface('RearCockingExterior');
const rolledStrip=SeamSurface('RearTopExternalLever'),rearDisc=SeamSurface('RearSmallCover');
function Down(section,x,z){
 fitRay.set(new THREE.Vector3(x,1,z),new THREE.Vector3(0,-1,0));
 return fitRay.intersectObject(section,false).map(hit=>hit.point.y);
}
for(const x of [-.001,0,.0008])for(const z of [-.0704,-.0694]){
 const tab=Down(wing,x,z),body=Down(rearBody,x,z);
 assert(tab.length>=2&&body.length>=2,'both rear pieces span the joint');
 assert(tab.at(-1)<body[0]-.00040&&tab[0]>body[0]+.00085,
   'the wing root seats in the tail housing and leaves the visible shoulder');
}
for(const [x,z] of [[-.0169,-.0623],[-.0153,-.0621],[-.0136,-.0622]]){
 const tab=Down(wing,x,z);
 assert(tab.length>=2&&tab[0]-tab.at(-1)>.0009&&tab[0]-tab.at(-1)<.0019,
   'the turned paddle keeps a thin, solid edge');
 assert([rearBody,rearDisc,finalTail].every(section=>Down(section,x,z).length===0),
   'the free paddle retains daylight beneath the tip');
}
// Rays in the registered game review view distinguish the cupped face from its
// nearer folded edge even where the two outlines coincide in projection.
const reviewRight=new THREE.Vector3(4837,381,-7160).normalize();
const reviewUp=new THREE.Vector3(-3023,7940,-1619).normalize();
const towardCamera=reviewRight.clone().cross(reviewUp).normalize();
function WingViewDistance(x,y){
 const origin=new THREE.Vector3(0,capFaceAxisY,-.0548)
   .addScaledVector(reviewRight,(x-78.782)/8649.266)
   .addScaledVector(reviewUp,(370.316-y)/8649.266).add(towardCamera);
 fitRay.set(origin,towardCamera.clone().negate());
 const hit=fitRay.intersectObject(wing,false)[0];
 assert(hit,'the photo sample lies on the wing');
 return hit.distance;
}
assert(WingViewDistance(91,252)-WingViewDistance(88,286)>.004,
 'the visible folded edge lies forward of the face in the photo view');
const railBounds=new THREE.Box3().setFromPoints(PartPositions('RearTopExternalLever'));
assert(railBounds.min.z>-.115&&railBounds.max.z>-.073,'the short crown ends at the raised seat');
const railCrown=Down(rolledStrip,0,-.097)[0];
for(const x of [-.0021,.0021]){
 assert(railCrown>Down(rolledStrip,x,-.097)[0]+.00075,'the rail has a rolled crown across its width');
}
function DiscRadius(z){
 fitRay.set(new THREE.Vector3(1,capFaceAxisY,z),new THREE.Vector3(-1,0,0));
 return fitRay.intersectObject(rearDisc,false)[0]?.point.x;
}
assert(DiscRadius(-.0555)>DiscRadius(-.0607)+.002
 &&DiscRadius(-.069)>DiscRadius(-.0607)+.001,'the disc rim and forward shoulder bound a narrowed neck');
assert(capBox.min.y<capFaceAxisY-capSize.x*.5-.001,'the lower cap index reaches past the round rim');
for(const z of [-.106,-.095,-.088]){
 const cheek=Down(finalTail,.0115,z)[0],wood=Down(lowerTimber,.0115,z)[0];
 const far=Down(finalTail,-.0115,z)[0],farWood=Down(lowerTimber,-.0115,z)[0];
 assert(cheek>wood+.006&&far>farWood+.002&&cheek>far+.0035,
   'raised near cheek and lower far return sit at the photographed relative heights');
}
for(const [x,z] of [[.00685,-.060],[.0084,-.064],[.0084,-.068],[.0084,-.072]]){
 const lip=Down(finalTail,x,z),wood=Down(lowerTimber,x,z);
 assert(lip.length>=2&&wood.length>=2&&lip.at(-1)<wood[0]&&lip[0]>wood[0]+.00015,
   'the lower steel rim is visible and seated along the wrist');
}
for(const z of [-.05445,-.052,-.048,-.044,-.041,-.0395]){
 for(const x of [-.0008,0,.0008]){
  const steel=Down(finalTail,x,z),wood=Down(lowerTimber,x,z);
  assert(steel.length>=2&&wood.length>=2&&steel[0]>wood[0]+.00009,
    'the exposed tail return has an uninterrupted seat behind the cap');
 }
}
for(const x of [-.0016,.0016]){
 assert(Down(finalTail,x,-.044)[0]>Down(lowerTimber,x,-.044)[0]+.00015,
   'the sides of the return are exposed halfway along its run');
 assert(Down(finalTail,x,-.0395)[0]<Down(lowerTimber,x,-.0395)[0]-.00006,
   'the sides taper into the inlet before the centre of the rounded end');
}
for(const x of [-.0008,0,.0008]){
 assert(Down(finalTail,x,-.0363)[0]<Down(lowerTimber,x,-.0363)[0]-.00013,
   'the hidden end of the cover remains under the wood');
}
for(const mesh of [frontSeam,rearSeam,lowerTimber,upperTimber,foreMesh,finalTail,finalCollar,finalSeat,
 wing,rearBody,rolledStrip,rearDisc])mesh.geometry.dispose();
foreMesh.material.dispose();
assert.equal(report.parts.find(p=>p.part==='HandleSphere').gameTriangles,2208,'bolt knob silhouette uses the refined surface');
for(const name of ['RearOuterCover_RoundedSideReturn','HandleSphere','RearSmallCover','RearBand_ControlledCrown','FrontBand_ContinuousEnvelopeContact','LowerPlateGuard_FlatSideNarrowReturn']){
 const node=doc.nodes.find(n=>n.name===name),primitive=doc.meshes[node.mesh].primitives[0],material=doc.materials[primitive.material];
 const texture=doc.textures[material.pbrMetallicRoughness.metallicRoughnessTexture.index];
 const image=doc.images[texture.extensions?.EXT_texture_webp?.source??texture.source];
 const {data,info}=await PartImage(image,name).removeAlpha().raw().toBuffer({resolveWithObject:true});
 let sum=0,squared=0;for(let index=1;index<data.length;index+=info.channels){const value=data[index]/255;sum+=value;squared+=value*value;}
 const count=info.width*info.height,mean=sum/count,deviation=Math.sqrt(Math.max(0,squared/count-mean*mean));
 if(name==='RearBand_ControlledCrown'||name==='FrontBand_ContinuousEnvelopeContact'){
  let polished=0,satin=0;for(let index=1;index<data.length;index+=info.channels){polished+=data[index]<116;satin+=data[index]>137;}
  assert(polished/count>.025&&satin/count>.12&&mean>.45&&mean<.67&&deviation>.045,`${name}: polished rim and satin body must both survive the bake`);
 }else assert(mean>.4&&mean<.75&&deviation>.015&&deviation<.2,`${name}: aged steel retains spatially varying roughness`);
 let brightSteel=0,maskCount=0;
 for(let index=2;index<data.length;index+=info.channels){if(data[index]>204)brightSteel++;maskCount++;}
 assert(brightSteel/maskCount>.5,`${name}: most exposed steel retains a metallic response`);
}
assert.equal(report.parts.find(p=>p.part==='MainWood_ContinuousLowerShoulder').gameTriangles,32211+refinedTriangles.MainWood_ContinuousLowerShoulder+flank.woodStitchTrianglesAdded-flank.woodFlatTrianglesRemoved,'stitched timber with the reviewed flat UV charts retriangulated');
assert.equal(report.parts.find(p=>p.part==='UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront').gameTriangles,12107);
assert(report.surfaceRepair.band.maximumDisplacementMm>1&&report.surfaceRepair.band.maximumDisplacementMm<22,'the band is deliberately fitted to the timber profile');
const bandNode=doc.nodes.find(n=>n.name==='RearBand_ControlledCrown');
assert(!bandNode.matrix&&!bandNode.translation&&!bandNode.rotation&&!bandNode.scale,'band geometry is in the shared rifle frame');
const bandPoints=Read(doc.meshes[bandNode.mesh].primitives[0].attributes.POSITION);
const frontCrown=bandPoints.filter(([x,y,z])=>Math.abs(x)<.002&&-z>.5905);
const upperCrown=frontCrown.filter(p=>p[1]>.03857);
assert(upperCrown.length>0,'the band encloses the barrel crown');
const barrelNode=doc.nodes.find(n=>n.name==='LongOuterSteel_TrueRound'),barrelPrimitive=doc.meshes[barrelNode.mesh].primitives[0];
const barrelIndices=doc.accessors[barrelPrimitive.indices],barrelView=doc.bufferViews[barrelIndices.bufferView];
const indexBytes={5123:2,5125:4}[barrelIndices.componentType];assert(indexBytes);
const barrelGeometry=new THREE.BufferGeometry();
barrelGeometry.setAttribute('position',new THREE.Float32BufferAttribute(Read(barrelPrimitive.attributes.POSITION).flat(),3));
barrelGeometry.setIndex(Array.from({length:barrelIndices.count},(_,i)=>bin.readUIntLE((barrelView.byteOffset||0)+(barrelIndices.byteOffset||0)+i*indexBytes,indexBytes)));
const barrelMaterial=new THREE.MeshBasicMaterial({side:THREE.DoubleSide}),barrelMesh=new THREE.Mesh(barrelGeometry,barrelMaterial);
for(const point of upperCrown){
 const position=new THREE.Vector3(...point),axis=new THREE.Vector3(0,.03857,point[2]),outward=position.clone().sub(axis).normalize();
 const ray=new THREE.Raycaster(axis.clone().addScaledVector(outward,.04),outward.clone().negate());
 const hit=ray.intersectObject(barrelMesh,false)[0];assert(hit,'barrel surface is sampled at the band');
 assert(position.clone().sub(hit.point).dot(outward)>5e-6,'the fitted band clears the actual tapered barrel');
}
barrelGeometry.dispose();barrelMaterial.dispose();
// Read the real two inlet meshes in glTF coordinates, including every vertex near the bolt.
for(const name of ['MainWood_ContinuousLowerShoulder','ReceiverOuterCollar']){
 const node=doc.nodes.find(n=>n.name===name),primitive=doc.meshes[node.mesh].primitives[0];
 const inlet=Read(primitive.attributes.POSITION).filter(([x,y,z])=>-z>.131&&-z<.231&&y>=.024&&Math.abs(x)>.006);
 assert(inlet.length>0,name);
 assert(inlet.every(([x,y])=>Math.hypot(x,y-.04194)>=.00935-1e-6),`${name}: inlet clears the 8.69 mm bolt radius`);
}
// A no-effects material must still decode the folded packed metalness channel.
const library=new MaterialLibrary(null),orm=new THREE.Texture(),mat=new THREE.MeshStandardMaterial({roughnessMap:orm,metalnessMap:orm});
library.ConfigureExternalPbr(mat);assert.equal(mat.metalnessMap,null);
assert(PatchesOf(mat).some(p=>String(p.key).includes('orm')),'folded ORM must keep its shader patch without post effects');
assert(!D.wood.includes('SideWoodButton'),'source ORM defines the side button as metal');
// Island texels are the delivered bytes (or, for the 18 rebaked parts, the raw rebake); only texels outside the islands are filled.
assert(report.texturePayloads.every(t=>/^[0-9a-f]{64}$/.test(t.sourceSha256)&&t.sourceSha256!==t.sha256&&t.islandCoverage>0));
// Base colour (2026-11-03): only the material colour multiplier changes; roughness, metalness and texture bytes stay authored.
const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({metalness:1,roughness:1,map:new THREE.Texture(),roughnessMap:orm,metalnessMap:orm}));
mesh.name='ReceiverOuterCollar';const scene=new THREE.Group();scene.add(mesh);
const asset={gltf:{scene},materials:new Map()};library.anisotropy=16;ConfigureHanYang173R(asset,library);ConfigureHanYang173R(asset,library);
assert.deepEqual([mesh.material.color.toArray(),mesh.material.roughness,mesh.material.metalness],[HanYang173RBaseGain('ReceiverOuterCollar'),1,1]);
{
  const C=D.baseCandidate,g=D.exposureGain;
  // Every metal part is listed; each gain stays within [exposureGain, exposureGain*maxGain] and keeps the authored order.
  const metal=Object.keys(C.partBaseY);assert.equal(metal.length+D.wood.length,44);
  const after=metal.map(p=>[C.partBaseY[p],C.partBaseY[p]*HanYang173RBaseGain(p)[0]]).sort((a,b)=>a[0]-b[0]);
  for(let i=1;i<after.length;i++)assert(after[i][1]>=after[i-1][1]-1e-9,'steel calibration must keep the part order');
  for(const p of metal){const k=HanYang173RBaseGain(p)[0]/g;assert(k>=1&&k<=C.steel.maxGain+1e-9,p);}
  assert(Math.abs(HanYang173RBaseGain('HandleSphere')[0]-g)<1e-9,'parts already above the target stay as authored');
  assert(C.partBaseY.ReceiverOuterCollar*HanYang173RBaseGain('ReceiverOuterCollar')[0]>0.15,'large receiver steel reaches the blued-steel range');
  // Wood: one shared per-channel multiplier, less orange than the source scan (blue lifted most).
  for(const p of D.wood)assert.deepEqual(HanYang173RBaseGain(p),C.wood);
  assert(C.wood[2]>C.wood[1]&&C.wood[1]>C.wood[0]&&C.wood[0]>g*2);
  // `authored` keeps the retired single gain as the comparison reference.
  assert.deepEqual(HanYang173RBaseGain('ReceiverOuterCollar','authored'),[g,g,g]);
}
assert.equal(mesh.material.map.anisotropy,16);assert.equal(mesh.material.roughnessMap.anisotropy,16);
assert(PatchesOf(mesh.material).some(p=>String(p.key).includes('orm')));
assert(!PatchesOf(mesh.material).some(p=>/hanYang/.test(String(p.key))),'retired reflectance clamp must not return');
// The portable GLB works with a plain glTF loader and the calibrated and legacy game modes.
const handle=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());
handle.name='HandleSphere';const stockMaterial=new THREE.MeshPhysicalMaterial();
stockMaterial.map=new THREE.Texture();stockMaterial.clearcoatMap=new THREE.Texture();
const authoredStockSpecular=stockMaterialEntry.extensions.KHR_materials_specular.specularFactor;
stockMaterial.specularIntensity=authoredStockSpecular;
const stockMesh=new THREE.Mesh(new THREE.BoxGeometry(),stockMaterial);stockMesh.name='MainWood_ContinuousLowerShoulder';
const nativeScene=new THREE.Group();nativeScene.add(handle,stockMesh);
const portable={gltf:{scene:nativeScene,asset:doc.asset},materials:new Map()};
ConfigureHanYang173R(portable,library);
for(const part of [handle,stockMesh]){
 assert.deepEqual(part.material.color.toArray(),HanYang173RBaseGain(part.name,'candidate',true));
 assert.equal(part.material.userData.externalMaterialClass,'authored');
 assert.equal(part.material.userData.materialShadingSurface.skin,false);
 const oldGain=HanYang173RBaseGain(part.name,'candidate'),legacy=HanYang173RBaseGain(part.name,'authored',true);
 assert(legacy.every((v,i)=>Math.abs(v*oldGain[i]-D.exposureGain)<1e-10));
}
assert.equal(stockMesh.material.specularIntensity,authoredStockSpecular);
assert.deepEqual(stockMesh.material.color.toArray(),[2.4,2.4,2.4],'calibrated walnut receives neutral linear gain');
assert.equal(stockMesh.material.clearcoatMap.anisotropy,16);
ConfigureHanYang173R(portable,null,4);
assert.equal(stockMesh.material.clearcoatMap.anisotropy,4,'inspection paths also filter the oil mask');
for(const part of [handle,stockMesh]){part.geometry.dispose();part.material.dispose();}
stockMaterial.map.dispose();stockMaterial.clearcoatMap.dispose();
// A triangle wound against its authored normals is re-wound; a consistent one is untouched.
const tri=new THREE.BufferGeometry();tri.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0,0,0,0,0,1,0,1,0,0],3));
tri.setAttribute('normal',new THREE.Float32BufferAttribute(Array(6).fill([0,0,1]).flat(),3));tri.setIndex([0,1,2,3,4,5]);
RepairHanYangWinding(tri);assert.deepEqual(Array.from(tri.index.array),[0,1,2,3,5,4]);
mesh.geometry.dispose();mesh.material.dispose();
console.log(`ok HanYang173R: ${triangles} triangles, ${vertices} vertices, 44 parts in 13 render batches, 41 maps, aligned UVs, finite tangent frames and ORM decoding`);
