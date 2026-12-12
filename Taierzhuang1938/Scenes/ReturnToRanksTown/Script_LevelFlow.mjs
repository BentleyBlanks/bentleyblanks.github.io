// Shared chronology for Encounter Designer, in-editor Play and campaign.
import { TOWN_CHAPTERS } from "./Data_LevelFlow.mjs";
import { VILLAGE_CHAPTERS } from "../ReturnToRanksVillage/Data_LevelFlow.mjs";
import { ENCOUNTER_PLAY } from "../FirstLevelEncounter/Data_Play.mjs";
import { ENCOUNTER_SCHEMA, CompileEncounters, SampleEncounters } from "../FirstLevelEncounter/Script_LevelFlowEncounter.mjs";
import { SampleFlowDialogue } from "../FirstLevelEncounter/Script_LevelFlowDialogue.mjs";
import { Clamp, SampleBeatRoute, SampleRoute } from "../FirstLevelEncounter/Script_LevelFlowGeometry.mjs";

import { RANKS_UI } from "../../Data_RanksCampaign.mjs";
const {names,casts}=RANKS_UI;
const civilians=["old","young","villager","local","other"];
const idOf=n=>String(n).padStart(2,"0");
const heading=(a,b)=>-Math.atan2(a[0]-b[0],a[1]-b[1]);
const sourceUrl="https://ks3-cn-beijing.ksyun.com/attachment/b1a9f551fb36af74de7926b2ba283874";
export function ChapterFlow(id){return TOWN_CHAPTERS[id]||VILLAGE_CHAPTERS[id]}

export function ChapterParts(chapter){
  const counts={};
  const beats=chapter.beats.map((b,i)=>{
    const from=i?chapter.beats[i-1].to:chapter.start;
    const p=[from,...b.via||[],b.to], stage=idOf(b.stage);
    const id=stage+String.fromCharCode(107+(counts[stage]||0));counts[stage]=(counts[stage]||0)+1;
    const text=(b.lines||[]).map(([, ,speaker,line])=>names[speaker]+"：「"+line+"」").join("");
    return {...b,id,stage,p,duration:b.seconds,title:b.name,pose:b.crouch?"kneel":b.load?"carry":"walk",
      passage:[b.caption,b.sub,b.line,b.archive,text||b.task].filter(Boolean).join("　"),
      zone:[...b.to,b.radius|| (b.act?1.84:2.3)],gate:b.act||b.task,threat:b.clear?"东关守备":"",exit:b.task,
      hour:b.night||chapter.hour,lookAt:b.lookAt||p[1],
      require:{...(b.act?{action:id}:b.clear?{clear:b.clear}:{area:true}),
        ...(b.load||b.take||b.hold||b.linger||b.crouch?{event:"chapterAction"}:{})}};
  });
  const stages=chapter.labels.map((title,i)=>{
    const id=idOf(i+1),p=beats.filter(b=>b.stage===id).flatMap(b=>b.p),x=p.map(q=>q[0]),z=p.map(q=>q[1]);
    return {id,title,bounds:[Math.min(...x)-10,Math.max(...x)+16,Math.min(...z)-10,Math.max(...z)+10],status:"试演"};
  });
  return {beats,stages};
}

function Cast(chapter,beat,progress,player) {
  const actors=[{id:"player",name:beat.role||names.player,side:"player",kind:"person",p:player,pose:beat.pose}];
  const add=(id,p,pose="stand",yaw=heading(p,player))=>{
    const civilian=civilians.includes(id);
    actors.push({id,p,pose,name:names[id],heading:yaw,side:civilian?"civilian":"friend",
      kind:pose==="wounded"?"quilt":id==="young"?"child":"person",puppet:true,unarmed:civilian||id==="partner"||id==="clerk"});
  };
  for(const [id,x,z,yaw,pose] of chapter.still||[])add(id,[x,z],pose,yaw);
  if(beat.crowd)for(const a of actors)if(a.id==="help")a.name="罗班长";
  if(beat.buddy)add("partner",beat.buddy,beat.buddyPose);
  if(beat.escort){
    const from=SampleBeatRoute(beat,Math.max(0,progress-.1)),to=SampleBeatRoute(beat,Math.min(1,progress+.1));
    const yaw=heading(from,to),c=Math.cos(yaw),s=Math.sin(yaw),forward=beat.behind?-1.8:2.05;
    add("partner",[player[0]+s*forward+c*1.1,player[1]-c*forward+s*1.1],"walk",yaw);
  }
  if(beat.load==="partner")add("partner",player);
  if(beat.load==="board")add("passenger",player,"wounded");
  for(const [id,a,b,seconds] of beat.crowd||[]){
    const f=Clamp(progress*beat.duration/seconds,0,1);
    add(id,SampleRoute([a,b],f),f<1?"walk":"stand",heading(a,b));
  }
  return actors;
}

