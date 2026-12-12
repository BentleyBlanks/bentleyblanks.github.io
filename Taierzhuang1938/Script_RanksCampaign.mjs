// Shared between the independent chapter menu and gameplay. Never write
// Return to Ranks progress to the original CH1_NanLu campaign slot.
import { ENCOUNTER_VARIANTS } from "./Data_EncounterVariants.mjs";
import { RANKS_UI } from "./Data_RanksCampaign.mjs";

export function RecordedLines(timeline){
  return timeline.flatMap(beat=>(beat.lines||[]).filter(row=>row[4]).map(([at,,actor,text,ref])=>{
    const [set,scene,number]=ref.split(".");
    return {key:"Ranks."+ref,kind:"story",at,actor,text,ref,version:RANKS_UI.voiceVersions[ref],
      gain:10**((RANKS_UI.voiceTrimDb[ref]||0)/20),
      file:"./Audio/Blockout"+set+"/AudioVoice_Blockout"+set+scene+"_"+number+".mp3",analyzeSpeech:true};
  }));
}

export const RANKS_CHAPTERS=ENCOUNTER_VARIANTS.filter(v=>v.standalone?.chapter);
export const RANKS_SAVE="tengxian1938_return_to_ranks_v1";
export function RanksSave(){
  try {
    const data=JSON.parse(localStorage.getItem(RANKS_SAVE));
    const level=RANKS_CHAPTERS.find(v=>v.id===data?.id);
    if(level)return {id:level.id,beat:String(data.beat||""),finished:!!data.finished};
  } catch {}
  return null;
}
export function MarkRanks(id,beat="",finished=false){
  try{localStorage.setItem(RANKS_SAVE,JSON.stringify({id,beat,finished}))}catch{}
}
export function RanksLink(spec,beat=""){
  const url=new URL("./",import.meta.url);
  url.searchParams.set("whitebox","p012");
  url.searchParams.set("variant",spec.id);
  url.searchParams.set("menu","0");
  if(beat)url.searchParams.set("missionStage",beat);
  return url.href;
}
export function NextChapter(spec){
  return RANKS_CHAPTERS.find(v=>v.standalone.chapter===spec.standalone.chapter+1);
}
