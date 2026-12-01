import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import {TYPE38_511 as D} from './Data_Type38_511.mjs';
import {WEAPON_MESH_BY_ID} from './Data_Meshes.mjs';
const vendor=new URL('./vendor/three/',import.meta.url);
const hooks=registerHooks({resolve(id,context,next){if(id==='three')return {url:new URL('build/three.module.js',vendor).href,shortCircuit:true};return next(id,context);},load(url,context,next){if(url.startsWith(vendor.href)&&url.endsWith('.js'))return {format:'module',source:fs.readFileSync(new URL(url),'utf8'),shortCircuit:true};return next(url,context);}});
const THREE=await import('three');
const {GLTFLoader}=await import('./vendor/three/examples/jsm/loaders/GLTFLoader.js');
const {InstantiateType38_511,ConfigureType38_511}=await import('./Script_Type38_511.mjs');
const {MaterialLibrary}=await import('./Script_Materials.mjs');
hooks.deregister();
const bytes=fs.readFileSync(new URL('./Model/Type38_511/Model_Type38_511.glb',import.meta.url));
const contract=JSON.parse(fs.readFileSync(new URL('./Model/Type38_511/Data_Type38_511.json',import.meta.url),'utf8'));
const n=bytes.readUInt32LE(12),doc=JSON.parse(bytes.subarray(20,20+n)),bin=bytes.subarray(28+n);
assert.equal(bytes.readUInt32LE(0),0x46546c67);assert.equal(bytes.readUInt32LE(8),bytes.length);
assert.equal(createHash('sha256').update(bytes).digest('hex'),D.sourceSha256);
assert.equal(contract.runtimeSha256,D.sourceSha256);
assert.equal(contract.approvedReductionTriangles,69454);assert.equal(contract.triangles,D.triangles);
assert.equal(WEAPON_MESH_BY_ID.Type38,'Type38_511');
assert.equal(doc.meshes.length,D.renderMeshes);assert.equal(doc.meshes.length,contract.renderMeshes);
assert.equal(doc.images.length,contract.images);assert.equal(doc.images.length,contract.imagePayloads.length);
assert(D.renderMeshes<D.parts,'the game GLB must contain fewer rendering meshes than source parts');
const aoImages=new Set();
for(const material of doc.materials){
 const orm=material.pbrMetallicRoughness.metallicRoughnessTexture;
 assert.deepEqual(material.occlusionTexture,{...orm,strength:1},'AO must share the ORM texture and UVs');
 aoImages.add(doc.textures[orm.index].source);
}
assert.equal(contract.ambientOcclusion.materials,doc.materials.length);
assert.equal(contract.ambientOcclusion.channel,'R');
assert.deepEqual(contract.ambientOcclusion.images,[...aoImages].sort((a,b)=>a-b));
const woodAoImages=D.wood.map(part=>{
 const node=doc.nodes.find(item=>item.extras.SourceObject===part);
 const material=doc.materials[doc.meshes[node.mesh].primitives[0].material];
 return doc.textures[material.occlusionTexture.index].source;
});
assert.deepEqual(contract.ambientOcclusion.woodCavityImages,woodAoImages.sort((a,b)=>a-b));
const edgeFinish=contract.edgeHighlights;
assert(edgeFinish.ormImages.length>12&&edgeFinish.ormImages.every(index=>aoImages.has(index)));
const woodCoatImages=D.wood.map(part=>{
 const node=doc.nodes.find(item=>item.extras.SourceObject===part);
 const coat=doc.materials[doc.meshes[node.mesh].primitives[0].material].extensions.KHR_materials_clearcoat;
 assert.equal(coat.clearcoatTexture.index,coat.clearcoatRoughnessTexture.index);
 return doc.textures[coat.clearcoatTexture.index].source;
});
assert.deepEqual(edgeFinish.clearcoatImages,woodCoatImages.sort((a,b)=>a-b));
const rear=contract.rearContact;
assert(rear.samples>=128&&rear.atlasLimit>=1536,'rear contact bake must use dense sampling');
assert(rear.images.every(index=>aoImages.has(index))&&rear.images.length>=8);
const normalImages=new Set(doc.materials.flatMap(mat=>mat.normalTexture?[doc.textures[mat.normalTexture.index].source]:[]));
assert(rear.normalImages.length>=3&&rear.normalImages.every(index=>normalImages.has(index)));
assert([...D.bolt,...D.dustCover,'T38_433E_VisibleSideBlockRimInset',D.wood[0]].every(part=>rear.parts.includes(part)));
const seat = contract.stockSeat;
assert(seat.edgeSamples>=400&&seat.seatedEdgeSamples>=seat.edgeSamples*.98);
assert(seat.visibleFaceSamples>50000&&seat.coveredFaceSamples===0);
assert.equal(seat.aoImages.length,2);
assert(seat.aoImages.every(index=>aoImages.has(index)));
const wear=contract.serviceWear;
assert([...D.wood,...D.dustCover,'Exterior_SeatedTang05','T38_440D2_IndependentVisibleRecess']
 .every(part=>wear.parts.includes(part)));
