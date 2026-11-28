import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {ImportCastModel} from "./AdvancedTools/Script_EncounterLibrary.mjs";
import {Pack,ModelView,InspectImage} from "./Script_StrictTexturePublish.mjs";
import {ReadPublishModel} from "./Script_PublishAssetPaths.mjs";
import {TerrainLibraryKey} from "./AdvancedTools/Script_LevelFlowTerrainKey.mjs";
import {PackTerrainSnapshot,UnpackTerrainSnapshot} from "./AdvancedTools/Script_TerrainSnapshot.mjs";
import {WatchEncounterImports} from "../scripts/Script_EncounterImportWatch.mjs";

const root=await fs.mkdtemp(path.join(os.tmpdir(),"EncounterLibrary-"));
try {
  const projectDir=path.join(root,"Taierzhuang1938");
  const modelDir=path.join(projectDir,"Model/Character");
  const dir=path.join(root,"Library"),imageCacheDir=path.join(root,"ImageCache");
  await fs.mkdir(modelDir,{recursive:true});
  const file=path.join(modelDir,"Model_TestCast.glb");
  const logicalFile="Taierzhuang1938/Model/Character/Model_TestCast.glb";
  const rulesFile=path.join(projectDir,"Data_PublishPathRules.json");
  const writeRules=rules=>fs.writeFile(rulesFile,JSON.stringify({version:2,rules}));
  await writeRules([
    {path:"**",format:"ktx2-bc7",maxSize:2048,quality:40},
    {path:logicalFile+"#image/1",format:"png",maxSize:64},
    {path:"Taierzhuang1938/Model/Other/Model_Other.glb",format:"webp",maxSize:512,quality:80},
  ]);

  const positions=Buffer.from(new Float32Array([1,2,3]).buffer);
  const png=await sharp({create:{width:2052,height:513,channels:4,background:"#79472680"}}).png().toBuffer();
  const dataPixels=Buffer.from([27,108,219,0,44,88,132,255,50,100,150,0,1,2,3,255]);
  const dataPng=await sharp(dataPixels,{raw:{width:2,height:2,channels:4}}).png().toBuffer();
  const baseDoc={
    asset:{version:"2.0"},
    bufferViews:[{},{},{}],
    samplers:[{minFilter:9987}],
    images:[{mimeType:"image/png",bufferView:1},{mimeType:"image/png",bufferView:2}],
    textures:[{sampler:0,source:0},{sampler:0,source:1}],
    materials:[{pbrMetallicRoughness:{baseColorTexture:{index:0}},extensions:{KHR_materials_clearcoat:{clearcoatFactor:1,clearcoatTexture:{index:1}}}}],
    extensionsUsed:["KHR_materials_clearcoat"],
  };
  const source=Pack(structuredClone(baseDoc),[positions,png,dataPng]);
  await fs.writeFile(file,source);

  const first=await ImportCastModel(file,dir,{projectDir,cacheDir:imageCacheDir});
  assert.equal(first.hit,false);
  assert.deepEqual(await fs.readFile(file),source,"Importer must preserve authoring bytes");
  assert.equal(first.entry.images.length,2);
  assert.equal(first.entry.images[0].format,"ktx2-bc7");
  assert.equal(first.entry.images[1].format,"png");
  const target=path.join(dir,first.entry.file);
  const {doc,bin}=ReadPublishModel(await fs.readFile(target),target);
  assert.deepEqual(ModelView(doc,[bin],0),positions,"Geometry buffer view must remain byte-for-byte unchanged");
  assert.ok(doc.extensionsUsed.includes("KHR_texture_basisu")&&doc.extensionsRequired.includes("KHR_texture_basisu"));
  assert.equal(doc.images[0].mimeType,"image/ktx2");
  assert.equal(doc.images[0].extras.publicationFormat,"ktx2-bc7");
  assert.equal(doc.textures[0].extensions.KHR_texture_basisu.source,0);
  const ktx=await InspectImage(ModelView(doc,[bin],doc.images[0].bufferView),"ktx2-bc7");
  assert.deepEqual([ktx.format,ktx.width,ktx.height,ktx.colorSpace],["ktx2-bc7",2048,512,"srgb"]);
  assert.equal(doc.images[1].mimeType,"image/png");
  assert.equal(doc.images[1].extras.publicationFormat,"png");
  assert.equal(doc.textures[1].source,1);
  assert.deepEqual(await sharp(ModelView(doc,[bin],doc.images[1].bufferView)).ensureAlpha().raw().toBuffer(),dataPixels,"Per-image #image/1 PNG override must preserve RGB under alpha=0");

  assert.equal((await ImportCastModel(file,dir,{projectDir,cacheDir:imageCacheDir})).hit,true,"Unchanged model and rules must hit disk cache");
  await writeRules([
    {path:"**",format:"ktx2-bc7",maxSize:2048,quality:40},
    {path:logicalFile+"#image/1",format:"png",maxSize:64},
    {path:"Taierzhuang1938/Model/Other/Model_Other.glb",format:"png",maxSize:256},
  ]);
  assert.equal((await ImportCastModel(file,dir,{projectDir,cacheDir:imageCacheDir})).hit,true,"Editing an unrelated model rule must not invalidate cast cache");
  await fs.writeFile(target,Buffer.alloc(first.entry.bytes));
  assert.deepEqual(await ImportCastModel(file,dir,{projectDir,cacheDir:imageCacheDir}),first,"Repair a same-length corrupted artifact");

  await writeRules([
    {path:"**",format:"ktx2-bc7",maxSize:1024,quality:40},
    {path:logicalFile+"#image/1",format:"png",maxSize:64},
  ]);
  const smaller=await ImportCastModel(file,dir,{projectDir,cacheDir:imageCacheDir});
  assert.notEqual(smaller.entry.file,first.entry.file,"Changing maxSize in Data_PublishPathRules must invalidate cast key");
  assert.deepEqual([smaller.entry.images[0].width,smaller.entry.images[0].height],[1024,256]);

  await writeRules([
    {path:"**",format:"ktx2-bc7",maxSize:2048,quality:40},
    {path:logicalFile+"#image/1",format:"png",maxSize:64},
  ]);
  const editedDoc=structuredClone(baseDoc);
  editedDoc.asset.generator="edited model";
  await fs.writeFile(file,Pack(editedDoc,[positions,png,dataPng]));
  assert.notEqual((await ImportCastModel(file,dir,{projectDir,cacheDir:imageCacheDir})).entry.file,first.entry.file,"Editing source GLB must invalidate cast key");

  const nodes=new Float64Array([1.25,-3.5,48]);
  const input={format:2,nodes,sub:nodes.subarray(1),leafIds:new Uint32Array([2]),mask:new Uint8Array([1,2,3])};
  const fileBytes=Uint8Array.from(Buffer.concat(PackTerrainSnapshot(input)));
  const output=UnpackTerrainSnapshot(fileBytes.buffer);
  assert.deepEqual(output,input);assert.equal(output.sub.buffer,output.nodes.buffer);
  assert.equal(output.sub.byteOffset-output.nodes.byteOffset,8);
  assert.throws(()=>UnpackTerrainSnapshot(fileBytes.buffer.slice(0,16)));
  const key=(focus,data,recipe)=>TerrainLibraryKey({id:"scene"},[Uint8Array.of(data)],{},focus,async()=>recipe);
  const original=await key([0,0],1,"one");
  for(const other of [key([1,0],1,"one"),key([0,0],2,"one"),key([0,0],1,"two")])assert.notEqual(await other,original);

  for(const watchDir of ["Model/Character","AdvancedTools","Scenes/FirstLevelEncounter"])await fs.mkdir(path.join(projectDir,watchDir),{recursive:true});
  let wake;
  let changes=new Promise(resolve=>{wake=resolve;});
  const observed=new Set();
  const close=WatchEncounterImports(projectDir,async type=>{
    observed.add(type);
    if(observed.size>=2)wake();
  });
  let timeout;
  try {
    await fs.writeFile(path.join(projectDir,"Model/Character/Model_Example.glb"),source);
    await fs.writeFile(path.join(projectDir,"Scenes/FirstLevelEncounter/Example.height.bin"),Uint8Array.of(1));
    await Promise.race([changes,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("Source change was missed")),7000);})]);
    assert.deepEqual(observed,new Set(["cast","terrain"]));
    clearTimeout(timeout);
    observed.clear();
    changes=new Promise(resolve=>{wake=resolve;});
    await writeRules([{path:"**",format:"ktx2-bc7",maxSize:2048,quality:40}]);
    await Promise.race([
      new Promise(resolve=>{const poll=setInterval(()=>{if(observed.has("cast")){clearInterval(poll);resolve();}},50);}),
      new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("Data_PublishPathRules change was missed")),7000);}),
    ]);
    assert.ok(observed.has("cast"),"Editing Data_PublishPathRules.json must trigger cast re-import");
  } finally {clearTimeout(timeout);close();}
  console.log("ok  Unified strict Importer (KTX2-BC7 + #image/N override), unchanged mesh, disk reuse, corruption repair, rule/source invalidation, terrain precision and watcher rules");
} finally {await fs.rm(root,{recursive:true,force:true});}
