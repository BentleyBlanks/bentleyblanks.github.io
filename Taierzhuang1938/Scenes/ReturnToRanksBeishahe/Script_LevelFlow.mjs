import { RESCUE_FLOW as flow } from "./Data_LevelFlow.mjs";
import { ENCOUNTER_PLAY } from "../FirstLevelEncounter/Data_Play.mjs";
import { ENCOUNTER_SCHEMA, CompileEncounters, SampleEncounters } from "../FirstLevelEncounter/Script_LevelFlowEncounter.mjs";
import { SampleFlowDialogue } from "../FirstLevelEncounter/Script_LevelFlowDialogue.mjs";
import { Clamp, SampleBeatRoute, SampleRoute } from "../FirstLevelEncounter/Script_LevelFlowGeometry.mjs";

function Offset(p, yaw, length) {
  return [p[0]-Math.sin(yaw)*length, p[1]-Math.cos(yaw)*length];
}

function Heading(a,b) {
  return Math.atan2(a[0]-b[0],a[1]-b[1]);
}

// Actors with authored poses remain puppets. Reinforcements created in Designer
// go through the normal encounter document and AI instead.
function Person(id,p,pose,heading) {
  return {id, name:flow.names[id], p, pose, side:"friend", kind:"person", puppet:true, unarmed:true, heading:-heading};
}

function SampleCast(beat,progress,player,anchors) {
  const cfg=flow.handoff;
  const up=beat.load==="carry", down=beat.load==="down";
  const foot=up?player:down?anchors.drop:anchors.lift;
  const ahead=SampleBeatRoute(beat,Math.min(1,progress+.12));
  const yaw=up?Heading(SampleBeatRoute(beat,Math.max(0,progress-.03)),ahead):down?0:Heading(cfg.foot,cfg.head);
  const center=Offset(foot,yaw,cfg.distance);
  const head=Offset(foot,yaw,2*cfg.distance);
  const partner=beat.buddy?SampleRoute(beat.buddy,Clamp(progress*1.6,0,1)):head;
  const facing=up?yaw:beat.buddy&&progress<.62?Heading(partner,beat.buddy.at(-1)):Heading(partner,player);
  return [
    {id:"player",name:flow.names.player,side:"player",kind:"person",p:player,pose:beat.pose},
    Person("partner",partner,beat.buddyPose||"stand",facing),
    {...Person("patient",center,"wounded",yaw),kind:"quilt",carried:up},
    {id:"litter",name:flow.names.litter,side:"friend",kind:"litter",p:center,pose:"stand",heading:-yaw,carried:up},
    ...flow.helpers.map(a=>Person(a.id,a.at,a.pose,a.heading)),
  ];
}

export function CompileRescueFlow(spec,timeline,stages,duration) {
  const triggers=timeline.map(beat=>({
    id:"Arrival_"+beat.id,label:beat.title,beat:beat.id,endBeat:beat.id,
    mode:"area",delay:0,area:{shape:"circle",center:beat.zone.slice(0,2),size:[beat.zone[2]*2,beat.zone[2]*2]},
  }));
  const defaultDocument={schema:ENCOUNTER_SCHEMA,id:spec.id,revision:spec.revision,triggers,groups:[],annotations:[]};
  const mapped=fn=>Object.fromEntries(timeline.map(beat=>[beat.id,fn(beat)]));
  const dialogue=mapped(beat=>beat.lines.map(([at,duration,actor,text])=>({at,duration,actor,text})));
  const playConfig={
    ...ENCOUNTER_PLAY,openingHandoffBeat:null,openingSegments:{},scene:spec.scene,firstPlayableBeat:timeline[0].id,
    casts:flow.casts,music:flow.music,ambience:flow.ambience,
    environment:{...ENCOUNTER_PLAY.environment,dayHour:13,duskBeat:"99"},
    ui:{...ENCOUNTER_PLAY.ui,complete:flow.handoff.finish,event:"等待同伴",interact:"F · 交互",stop:flow.handoff.endNote},
    actionLabels:flow.actions,gates:mapped(beat=>beat.require),
    reachByBeat:mapped(beat=>beat.zone[2]),reachM:1.8,
    guidance:{},beatTimelines:{},signals:[],missionAreas:{},rescue:flow.handoff,
  };
  const cache=new WeakMap();
  const evaluate=(at,doc=defaultDocument)=>{
    const time=Clamp(Number.isFinite(at)?at:0,0,duration);
    const beat=timeline.find(b=>time<b.end)||timeline.at(-1);
    const stage=stages.find(s=>s.id===beat.stage);
    const progress=Clamp((time-beat.start)/beat.duration,0,1);
    const player=SampleBeatRoute(beat,progress);
    if(!cache.has(doc))cache.set(doc,CompileEncounters(doc,timeline));
    const compiled=cache.get(doc);
    const anchor=action=>{
      const b=timeline.find(b=>b.require.action===action);
      return compiled.triggers.find(t=>t.id==="Arrival_"+b.id)?.area.center||b.p.at(-1);
    };
    const anchors={lift:anchor("lift"),drop:anchor("lower")};
    const actors=SampleCast(beat,progress,player,anchors);
    const encounter=SampleEncounters(compiled,time,actors,t=>{
      const b=timeline.find(item=>t<item.end)||timeline.at(-1);
      const f=Clamp((t-b.start)/b.duration,0,1);
      return SampleCast(b,f,SampleBeatRoute(b,f),anchors);
    });
    actors.push(...encounter.actors);
    const area=compiled.triggers.find(t=>t.id==="Arrival_"+beat.id)?.area;
    const effects=[...encounter.effects];
    for(const [when,x,z] of beat.impacts||[]){
      const age=time-beat.start-when;
      if(age>=0&&age<2.6)effects.push({kind:"explosion",p:[x,z],phase:age/2.6});
    }
    return {time,beat,stage,progress,player,actors,effects,dialogue:SampleFlowDialogue(beat,time,actors,dialogue),
      spawns:encounter.groups,groups:encounter.groups,triggers:encounter.triggers,
      zone:area?{p:area.center,radius:area.size[0]*.5,condition:beat.gate,active:progress>=.75}:null,
      nearest:Infinity,stretchersPassed:null,defenseWarning:null,stealth:{active:false,soft:false,noFire:false},
      missionArea:null,signals:[],customSignals:true,nightBlend:0};
  };
  return {id:spec.id,spec,stages,timeline,duration,BeatById:id=>timeline.find(b=>b.id===id),
    defaultDocument,playConfig,cinematics:[],sourceInfo:flow.source,sourceExcerpts:mapped(b=>b.passage),
    artillery:[],mortarBarrages:[],rearguard:null,stealthPlan:null,surfaceAt:()=>null,evaluate};
}