assert(wear.images.length>=10&&wear.images.every(index=>doc.images[index]));
assert(wear.contactImages.every(index=>aoImages.has(index)));
assert(wear.diskOutlineRatio>1.035&&wear.diskOutlineRatio<1.135);
const compactTail=contract.compactTail;
assert(compactTail.diskClearanceSamples>75_000);
assert(compactTail.contactImages.length>=5&&compactTail.contactImages.every(index=>aoImages.has(index)));
assert(compactTail.stackToFace>.59&&compactTail.stackToFace<.66);
const album=contract.albumExterior;
assert(album.contactImages.length>=5&&album.contactImages.every(index=>aoImages.has(index)));
assert(album.images.length>=12&&album.images.every(index=>doc.images[index]));
const photo=contract.photoFinish;
assert(photo.lobeReach>1.16&&photo.lobeReach<1.25&&photo.diskClearanceSamples>80_000);
assert(photo.contactImages.length>=5&&photo.contactImages.every(index=>aoImages.has(index)));
assert(photo.images.length>=19&&photo.images.every(index=>doc.images[index]));
assert(Object.values(photo.rounded).length===7&&Object.values(photo.rounded).every(count=>count>5));
const detail=contract.specimenDetails;
assert(detail.images.length>=26&&detail.images.every(index=>doc.images[index]));
const contrast=contract.specimenContrast;
assert(contrast.images.length>=10&&contrast.images.every(index=>doc.images[index]));
const fit=contract.referenceFit;
assert(fit.images.length>=12&&fit.images.every(index=>doc.images[index]));
assert(fit.diskClearanceSamples>80_000);
assert.equal(fit.bow.photo.length,9);
assert(fit.bow.openingVertices>240);
const profileError=values=>values.reduce((sum,value,index)=>sum+Math.abs(value-fit.bow.photo[index]),0);
assert(profileError(fit.bow.after)<.45*profileError(fit.bow.before),
 'the guard exterior must follow both historical side profiles through the middle and lower arc');
assert(detail.diskClearanceSamples>80_000);
for(const part of ['Exterior_Guard02','T38_460G_WoodGroove_VisualCandidate','T38_433E_VisibleSideBlockRimInset']){
 assert(detail.contours[part]>100,`visible contour needs photo refinement: ${part}`);
}
const atlasParts=['T38_430B_ContinuousLowerFacing_VisualOnly','T38_340_VisibleStaticSkin_Nonfunctional','T38_349_OpaqueExteriorWeb_VisualOnly'];
const insetPrimitives=atlasParts.map(part=>doc.meshes[doc.nodes.find(node=>node.extras?.SourceObject===part||
 node.extras?.SourceRanges?.some(section=>section.part===part)).mesh].primitives[0]);