export function CompileChapter(spec,chapter,timeline,stages,duration){
  const triggers=timeline.map(b=>({id:"Arrival_"+b.id,label:b.title,beat:b.id,endBeat:b.id,mode:"area",delay:0,
    area:{shape:"circle",center:b.zone.slice(0,2),size:[b.zone[2]*2,b.zone[2]*2]}}));
  // Reuse the same editable groups and trigger model as the existing campaign.
  const groups=(chapter.groups||[]).map(g=>{
    const beat=timeline[g.at], triggerId="Trigger_"+g.id;
    triggers.push({id:triggerId,label:g.label,beat:beat.id,endBeat:beat.id,mode:"time",delay:0,
      area:{shape:"circle",center:beat.p[0],size:[8,8]}});
    return {id:g.id,label:g.label,beat:beat.id,endBeat:beat.id,triggerId,enabled:true,side:g.side,
      target:g.side==="friend"?"enemy":"player",area:{shape:"circle",center:g.from,size:[1.5,1.5]},route:g.route,
      spawnOffsets:Array.from({length:g.count},(_,i)=>[(i-1)*.58,0]),
      // Keep one editable polyline per group. No per-slot route can mask a
      // change to the encounter document in the editor.
      entryCorridor:g.side==="enemy"?{toWaypoint:1,width:4.5}:null,
      count:g.count,interval:.42,maxAlive:g.count,lifetime:120,speed:2,behavior:"advance",note:"缩编演出，人数并非史料数字"};
  });
  const defaultDocument={schema:ENCOUNTER_SCHEMA,id:spec.id,revision:spec.revision,triggers,groups,annotations:[]};
  const table=fn=>Object.fromEntries(timeline.map(b=>[b.id,fn(b)]));
  const lines=table(b=>(b.lines||[]).map(([at,duration,actor,text])=>({at,duration,actor,text})));
  const playConfig={...ENCOUNTER_PLAY,openingHandoffBeat:null,openingSegments:{},chapter,scene:spec.scene,firstPlayableBeat:timeline[0].id,casts,
    ui:{...ENCOUNTER_PLAY.ui,complete:chapter.finish,stop:chapter.after,event:RANKS_UI.wait},
    music:Object.fromEntries(stages.map((s,i)=>[s.id,chapter.music[i]])),
    ambience:Object.fromEntries(stages.map((s,i)=>[s.id,chapter.ambience[i]])),
    environment:{...ENCOUNTER_PLAY.environment,dayHour:chapter.hour,duskBeat:"99"},
    actionLabels:table(b=>b.act||b.task),gates:table(b=>b.require),
    reachByBeat:table(b=>b.zone[2]),reachM:1.8,guidance:{},beatTimelines:{},missionAreas:{},
    signals:timeline.flatMap(b=>[...(b.signals||[]),...(b.load==="board"?["BoardInUse"]:[])].map(id=>({beat:b.id,id})))};
  const cache=new WeakMap();
  function sample(t){
    const beat=timeline.find(b=>b.end>t)||timeline.at(-1);
    const progress=Clamp((t-beat.start)/beat.duration,0,1);
    const player=SampleBeatRoute(beat,progress);
    return {beat,progress,player,actors:Cast(chapter,beat,progress,player)};
  }
  function evaluate(at,doc=defaultDocument){
    const time=Clamp(Number.isFinite(at)?at:0,0,duration);
    if(!cache.has(doc))cache.set(doc,CompileEncounters(doc,timeline));
    const compiled=cache.get(doc);
    const {beat,progress,player,actors}=sample(time);
    const stage=stages.find(s=>s.id===beat.stage);
    const encounter=SampleEncounters(compiled,time,actors,t=>sample(t).actors);
    actors.push(...encounter.actors);
    const zone=compiled.triggers.find(t=>t.id==="Arrival_"+beat.id)?.area;
    return {time,beat,stage,progress,player,actors,effects:encounter.effects,
      spawns:encounter.groups,groups:encounter.groups,triggers:encounter.triggers,
      dialogue:SampleFlowDialogue(beat,time,actors,lines),
      zone:zone?{p:zone.center,radius:zone.size[0]/2,condition:beat.gate,active:progress>=.75}:null,
      nearest:Infinity,stretchersPassed:null,defenseWarning:null,stealth:{active:false,soft:false,noFire:false},
      missionArea:null,signals:[],customSignals:true,nightBlend:0};
  }
  return {id:spec.id,spec,timeline,stages,duration,defaultDocument,playConfig,evaluate,
    BeatById:id=>timeline.find(b=>b.id===id),cinematics:[],artillery:[],mortarBarrages:[],rearguard:null,
    sourceInfo:{title:chapter.name,revision:chapter.sourceNote,url:sourceUrl+"#page="+(parseInt(chapter.source)-60)},
    sourceExcerpts:table(b=>b.passage+"\n\n"+chapter.sourceNote),stealthPlan:null,surfaceAt:()=>null};
}
