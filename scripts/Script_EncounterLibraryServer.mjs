import fs from "node:fs/promises";
import path from "node:path";
import {execFile} from "node:child_process";
import {WatchEncounterImports} from "./Script_EncounterImportWatch.mjs";
import {promisify} from "node:util";

const Run=promisify(execFile);
async function Stamp(file) {
  const stat=await fs.stat(file,{bigint:true});
  return [file,stat.size,stat.mtimeNs,stat.ctimeNs].join(":");
}

// Mounted worktrees and static --root directories are served as snapshots.
// Only the checkout that started LocalPreview is permitted to run its importer.
export function PrepareEncounterLibraryRequest(root) {
  const project=path.join(root,"Taierzhuang1938"),tools=path.join(project,"AdvancedTools");
  const script=path.join(tools,"Script_EncounterLibrary.mjs"),index=path.join(tools,"Library/Data_Cast.json");
  const jobs=new Map(),terrainChecks=new Map();
  let castRevision,closeWatch;
  function Import(type,extraArgs=[]) {
    const jobKey=extraArgs.length?`${type}:${extraArgs.join(":")}`:type;
    if(!jobs.has(jobKey)){
      const job=Run(process.execPath,[script,type,...extraArgs],{cwd:root,windowsHide:true});
      jobs.set(jobKey,job.finally(()=>jobs.delete(jobKey)));
    }
    return jobs.get(jobKey);
  }
  async function CastInputStamp() {
    const files=[script,path.join(project,"Data_PublishPathRules.json"),
      path.join(project,"Data_XBotCharacters.mjs"),path.join(project,"Script_StrictTexturePublish.mjs"),
      path.join(project,"Script_StrictTextureRules.mjs"),path.join(project,"Script_TextureImportBuild.mjs"),
      path.join(project,"Script_TextureImportRules.mjs"),path.join(project,"Script_TextureImportPixels.mjs"),
      path.join(project,"Script_PublishAssetPaths.mjs"),path.join(project,"Script_PublishCache.mjs"),
      path.join(root,"package.json")];
    const sourceDir=path.join(project,"Model/Character");
    for(const name of (await fs.readdir(sourceDir)).sort())if(name.endsWith(".glb"))files.push(path.join(sourceDir,name));
    return (await Promise.all(files.map(Stamp))).join("|");
  }
  async function CastOutputStamp() {
    const files=[index];
    const manifest=JSON.parse(await fs.readFile(index,"utf8"));
    if(manifest.version!==2||manifest.importer!=="strict-publish-rules"||!manifest.models)throw Error("Outdated character library manifest");
    for(const {file} of Object.values(manifest.models)) {
      if(!/^[a-f0-9]{64}\.glb$/.test(file))throw Error("Invalid character library filename");
      const product=path.join(tools,"Library/Cast",file);
      files.push(product,product+".json");
    }
    return (await Promise.all(files.map(Stamp))).join("|");
  }
  async function CastStamp() {
    const [inputs,outputs]=await Promise.all([CastInputStamp(),CastOutputStamp()]);
    return inputs+"||"+outputs;
  }
  async function Handle(route,file){
    if(route==="/Taierzhuang1938/AdvancedTools/Library/Data_Cast.json"){
      let revision=await CastStamp().catch(()=>null);
      for(let attempt=0;(!revision||revision!==castRevision)&&attempt<3;attempt++) {
        const inputsBefore=await CastInputStamp();
        await Import("cast");
        const [inputsAfter,outputsAfter]=await Promise.all([CastInputStamp(),CastOutputStamp()]);
        revision=inputsAfter+"||"+outputsAfter;
        if(inputsAfter===inputsBefore)castRevision=revision;
      }
      if(revision!==castRevision)throw Error("Character inputs changed during import");
      return true;
    }
    const terrainMatch=/^\/Taierzhuang1938\/AdvancedTools\/Library\/Terrain\/([a-f0-9]{64})\.bin\.gz$/.exec(route);
    if(terrainMatch){
      const stamp=await Stamp(file).catch(()=>null);
      if(!stamp||terrainChecks.get(file)!==stamp){
        await Import("terrain",["--key",terrainMatch[1]]);
        const verified=await Stamp(file).catch(()=>null);
        if(!verified)return false;
        terrainChecks.set(file,verified);
      }
      return true;
    }
    if(route==="/Taierzhuang1938/AdvancedTools/Tool_LevelFlow.html"){
      if(!closeWatch){
        try {
          closeWatch=WatchEncounterImports(project,async type=>{
            await jobs.get(type)?.catch(()=>{});
            await Import(type);
          });
        } catch(error) {console.warn("[Encounter Library]",error.message);}
      }
      // Begin missing imports while the browser reads the editor and scene.
      for(const [type,asset] of [["cast",index],["terrain",path.join(tools,"Library/Terrain")]]){
        try {await fs.access(asset);} catch {
          Import(type).catch(error=>console.warn("[Encounter Library]",error.message));
        }
      }
    }
    return false;
  }
  Handle.close=()=>closeWatch?.();
  return Handle;
}