const atlasMaterial=doc.materials[insetPrimitives[0].material].pbrMetallicRoughness;
for(const primitive of insetPrimitives.slice(1)){
 const material=doc.materials[primitive.material].pbrMetallicRoughness;
 const uv=doc.accessors[primitive.attributes.TEXCOORD_0];
 assert.equal(uv.count,doc.accessors[primitive.attributes.POSITION].count);
 assert(uv.min[0]>.26&&uv.max[0]<.95&&uv.min[1]>.10&&uv.max[1]<.36,'inset UVs must stay inside the padded steel chart');
 assert.deepEqual(material.baseColorTexture,atlasMaterial.baseColorTexture);
 assert.deepEqual(material.metallicRoughnessTexture,atlasMaterial.metallicRoughnessTexture);
}
assert.equal(doc.meshes.flatMap(mesh=>mesh.primitives).reduce((sum,p)=>sum+doc.accessors[p.indices].count/3,0),D.triangles);
assert(!doc.animations?.length&&!doc.skins?.length);
for(const [index,image]of doc.images.entries()){assert.equal(image.uri,undefined);const v=doc.bufferViews[image.bufferView],raw=bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength),expected=contract.imagePayloads[index];assert.equal(expected.index,index);assert.equal(expected.name,image.name);assert.equal(createHash('sha256').update(raw).digest('hex'),expected.sha256);}
assert.equal(contract.adaptation.notchWidthM,.0045);assert.equal(contract.adaptation.runtimeTriangles-contract.adaptation.sourceTriangles,132);
// Node has no image decoder: retain the complete real geometry and strip only
// texture references for the factory/ownership and physical notch checks.
const clean=structuredClone(doc);delete clean.images;delete clean.textures;delete clean.samplers;
for(const material of clean.materials){for(const key of ['normalTexture','occlusionTexture','emissiveTexture'])delete material[key];delete material.extensions;delete material.pbrMetallicRoughness.baseColorTexture;delete material.pbrMetallicRoughness.metallicRoughnessTexture;}
delete clean.extensionsRequired;delete clean.extensionsUsed;
let j=Buffer.from(JSON.stringify(clean));j=Buffer.concat([j,Buffer.alloc((-j.length)&3,32)]);
const header=Buffer.alloc(20);header.writeUInt32LE(0x46546c67);header.writeUInt32LE(2,4);header.writeUInt32LE(28+j.length+bin.length,8);header.writeUInt32LE(j.length,12);header.writeUInt32LE(0x4e4f534a,16);
const binHeader=Buffer.alloc(8);binHeader.writeUInt32LE(bin.length);binHeader.writeUInt32LE(0x004e4942,4);
const stripped=Buffer.concat([header,j,binHeader,bin]);
const gltf=await new GLTFLoader().parseAsync(stripped.buffer.slice(stripped.byteOffset,stripped.byteOffset+stripped.byteLength),'');
const lodBytes=fs.readFileSync(new URL('./Model/Type38_511/Model_Type38_511NpcLod.glb',import.meta.url));
const lodContract=JSON.parse(fs.readFileSync(new URL('./Model/Type38_511/Data_Type38NpcLod.json',import.meta.url),'utf8'));
assert.equal(createHash('sha256').update(lodBytes).digest('hex'),lodContract.sha256);
assert.equal(lodContract.sourceSha256,D.sourceSha256);assert.equal(lodContract.after,1152);assert(lodContract.maxSampledSurfaceDeviationM<.0002);
const lodGltf=await new GLTFLoader().parseAsync(lodBytes.buffer.slice(lodBytes.byteOffset,lodBytes.byteOffset+lodBytes.byteLength),'');
const npcLod=new Map();lodGltf.scene.updateMatrixWorld(true);lodGltf.scene.traverse(mesh=>{if(mesh.isMesh)npcLod.set(mesh.userData.SourceObject,mesh);});
assert.equal(npcLod.size,1);assert(npcLod.has(D.npcLodPart));
const npcGeometry=npcLod.get(D.npcLodPart).geometry;
for(const name of ['position','normal','uv','tangent'])assert([...npcGeometry.attributes[name].array].every(Number.isFinite));
for(let i=0;i<npcGeometry.attributes.normal.count;i++){
 const normal=new THREE.Vector3().fromBufferAttribute(npcGeometry.attributes.normal,i),tangent=new THREE.Vector3().fromBufferAttribute(npcGeometry.attributes.tangent,i);
 assert(Math.abs(normal.length()-1)<1e-4&&Math.abs(tangent.length()-1)<1e-4&&Math.abs(normal.dot(tangent))<1e-4);
}
const asset={gltf,npcLod,materials:new Map()},library=new MaterialLibrary(null);
ConfigureType38_511(asset,library);
const fps=InstantiateType38_511(asset),world=InstantiateType38_511(asset,{batch:true});
const npc=InstantiateType38_511(asset,{batch:true,npcLod:true});
assert.equal(npc.tris,D.npcTriangles);assert.equal(npc.meshes.length,D.renderMeshes);
for(let i=0;i<npc.meshes.length;i++){
 assert.equal(npc.meshes[i].material,fps.meshes[i].material);
 if(npc.meshes[i].userData.type38Part!==D.npcLodPart)assert.deepEqual(npc.meshes[i].geometry.attributes.position.array,world.meshes[i].geometry.attributes.position.array,'the other batches retain full geometry');
}
assert.equal(fps.tris,D.triangles);assert.equal(world.tris,D.triangles);assert.equal(fps.meshes.length,D.renderMeshes);
assert(fps.meshes.every((mesh,i)=>mesh.geometry!==world.meshes[i].geometry&&mesh.material===world.meshes[i].material));
const logicalParts=meshes=>meshes.flatMap(mesh=>mesh.userData.type38Parts).sort();
assert.equal(new Set(logicalParts(fps.meshes)).size,D.parts);
assert.deepEqual(logicalParts(fps.nodes.get('boltBody').children),[...D.bolt].sort());
assert.deepEqual(logicalParts(fps.nodes.get('dustCover').children),[...D.dustCover].sort());
assert.equal(fps.nodes.get('dustCover').children.length,1,'both cover halves should use a single rendering mesh');
assert(fps.meshes.every((mesh,index)=>{
 const source=doc.materials[doc.meshes[index].primitives[0].material].pbrMetallicRoughness;
 const expected=(source.baseColorFactor||[1,1,1]).slice(0,3);
 return mesh.material.color.toArray().every((channel,component)=>Math.abs(channel-expected[component])<1e-6);
}));
assert(fps.meshes.every(mesh=>mesh.material.userData.externalMaterialClass==='authored'&&!mesh.material.userData.materialShadingSurface.skin));
const namedShell=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshPhysicalMaterial({clearcoat:.6,clearcoatRoughness:.3,specularIntensity:.4}));
namedShell.material.name='Head_Skin_VisualMetalShell';const sourceMaterial=namedShell.material;
const taggedNormal=new THREE.Texture(),taggedRoughness=new THREE.Texture(),taggedBase=new THREE.Texture();
taggedNormal.colorSpace=THREE.LinearSRGBColorSpace;taggedRoughness.colorSpace=THREE.LinearSRGBColorSpace;taggedBase.colorSpace=THREE.SRGBColorSpace;
sourceMaterial.normalMap=taggedNormal;sourceMaterial.roughnessMap=taggedRoughness;sourceMaterial.map=taggedBase;namedShell.userData.SourceObject='Head_Skin_VisualMetalShell';
const taggedScene=new THREE.Group();taggedScene.add(namedShell);ConfigureType38_511({gltf:{scene:taggedScene},materials:new Map()},library);
assert.equal(taggedNormal.colorSpace,THREE.NoColorSpace);assert.equal(taggedRoughness.colorSpace,THREE.NoColorSpace);assert.equal(taggedBase.colorSpace,THREE.SRGBColorSpace);
library.ConfigureExternalPbr(sourceMaterial,{mesh:namedShell,preserveAuthored:true});
assert.equal(namedShell.material,sourceMaterial);assert.equal(sourceMaterial.clearcoat,.6);assert.equal(sourceMaterial.specularIntensity,.4);
library.ConfigureExternalPbr(sourceMaterial,{mesh:namedShell});
assert.equal(sourceMaterial.userData.externalMaterialClass,'authored','explicit PBR policy persists across repeated configuration');
namedShell.geometry.dispose();namedShell.material.dispose();
taggedNormal.dispose();taggedRoughness.dispose();taggedBase.dispose();
// Read the packed slices for the existing individual silhouette and contact checks.
const inspectionGeometry=[];
const inspectionParts=fps.meshes.flatMap(mesh=>{
 const ranges=mesh.userData.type38SourceRanges;
 if(!ranges)return [mesh];
 return ranges.map(({part,vertexStart,vertexCount,indexStart,indexCount,tile})=>{
  const slice=new THREE.BufferGeometry();
  for(const [name,attribute] of Object.entries(mesh.geometry.attributes)){
   const first=vertexStart*attribute.itemSize,last=first+vertexCount*attribute.itemSize;
   const data=attribute.array.slice(first,last);
   if(name==='uv'&&tile){
    for(let i=0;i<data.length;i+=2)for(let axis=0;axis<2;axis++){
     data[i+axis]=(data[i+axis]*tile.atlasSize[axis]-tile.atlasOrigin[axis]+tile.sourceRect[axis])/tile.sourceSize[axis];
    }
   }
   slice.setAttribute(name,new THREE.BufferAttribute(data,attribute.itemSize,attribute.normalized));
  }
  const indices=mesh.geometry.index.array.slice(indexStart,indexStart+indexCount);
  for(let i=0;i<indices.length;i++)indices[i]-=vertexStart;
  slice.setIndex(new THREE.BufferAttribute(indices,1));
  inspectionGeometry.push(slice);
  const source=new THREE.Mesh(slice,mesh.material);
  source.userData.type38Part=part;
  return source;
 });
});
const head=inspectionParts.find(mesh=>mesh.userData.type38Part==='Exterior_ShortTransverseHead71');
fps.root.updateMatrixWorld(true);const ray=new THREE.Raycaster(new THREE.Vector3(-.000284,.055,0),new THREE.Vector3(0,0,-1));ray.layers.enableAll();
assert.equal(ray.intersectObject(head).length,0,'real open sight notch at the eye line');
ray.ray.origin.x=.006;assert(ray.intersectObject(head).length>0,'both solid sight shoulders remain');
assert(Math.abs(fps.bounds.max.z-fps.bounds.min.z-1.276)<.002);
const exteriorCrown=inspectionParts.find(mesh=>mesh.userData.type38Part==='T38_430J_Exterior_ImportedRemainder_Plate72');
const exteriorSeat=inspectionParts.find(mesh=>mesh.userData.type38Part==='Exterior_FrontUpperRoot80');
const crownPositions=exteriorCrown.geometry.attributes.position,tipPoints=[];
for(let index=0;index<crownPositions.count;index++){
 const point=new THREE.Vector3().fromBufferAttribute(crownPositions,index);
 if(point.z<D.frontSightRegion.z+.01)tipPoints.push(point);
}
const crownBounds=new THREE.Box3().setFromPoints(tipPoints);
exteriorSeat.geometry.computeBoundingBox();
assert(crownBounds.intersectsBox(exteriorSeat.geometry.boundingBox),'visible crown meets its authored base');
const seamProbe=new THREE.Raycaster(new THREE.Vector3(.04,(crownBounds.max.y+exteriorSeat.geometry.boundingBox.max.y)/2,crownBounds.getCenter(new THREE.Vector3()).z),new THREE.Vector3(-1,0,0));
seamProbe.layers.enableAll();assert(seamProbe.intersectObject(exteriorCrown).length>0,'side silhouette spans the old visible air gap');
assert(Math.abs(crownBounds.max.y-.05245)<.0001,'original visual tip height retained');
const capPlanes=[];
for(let i=0;i<exteriorCrown.geometry.index.count;i+=3){
  const corners=[0,1,2].map(offset=>new THREE.Vector3().fromBufferAttribute(crownPositions,exteriorCrown.geometry.index.getX(i+offset)));
  if(corners.some(point=>point.y<crownBounds.max.y-.0039||point.z>crownBounds.max.z+.002))continue;
  const n=corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0])).normalize();
  if(n.y>.90)capPlanes.push(n);
}
assert(capPlanes.length>=3&&capPlanes.every(n=>n.dot(capPlanes[0])>.9999),'the visible cap should have one consistent facing plane');
assert(contract.triangles<=80000 && doc.asset.extras.runtimeTriangles===contract.triangles);
const woodRim=inspectionParts.find(mesh=>mesh.userData.type38Part==='Wood_UpperFittedCrown05');
const middleBand=inspectionParts.find(mesh=>mesh.userData.type38Part==='Exterior_MiddleBand57');
const windowTrim=inspectionParts.find(mesh=>mesh.userData.type38Part==='Exterior_FrontWindowBacking49');
windowTrim.geometry.computeBoundingBox();
const trimBounds=windowTrim.geometry.boundingBox,windowCenter=trimBounds.getCenter(new THREE.Vector3());
const windowExtent=trimBounds.getSize(new THREE.Vector3()).multiplyScalar(.5);
const windowProbe=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,-1,0));
windowProbe.layers.enableAll();
for(const [longitudinal,expected] of [[-.34,woodRim],[.075,windowTrim],[.445,woodRim]]){
 for(const lateral of [-.24,0,.24]){
  windowProbe.ray.origin.set(windowCenter.x+lateral*windowExtent.x,trimBounds.max.y+.08,windowCenter.z+longitudinal*windowExtent.z);
  assert.equal(windowProbe.intersectObjects(inspectionParts)[0]?.object,expected,'both exterior windows reveal the actual handguard, with a steel divider between them');
 }
}
assert.equal(windowTrim.geometry.index.count/3,1000);
for(const part of [woodRim,middleBand])part.geometry.computeBoundingBox();
const bandBox=middleBand.geometry.boundingBox,rimBox=woodRim.geometry.boundingBox;
const bandSpan=bandBox.max.z-bandBox.min.z,rimFraction=(bandBox.min.z-rimBox.min.z)/bandSpan;
assert(rimFraction>.65&&rimFraction<1.05,'rounded wood lip must remain visible beyond the grey band');
const woodProbe=new THREE.Raycaster(new THREE.Vector3(.06,bandBox.max.y-.38*bandSpan,bandBox.min.z-.42*bandSpan),new THREE.Vector3(-1,0,0));
woodProbe.layers.enableAll();
assert.equal(woodProbe.intersectObjects(inspectionParts)[0]?.object,woodRim,'wood, not metal, is visible in the lip profile');
const bandCenter=bandBox.getCenter(new THREE.Vector3());
const bandPosition=middleBand.geometry.attributes.position;
const bandUv=middleBand.geometry.attributes.uv;
const bandBacking=inspectionParts.filter(mesh=>[woodRim.userData.type38Part,'T38_460G_WoodGroove_VisualCandidate','Exterior_LongRound44'].includes(mesh.userData.type38Part));
const contactRay=new THREE.Raycaster();contactRay.layers.enableAll();
let upperSamples=0,backedSamples=0;
for(let i=0;i<bandPosition.count;i++){
  if(bandUv.getX(i)<.965||bandPosition.getY(i)<bandCenter.y+.15*(bandBox.max.y-bandBox.min.y))continue;
  const edge=new THREE.Vector3().fromBufferAttribute(bandPosition,i);
  const radial=edge.clone().sub(bandCenter).setZ(0).normalize();
  edge.z=bandBox.min.z+.0002;
  contactRay.set(edge.addScaledVector(radial,.010),radial.multiplyScalar(-1));
  const contact=contactRay.intersectObjects(bandBacking)[0];
  upperSamples++;
  if(contact&&contact.distance<=.010+.045*bandSpan)backedSamples++;
}
assert(upperSamples>8&&backedSamples>=.9*upperSamples,'the upper band lip should seat on the visible stock contours');
const FindPart=name=>inspectionParts.find(mesh=>mesh.userData.type38Part===name);
const guardProfile=FindPart('Exterior_Guard02').geometry;
guardProfile.computeBoundingBox();
const guardBounds=guardProfile.boundingBox;
const arcHeight=guardBounds.max.y-.77*(guardBounds.max.y-guardBounds.min.y);
const guardIndices=guardProfile.index, guardVertices=guardProfile.attributes.position;
const section=[];
for(let face=0;face<guardIndices.count;face+=3){
 for(let side=0;side<3;side++){
  const a=guardIndices.getX(face+side),b=guardIndices.getX(face+(side+1)%3);
  const ay=guardVertices.getY(a),by=guardVertices.getY(b);
  if((ay<=arcHeight)===(by<=arcHeight))continue;
  const az=guardVertices.getZ(a),bz=guardVertices.getZ(b);
  section.push(az+(bz-az)*(arcHeight-ay)/(by-ay));
 }
}
const lowerArc=(Math.max(...section)-Math.min(...section))/(guardBounds.max.z-guardBounds.min.z);
assert(lowerArc>.72&&lowerArc<.76,'the lower guard arc needs the rounded span seen in the side photograph');
const rimRay=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(-1,0,0));
rimRay.layers.enableAll();
for(const band of [middleBand,FindPart('T38_407F_VisualSkin_Exterior_FrontBandBody78')]){
  band.geometry.computeBoundingBox();
  const box=band.geometry.boundingBox,mid=box.getCenter(new THREE.Vector3());
  const normalAt=phase=>{
    rimRay.ray.origin.set(box.max.x+.03,mid.y,box.min.z+phase*(box.max.z-box.min.z));
    return -rimRay.intersectObject(band)[0]?.normal?.normalize().z;
  };
  const outerNormal=normalAt(.38);
  const normals=[.002,.017,.032,.047,.062,.082].map(normalAt);
  assert(Math.abs(outerNormal)<.18&&normals[0]>.90&&Math.abs(normals.at(-1)-outerNormal)<.105&&
    normals.every((value,i)=>i===0||value<normals[i-1]-.02),
    'the band fillet must turn smoothly from the rim onto the outer face');
}
const cap=FindPart('Exterior_ButtCap04');
cap.geometry.computeBoundingBox();
const capBox=cap.geometry.boundingBox,capCenter=capBox.getCenter(new THREE.Vector3());
const capRay=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,0,-1));
capRay.layers.enableAll();
const facingNormals=[];
for(const height of [-.3,0,.3])for(const side of [-.24,0,.24]){
  capRay.ray.origin.set(capCenter.x+side*(capBox.max.x-capBox.min.x),
    capCenter.y+height*(capBox.max.y-capBox.min.y),capBox.max.z+.08);
  const hit=capRay.intersectObject(cap)[0];
  assert(hit?.normal,'heel plate must present a continuous outer face');
  facingNormals.push(hit.normal.normalize());
}
assert(facingNormals.every(n=>n.angleTo(facingNormals[4])<.16),'heel plate must have a smooth broad facing');
const crownParts=D.dustCover.map(FindPart);
const topRay=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,-1,0));
topRay.layers.enableAll();
const crownBox=new THREE.Box3();
for(const skin of crownParts)crownBox.union(new THREE.Box3().setFromObject(skin,true));
for(const f of [.06,.15,.25,.35,.45,.55,.65,.75,.85,.93]){
  const z=THREE.MathUtils.lerp(crownBox.min.z,crownBox.max.z,f);
  const normals=[-.0002,.0002].map(x=>{
    topRay.ray.origin.set(x,.12,z);
    return topRay.intersectObjects(crownParts)[0]?.normal?.normalize();
  });
  assert(normals.every(Boolean)&&normals[0].angleTo(normals[1])<.16,'visible top faces must share a smooth highlight across the split');
}
const edgeStart=new THREE.Vector3(),edgeEnd=new THREE.Vector3(),corner=new THREE.Vector3(),normal=new THREE.Vector3(),tangent=new THREE.Vector3();
for(const mesh of inspectionParts.filter(item=>item===woodRim||item===windowTrim||Object.hasOwn(contract.exteriorTriangleDeltas,item.userData.type38Part))){
 const geometry=mesh.geometry,{position,normal:normalAttr,tangent:tangentAttr}=geometry.attributes;
 for(let index=0;index<position.count;index++){
  normal.fromBufferAttribute(normalAttr,index);tangent.fromBufferAttribute(tangentAttr,index);
  assert(Math.abs(tangent.length()-1)<.0001&&Math.abs(normal.dot(tangent))<.0001,`invalid exterior tangent: ${mesh.name}`);
 }
 for(let index=0;index<geometry.index.count;index+=3){
  corner.fromBufferAttribute(position,geometry.index.getX(index));
  edgeStart.fromBufferAttribute(position,geometry.index.getX(index+1)).sub(corner);
  edgeEnd.fromBufferAttribute(position,geometry.index.getX(index+2)).sub(corner);
  assert(edgeStart.cross(edgeEnd).length()>1e-12,`collapsed exterior bevel: ${mesh.name}`);
 }
}
assert.deepEqual(Object.keys(contract.finishRoughnessP10P50P90).sort(),inspectionParts.map(m=>m.userData.type38Part).sort());
assert.deepEqual(contract.markings,['scale graduations and numerals only']);
const grip=inspectionParts.find(mesh=>mesh.userData.type38Part==='Exterior_HandleOval08').geometry;
const gripPoints=grip.attributes.position, gripNormals=grip.attributes.normal;
grip.computeBoundingBox();
const gripBox=grip.boundingBox,gripSpan=gripBox.max.x-gripBox.min.x,angles=new Set();
for(let index=0;index<gripPoints.count;index++){
 const phase=(gripPoints.getX(index)-gripBox.min.x)/gripSpan;
 if(phase>.32&&phase<.38)angles.add(Math.round(Math.atan2(gripNormals.getZ(index),gripNormals.getY(index))*100));
}
assert(angles.size>=28,'handle neck must give a continuous round highlight, not the old four-flat silhouette');
assert.equal(grip.index.count/3,2304);
const posedDisk=FindPart('T38_440D2_IndependentVisibleRecess').geometry;
const posedCollar=FindPart('T38_435F2_IndependentTailNeckExterior').geometry;
const variant=contract.albumRearExterior;
assert.deepEqual(variant.referencePhotos,[44,40]);
assert(variant.aoSamples>=96,'the replacement trim needs baked contact shadows');
// Inspect the current presentation before checking the inherited disk artwork
// in the local frame in which its UV traces and level side band were drawn.
const backing=FindPart('T38_435F2_VisualBackingRearEnd');
backing.updateMatrixWorld(true);
const newTrim=backing.geometry.clone().applyMatrix4(backing.matrixWorld);
newTrim.computeBoundingBox();
const sectionDepth=newTrim.attributes.position;
const sections=new Set(Array.from({length:sectionDepth.count},(_,i)=>sectionDepth.getZ(i).toFixed(5)));
assert(sections.size>=14 && newTrim.index.count/3===1532,'the new opaque trim must have sculpted intermediate sections');
const weldIds=new Map(),welded=[],edgeUses=new Map();
for(let i=0;i<sectionDepth.count;i++){
 const key=[sectionDepth.getX(i),sectionDepth.getY(i),sectionDepth.getZ(i)].join(',');
 if(!weldIds.has(key))weldIds.set(key,weldIds.size);
 welded.push(weldIds.get(key));
}
for(let i=0;i<newTrim.index.count;i+=3){
 for(let j=0;j<3;j++){
  const a=welded[newTrim.index.getX(i+j)],b=welded[newTrim.index.getX(i+(j+1)%3)];
  const key=Math.min(a,b)+','+Math.max(a,b);
  const edge=edgeUses.get(key)??{count:0,balance:0};
  edge.count++;edge.balance+=Math.sign(b-a);edgeUses.set(key,edge);
 }
}
assert([...edgeUses.values()].every(e=>e.count===2&&e.balance===0),'the decorative trim must be a closed, consistently wound surface');
const trimBox=newTrim.boundingBox,displayCoverBox=new THREE.Box3();
for(const part of crownParts)displayCoverBox.union(new THREE.Box3().setFromObject(part,true));
assert(trimBox.max.z>displayCoverBox.max.z,'the revised outer hem must expose the stepped dark trim');
posedDisk.computeBoundingBox();
const displayedWidth=posedDisk.boundingBox.max.x-posedDisk.boundingBox.min.x;
const coverWidth=displayCoverBox.max.x-displayCoverBox.min.x;
assert(displayedWidth/coverWidth>.65 && displayedWidth/coverWidth<.83,'the displayed endcap must read smaller than the old covered variant');
assert(variant.displayScale>0 && variant.displayScale<1 && Number.isFinite(variant.displayRoll));
function DiskArtFrame(geometry){
 const local=geometry.clone().rotateZ(-variant.displayRoll);
 const undo=1/variant.displayScale;
 return local.scale(undo,undo,undo);
}
const rearShell=DiskArtFrame(posedDisk);
rearShell.computeBoundingBox();
const shellBox=rearShell.boundingBox,shellRadius=(shellBox.max.y-shellBox.min.y)/2;
const tailFace=contract.tailFace;
const shellWidth=shellBox.max.x-shellBox.min.x;
// Compare the visible face itself to the adjoining tube. Measuring only
// the widest point of the bulging sidewall allowed a smaller face to pass.
const diskFaceBox=new THREE.Box2(),diskBaseBox=new THREE.Box2(),diskPoint=new THREE.Vector2();
const facePositions=rearShell.attributes.position,faceUv=rearShell.attributes.uv;
// Sample the straight side band between the two rounded ends of the UV strip.
const sideBands=new Map();
for(let i=0;i<facePositions.count;i++){
 const u=faceUv.getX(i),v=faceUv.getY(i);
 if(u<.77 || u>.85 || v>.87)continue;
 const range=sideBands.get(u)??[Infinity,-Infinity];
 const y=facePositions.getY(i);
 sideBands.set(u,[Math.min(range[0],y),Math.max(range[1],y)]);
}
assert(sideBands.size>=3,'the side band must have interior samples');
for(const end of [0,1]){
 const edge=Array.from(sideBands.values(),range=>range[end]);
 assert((Math.max(...edge)-Math.min(...edge))/shellRadius<.001,
  'the straight section of each silhouette edge must remain level');
}
for(let index=0;index<facePositions.count;index++){
 diskPoint.set(facePositions.getX(index),facePositions.getY(index));
 if(faceUv.getX(index)<.74)diskFaceBox.expandByPoint(diskPoint);
 if(faceUv.getX(index)>.74&&faceUv.getY(index)>.89)diskBaseBox.expandByPoint(diskPoint);
}
const tubeGeometry=DiskArtFrame(posedCollar);
tubeGeometry.computeBoundingBox();
const tubeBox=tubeGeometry.boundingBox;
for(const [dimension,axis] of ['x','y'].entries()){
 const faceSpan=diskFaceBox.max[axis]-diskFaceBox.min[axis];
 const tubeSpan=tubeBox.max[axis]-tubeBox.min[axis];
 const baseSpan=diskBaseBox.max[axis]-diskBaseBox.min[axis];
 assert(faceSpan/tubeSpan>1.15 && faceSpan/baseSpan>1.15,
  'the knurled disk must visibly overhang both the short tube and the rear edge of the disk');
 assert(baseSpan/faceSpan>.72,'the rear return must retain a substantial shoulder');
 assert(Math.min(tubeBox.min[axis]-diskFaceBox.min[axis],diskFaceBox.max[axis]-tubeBox.max[axis])>.035*faceSpan,
  'both sides of the disk must stand proud of the adjoining tube');
 assert(Math.abs(contract.rearDiskStep.faceToTube[dimension]-faceSpan/tubeSpan)<1e-5);
 assert(Math.abs(contract.rearDiskStep.faceToBase[dimension]-faceSpan/baseSpan)<1e-5);
}
const coverBox=new THREE.Box3();
for(const part of crownParts){
  part.geometry.computeBoundingBox();
  coverBox.union(part.geometry.boundingBox);
}
const widthToCover=shellWidth/(coverBox.max.x-coverBox.min.x);
assert(widthToCover>.87&&widthToCover<.94,'the disk must be narrower than the cover in the overhead reference');
assert(Math.abs(contract.rearDiskStep.widthToCover-widthToCover)<1e-5);
assert(contract.rearDiskStep.clearanceSamples>80_000);
assert(tailFace.clearanceSamples>80_000);
const transverseRadius=shellRadius*tailFace.widthScale;
const shellCenterY=(shellBox.max.y+shellBox.min.y)/2,shellCenterX=shellBox.max.x-transverseRadius;
const surfaceDepth=[],rimDepth=[];
for(let index=0;index<rearShell.attributes.position.count;index++){
 const vertices=rearShell.attributes.position;
 const horizontal=(vertices.getX(index)-shellCenterX)/transverseRadius,vertical=(vertices.getY(index)-shellCenterY)/shellRadius;
 const depth=vertices.getZ(index),radius=Math.hypot(horizontal,vertical);
 if(depth<shellBox.max.z-shellRadius*.20)continue;
 if(radius<.06)surfaceDepth.push(depth);
 if(radius>.16&&radius<.19)rimDepth.push(depth);
}
assert.equal(rearShell.index.count/3,3168);
const sidewallToFace=(shellBox.max.z-shellBox.min.z)/(2*shellRadius);
assert(sidewallToFace>.39&&sidewallToFace<.47,'the thicker display band must retain a shallow disk profile');
assert(Math.abs(contract.rearDiskStep.sidewallToFace-sidewallToFace)<1e-5);
assert(Math.abs(compactTail.sidewallToFace-contract.receiverProfile.previousSidewallToFace)<1e-5);
assert(Math.abs(photo.sidewallToFace-contract.receiverProfile.previousSidewallToFace)<1e-5);
function FaceIndexAt(u,v){
 const uv=rearShell.attributes.uv;
 let closest=Infinity,match=0;
 for(let index=0;index<uv.count;index++){
  const distance=(uv.getX(index)-u)**2+(uv.getY(index)-v)**2;
  if(distance<closest){closest=distance;match=index;}
 }
 return match;
}
const rearPosition=rearShell.attributes.position;
// Project the actual game mesh onto the marked 170-pixel album #44 crop.
// Both versions use the same camera and the centre of the face as anchor.
const markedRight=new THREE.Vector3(.7874322,.4139807,.4566951);
const markedUp=new THREE.Vector3(.0687486,.6772995,-.7324882);
const faceAnchor=new THREE.Vector3().fromBufferAttribute(rearPosition,FaceIndexAt(.408,.48));
const projected=Array.from({length:rearPosition.count},(_,index)=>{
 const local=new THREE.Vector3().fromBufferAttribute(rearPosition,index).sub(faceAnchor);
 return new THREE.Vector2(95.2482+3846.47788*local.dot(markedRight),88.0142-3846.47788*local.dot(markedUp));
});
const guideStart=new THREE.Vector2(70.23,15.90),guideEnd=new THREE.Vector2(87.59,44.18);
const guide=guideEnd.clone().sub(guideStart).normalize(),perpendicular=new THREE.Vector2(-guide.y,guide.x);
let firstSteel=Infinity,firstEngraving=Infinity;
for(let index=0;index<rearShell.index.count;index+=3){
 const triangle=[0,1,2].map(corner=>rearShell.index.getX(index+corner));
 const faceChart=triangle.every(v=>faceUv.getX(v)<.74);
 for(let corner=0;corner<3;corner++){
  const a=projected[triangle[corner]].clone().sub(guideStart);
  const b=projected[triangle[(corner+1)%3]].clone().sub(guideStart);
  const da=a.dot(perpendicular),db=b.dot(perpendicular);
  if((da>0)===(db>0))continue;
  const hit=a.lerp(b,da/(da-db)).dot(guide);
  firstSteel=Math.min(firstSteel,hit);
  if(faceChart)firstEngraving=Math.min(firstEngraving,hit);
 }
}
assert(Math.abs(firstSteel)<1.4&&Math.abs(firstEngraving-33.2)<1.4&&Math.abs(firstEngraving-firstSteel-33.2)<1.3,
 'the visible side band must span the marked ticks on the reference');
