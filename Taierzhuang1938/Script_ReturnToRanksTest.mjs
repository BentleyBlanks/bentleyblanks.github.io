// node Taierzhuang1938/Script_ReturnToRanksTest.mjs
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {CompileEncounterVariant,ENCOUNTER_DEFAULT_VARIANT_ID} from "./Script_EncounterVariants.mjs";
import {EncounterCanPlay,EncounterPlayPlan,ResolveEncounterStageStart,EncounterCutsceneAt} from "./Script_EncounterPlayPlan.mjs";
import {CreateEncounterPlayPhase} from "./Script_EncounterPlayScene.mjs";
import {RecordedLines,RANKS_CHAPTERS,NextChapter} from "./Script_RanksCampaign.mjs";
import {ValidateScene,DecodeSceneHeights,BlockoutDocFromScene} from "./Script_SceneDoc.mjs";
import {GridSampler} from "./Script_SceneTrenches.mjs";
import {GroupPath,ValidateEncounterDocument} from "./Scenes/FirstLevelEncounter/Script_LevelFlowEncounter.mjs";

const bytes=file=>readFileSync(new URL(file,import.meta.url));
const json=file=>JSON.parse(bytes(file).toString());
assert.equal(ENCOUNTER_DEFAULT_VARIANT_ID,"L1_BeishaheMerged");
assert.deepEqual(RANKS_CHAPTERS.map(s=>s.standalone.chapter),[1,2,3,4,5,6]);
assert.equal(new Set(RANKS_CHAPTERS.map(s=>s.storageKey)).size,6);
let total=0,voices=0;
const obstructed=(from,to,objects)=>{
  const length=Math.hypot(from[0]-to[0],from[1]-to[1]);
  return objects.some(o=>{
    if(o.solid!==true||!o.size||o.size[1]<2)return false;
    const a=-(o.yawDeg||0)*Math.PI/180;
    const n=Math.ceil(length/.12);
    for(let i=1;i<n;i++){
      const x=from[0]+(to[0]-from[0])*i/n-o.pos[0],z=from[1]+(to[1]-from[1])*i/n-o.pos[2];
      if(Math.abs(x*Math.cos(a)+z*Math.sin(a))<o.size[0]/2&&Math.abs(z*Math.cos(a)-x*Math.sin(a))<o.size[2]/2)return true;
    }
    return false;
  });
};
for(const [index,spec] of RANKS_CHAPTERS.entries()){
  const v=CompileEncounterVariant(spec.id),phase=CreateEncounterPlayPhase({variantId:v.id,campaign:true});
  assert(phase.standalone);
  assert.equal(phase.encounterVariant,v.id);
  assert.equal(NextChapter(spec),RANKS_CHAPTERS[index+1]);
  const base="./Scenes/"+spec.scene+"/",scene=json(base+"Scene_"+spec.scene+".json");
  assert.equal(json(base+"Environment_"+spec.scene+".json").scene,spec.scene);
  const validation=ValidateScene(scene);
  assert(validation.ok,validation.errors.join("\n"));
  const heights=DecodeSceneHeights(bytes(base+scene.terrain.file),scene.terrain);
  const ground=GridSampler(scene.terrain,heights);
  assert(BlockoutDocFromScene(scene,heights,{level:spec.scene}));
  for(const path of spec.stampPaths)assert(bytes(path).length,path);
  const doc=ValidateEncounterDocument(structuredClone(v.defaultDocument),v.timeline);
  const entry=ResolveEncounterStageStart(v);
  assert.equal(entry.opening,false);
  assert.equal(entry.beat,v.timeline[0]);
  assert.equal(doc.triggers.filter(t=>t.id.startsWith("Arrival_")).length,v.timeline.length);
  for(const b of v.timeline){
    assert(EncounterCanPlay(b.start,v));assert.equal(EncounterCutsceneAt(b.start,v),null);
    assert.equal(ResolveEncounterStageStart(v,b.id).beat,b);
    const plan=new EncounterPlayPlan(doc,b.start,v);
    assert.equal(plan.beat.id,b.id);
    const area=plan.Area();
    assert.deepEqual(area.center,b.zone.slice(0,2));
    if(b.require.action){
      assert(!plan.CanInteract([999,999]));
      assert(plan.CanInteract(area.center));
    }
    plan.Step(180,[999,999],new Set());
    assert.equal(plan.beat.id,b.id,"timeout must not replace a player action");
    assert.equal(plan.completed,false);
    const frame=v.evaluate(b.start+b.duration*.55,doc);
    assert.equal(frame.beat.id,b.id);
    assert.equal(frame.actors.filter(a=>a.id==="player").length,1);
    assert.equal(new Set(frame.actors.map(actor=>actor.id)).size,frame.actors.length);
    assert.deepEqual(frame,v.evaluate(frame.time,doc));
    for(const [x,z] of [...b.p,...frame.actors.map(a=>a.p)]){
      assert(Number.isFinite(ground(x,z)));
      assert(x>=scene.bounds.minX&&x<=scene.bounds.maxX&&z>=scene.bounds.minZ&&z<=scene.bounds.maxZ,b.id);
    }
    total++;
  }
  for(const group of doc.groups.filter(g=>g.side==="enemy")){
    const b=v.BeatById(group.beat);
    const arrival=v.timeline[v.timeline.indexOf(b)-1].zone;
    for(let i=0;i<group.count;i++){
      const start=GroupPath(group,i)[0];
      for(const offset of [[0,0],[.9,0],[-.9,0],[0,.9],[0,-.9]]){
        const eye=[arrival[0]+offset[0],arrival[1]+offset[1]];
        assert(obstructed(eye,start,scene.objects),group.id+" spawn is exposed at "+eye);
      }
    }
  }
  for(const voice of RecordedLines(v.timeline)){
    const [set,name,id]=voice.ref.split(".");
    const records=json("./Blockout/FirstLevel"+set+".voice.json").scenes.flatMap(s=>s.lines);
    const line=records.find(l=>l.id===name+"."+id);
    assert.equal(line.subtitle,voice.text,"cue subtitle must match its existing recording");
    assert.equal(voice.file,line.file);
    assert.equal(voice.version,line.sha256.slice(0,8));
    assert.equal(createHash("sha256").update(bytes(voice.file)).digest("hex"),line.sha256);
    voices++;
  }
  const edited=structuredClone(doc);
  edited.triggers[0].area.center[0]+=.6;
  assert.notDeepEqual(new EncounterPlayPlan(edited,0,v).Area(),new EncounterPlayPlan(undefined,0,v).Area());
}
assert.equal(total,51);
assert.equal(CompileEncounterVariant(RANKS_CHAPTERS[0].id).playConfig.rescue.flights.length,6);
assert.equal(voices,8);
console.log("Return to Ranks: 6 playable entries, "+total+" gates, "+voices+" existing recordings verified");