function CheckTracedArc(row,trace){
 const start=row*73+Number(row>=13);
 const ink=trace.map(([x,y])=>new THREE.Vector2(x,y));
 function DistanceToLine(point,line){
  let best=Infinity;
  for(let i=1;i<line.length;i++){
   const edge=line[i].clone().sub(line[i-1]);
   const fraction=THREE.MathUtils.clamp(point.clone().sub(line[i-1]).dot(edge)/edge.lengthSq(),0,1);
   best=Math.min(best,point.distanceTo(line[i-1].clone().addScaledVector(edge,fraction)));
  }
  return best;
 }
 const actual=projected.slice(start+31,start+43);
 const errors=[...actual.map(p=>DistanceToLine(p,ink)),...ink.map(p=>DistanceToLine(p,actual))];
 assert(Math.max(...errors)<1.6,'both edges of the curved recess must follow the reference trace');
}
CheckTracedArc(12,[[35.8,83.2],[39,85.6],[43.8,86.4],[47.8,85.6],[53.1,83.2],[57.9,80],[61.5,75.6],[63.9,70.3],[65.1,64.7],[63.5,59.1]]);
CheckTracedArc(20,[[21.3,59.5],[25.7,57.9],[31,55.5],[35.8,52.3],[39.8,47.8],[42.6,43],[44.2,38.2]]);
const relief=(rearPosition.getZ(FaceIndexAt(.577,.171))-rearPosition.getZ(FaceIndexAt(.239,.171)))/(shellBox.max.z-shellBox.min.z);
assert(Math.abs(relief)<.045,'the rear disk face must remain continuous across the textured field');
// Intersect the projected triangle edges with three parallel lines across
// the opening. The furthest intersection is the actual visible silhouette.
// Use the silhouette center: the dimple is forward on the crowned face.
const profileCenterX=(shellBox.min.x+shellBox.max.x)/2;
const profileCenterY=(shellBox.min.y+shellBox.max.y)/2;
const rimPoint=index=>new THREE.Vector2((rearPosition.getX(index)-profileCenterX)/(shellWidth/2),
                                        (rearPosition.getY(index)-profileCenterY)/shellRadius);
const lipA=rimPoint(12*73+31),lipB=rimPoint(12*73+42);
const acrossLip=lipB.clone().sub(lipA).normalize();
const outwardLip=new THREE.Vector2(acrossLip.y,-acrossLip.x);
if(outwardLip.dot(lipA)<0)outwardLip.negate();
const rimProjection=Array.from({length:rearPosition.count},(_,index)=>{
 const x=(rearPosition.getX(index)-profileCenterX)/(shellWidth/2);
 const y=(rearPosition.getY(index)-profileCenterY)/shellRadius;
 return {across:acrossLip.x*x+acrossLip.y*y,outward:outwardLip.x*x+outwardLip.y*y};
});
function OuterRimAt(offset){
 let outer=-Infinity;
 for(let index=0;index<rearShell.index.count;index+=3){
  for(let corner=0;corner<3;corner++){
   const a=rimProjection[rearShell.index.getX(index+corner)];
   const b=rimProjection[rearShell.index.getX(index+(corner+1)%3)];
   if((a.across>offset)===(b.across>offset))continue;
   const t=(offset-a.across)/(b.across-a.across);
   outer=Math.max(outer,a.outward+t*(b.outward-a.outward));
  }
 }
 assert(Number.isFinite(outer),'medallion silhouette must cross each sample line');
 return outer;
}
const leftLip=acrossLip.dot(lipA),rightLip=acrossLip.dot(lipB);
const rimFloor=OuterRimAt((leftLip+rightLip)/2),rimLips=Math.min(OuterRimAt(leftLip),OuterRimAt(rightLip));
assert(rimLips-rimFloor>.12,'the notch floor must lie inside both lips in the untextured silhouette');
assert(surfaceDepth.length&&rimDepth.length&&Math.max(...rimDepth)-Math.max(...surfaceDepth)>shellRadius*.023,
 'central depression and rim must exist in vertex positions, independent of the normal map');
for(const temporary of [rearShell,tubeGeometry,newTrim])temporary.dispose();
const stock=inspectionParts.find(mesh=>mesh.userData.type38Part==='T38_460G_WoodGroove_VisualCandidate').geometry;
const frontTrim=FindPart('T38_432_VisualExposedSlimStrip').geometry;
const frontBand=FindPart('T38_407F_VisualSkin_Exterior_FrontBandBody78').geometry;
frontTrim.computeBoundingBox();
frontBand.computeBoundingBox();
assert(frontTrim.boundingBox.min.z>frontBand.boundingBox.min.z+.012,
 'the photographed front silhouette has a flush lower edge');
const loop=inspectionParts.find(mesh=>mesh.userData.type38Part==='Exterior_RetainedImportedBody74').geometry;
loop.computeBoundingBox();
const loopBox=loop.boundingBox,loopHeight=loopBox.max.y-loopBox.min.y;
const bottomRows=new Set();
for(let i=0;i<loop.attributes.position.count;i++){
 const vertices=loop.attributes.position;
 if(vertices.getY(i)<loopBox.min.y+loopHeight*.18)bottomRows.add(Math.round(1000*(vertices.getX(i)-loopBox.min.x)/loopHeight));
}
assert.equal(loop.index.count/3,1296);
assert(bottomRows.size>12,'the visible bottom bow needs vertex samples between its two bends');
const stockUv=stock.attributes.uv;
let stockArea=0;
for(let corner=0;corner<stock.index.count;corner+=3){
 const first=stock.index.getX(corner),second=stock.index.getX(corner+1),third=stock.index.getX(corner+2);
 stockArea+=Math.abs((stockUv.getX(second)-stockUv.getX(first))*(stockUv.getY(third)-stockUv.getY(first))
                    -(stockUv.getY(second)-stockUv.getY(first))*(stockUv.getX(third)-stockUv.getX(first)))/2;
}
assert(stockArea>.30&&stockArea<.34,'stock pore detail must use the widened non-overlapping UV charts');
for(const part of [...D.wood,'T38_430B_IndependentLeftCoverSkin','Exterior_MiddleBand57']){
 const [low,,high]=contract.finishRoughnessP10P50P90[part];assert(high-low>24,`flat surface response: ${part}`);
}
for(const range of Object.values(contract.finishRoughnessP10P50P90))assert(range[2]>range[0] && range.every(Number.isFinite));
for(const geometry of inspectionGeometry)geometry.dispose();
for(const built of [fps,world,npc])for(const mesh of built.meshes)mesh.geometry.dispose();
console.log(`ok Type38 511: ${D.triangles} triangles, ${fps.meshes.length} draw meshes from ${inspectionParts.length} source parts, ${doc.images.length} verified PBR images, continuous heel and crown shading`);
