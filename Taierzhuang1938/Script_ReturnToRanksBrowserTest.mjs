// Run the actual campaign in one browser tab with a deterministic frame clock.
// No teleports, invulnerability, scene skips, injected flags or scripted deaths.
import {LaunchBrowser} from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import {CompileEncounterVariant,ENCOUNTER_VARIANTS} from "./Script_EncounterVariants.mjs";
import {RecordedLines} from "./Script_RanksCampaign.mjs";
import assert from 'node:assert/strict';
import {ServeRoot} from "./Script_DevServer.mjs";
import {fileURLToPath} from "node:url";
import fs from "node:fs";
const root=fileURLToPath(new URL("../",import.meta.url));
const captures=fileURLToPath(new URL("./_shots/Ranks/",import.meta.url));
fs.mkdirSync(captures,{recursive:true});
const server=await ServeRoot(root,0);
const address="http://127.0.0.1:"+server.address().port;
const browser=await LaunchBrowser();
const page=await browser.newPage({viewport:{width:1920,height:1080}});
let error="";
page.setDefaultTimeout(200000);
const list=ENCOUNTER_VARIANTS.filter(s=>s.standalone);
await page.addInitScript(()=>{
 if(location.search.includes("whitebox=p012")){
   const url=new URL(location.href);url.searchParams.set("manual","1");history.replaceState(null,"",url.href);
 }
 localStorage.setItem('tengxian1938_audio_v1',JSON.stringify({master:0}));
});
page.on("pageerror",e=>{error=String(e.stack);console.log("ERROR",error.slice(0,530))});
page.on("console",m=>{if(m.type()==="error"||m.text().includes('没有这一档'))console.log(m.type(),m.text().slice(0,124))});
async function Walk(spec){
 const chapter=spec.standalone.chapter;
 const variant=CompileEncounterVariant(spec.id);
  const shot=async id=>{await page.evaluate(()=>Tengxian.StepFrames(1,1/60,true));await page.screenshot({path:captures+"Chapter"+chapter+"_"+id+".png"})};
   console.log("Loading",chapter,spec.id);
   await page.waitForFunction(()=>window.Tengxian?.state.ready||window.Tengxian?.Debug.EncounterPlay?.State()?.error||document.body.innerText.includes("重 试"),null,{timeout:450000});
   console.log("Boot",await page.evaluate(()=>[location.href,Tengxian.state.menu,Tengxian.state.running,document.getElementById("bootStart").disabled]));
   if(!await page.evaluate(()=>Tengxian.state.running)){
     await page.screenshot({path:captures+"Boot"+chapter+".png"});
     await page.locator("#bootStart").click({timeout:10000});
   }
   await page.waitForFunction(()=>Tengxian.state.running,null,{timeout:8000});
   const info=await page.evaluate(()=>({msg:document.body.innerText.slice(-180),brief:Tengxian.Debug.EncounterPlay?.State()?.error,manifest:Tengxian.Debug.EncounterPlay?.State()?.missingCharacters}));
   assert(!error&&!info.brief,info.brief||error);assert.deepEqual(info.manifest,[]);
   await page.evaluate(()=>Tengxian.StepFrames(4,1/30,false));
   await shot("start");
   assert.equal(await page.evaluate(()=>Tengxian.Debug.EncounterPlay.State().variant),spec.id);
   assert.equal(await page.evaluate(()=>Tengxian.player.debug?.invincible||false),false);
   if(chapter===1||chapter===3){
    console.log("median render ms",await page.evaluate(()=>{
      const g=Tengxian,r=g.renderer?.getContext?.(),records=[];
      for(let i=0;i<17;i++){
        const before=performance.now();g.StepFrames(1,1/60,true);
        r?.finish();if(i>=4)records.push(performance.now()-before);
      }
      return {clock:records.sort((a,b)=>a-b)[6],res:[g.canvas?.width||g.renderer?.domElement?.width,g.canvas?.height||g.renderer?.domElement?.height],sound:g.audio?.ctx?.state};
    }));
   }
   const loaded=await page.evaluate(keys=>keys.filter(key=>Tengxian.audio.voiceBank.has(key)),RecordedLines(variant.timeline).map(item=>item.key));
   assert.equal(loaded.length,RecordedLines(variant.timeline).length,"Existing dialogue recordings decoded");
   const visited=[],voices=new Set();
   let checkpoint=0;
   for(const b of variant.timeline){
    let stats;
    for(let trial=0;trial<4;trial++){
    stats=await page.evaluate(beat=>{
      const g=Tengxian,D=g.Debug,api=D.EncounterPlay,key=(code,v)=>D.Key("Key"+code,v),pl=g.player;
      const step=n=>g.StepFrames(n,1/30,false),current=()=>api.MissionState();
      if(beat.id!==current().beat)return {blocked:"unexpected entry",id:current().beat};
      if(!!(beat.crouch||beat.coverS)!==(pl.stance!=="stand"))D.Key('KeyC');
      if(beat.holdS)step(145);
      let idx=1,n=0,held=false;
      while(n<440&&current().beat===beat.id&&!current().completed&&!current().failed){
        const p=pl.position,to=beat.p[Math.min(idx,beat.p.length-1)],dist=Math.hypot(p.x-to[0],p.z-to[1]);
        const forward=dist>.52&&!beat.clear;
        if(!forward&&idx+1<beat.p.length){idx++;continue}
        if(forward){pl.yaw=Math.atan2(p.x-to[0],p.z-to[1]);pl.pitch=beat.load?-.19:-.06}
        key("W",forward);
        if(!forward&&!held&&(beat.require.action||beat.act)){key("F",true);held=true}
        if(beat.clear){
          const active=api.Actors().filter(a=>a.alive&&beat.clear.includes(a.group));
          if(active.length&&n%2===0){
            const [x,y,z]=active[0].position;
            pl.yaw=Math.atan2(p.x-x,p.z-z);pl.pitch=Math.atan2(y+1.22-pl.EyePosition.y,Math.hypot(p.x-x,p.z-z));
            D.Mouse(0,true);
          }else D.Mouse(0,false);
          if(!g.state.ammo)D.Key("KeyR");
        }
        if(pl.bleeding>0&&pl.bandages>0&&!pl.Busy)D.Key("KeyB");
        step(3);n++;
      }
      if(beat.clear)D.Mouse(0,false);
      key("W",false);key("F",false);
      const s=current(),p=g.player,doc=api.State();
      return {id:beat.id,next:s.beat,hp:p.health,died:!!s.failed&&p.health<=0,finished:doc.completedBeats.includes(beat.id),pos:p.position.toArray().map(v=>v.toFixed(1)),stance:p.stance,ranks:s.ranks,relay:s.relay,
        blocked:n>=440||s.failed||!g.state.running||(!s.completed&&s.beat===beat.id),ready:s.completed,
        carry:g.carry.Phase,wait:s.waiting,extra:n>=440||s.failed?{a:api.Actors(),t:document.body.innerText.slice(0,220)}:undefined};
    },b);
    for(const ref of stats.ranks?.played||[])voices.add(ref);
    if(!stats.died||trial===3||error)break;
    const retry=await page.evaluate(()=>{
      const api=Tengxian.Debug.EncounterPlay;
      const ok=api.Retry();Tengxian.StepFrames(2,1/60,false);
      return {ok,beat:api.State().startBeat,failed:api.State().failed};
    });
    assert.deepEqual(retry,{ok:true,beat:b.id,failed:false},"retry at the same gameplay gate");
    checkpoint=visited.length;
    console.log("Retry after death",chapter,b.id,trial+1);
    }
    console.log(chapter,stats.id,stats.next,stats.pos,stats.stance,stats.carry,stats.blocked?"BLOCKED "+JSON.stringify(stats):"OK");
    if(b.take||b.clear||b.holdS||b.put||b.crouch||b.caption||stats.blocked)await shot(b.id);
    if(stats.blocked||error)throw Error('blocked at '+b.id+" "+error);
    assert(stats.finished,"the plan must acknowledge this exact beat");
    visited.push(b.id);
    if(b.take==="partner")assert(stats.ranks.paired,"the two-person carry is active");
    if(b.holdS)assert(stats.relay.carrying&&stats.relay.hands,"stretcher grips and movement linked");
    if(b.take&&b.take!=="partner")assert(stats.ranks.hands,"load uses two-handed rig");
   }
   const final=await page.evaluate(()=>{const g=Tengxian,s=g.Debug.EncounterPlay.State();return {completed:s.completed,done:s.completedBeats.length,visible:!document.querySelector('.ranksEnd').hidden, carry:g.carry.Active,save:localStorage.getItem('tengxian1938_return_to_ranks_v1')}});
   console.log('Done',spec.id,"recordings",voices.size,"/",loaded.length,final);
   assert.deepEqual([...voices].sort(),loaded.sort(),"all annotated voice cues reached playback");
   assert.deepEqual(visited,variant.timeline.map(beat=>beat.id));
   assert.equal(final.done,variant.timeline.length-checkpoint);
   assert(final.completed&&final.visible&&!final.carry);
   const saved=JSON.parse(final.save);
   assert.equal(saved.id,list[chapter]?.id||spec.id);
   assert.equal(saved.finished,chapter===list.length);
   await page.waitForTimeout(1850);await shot('done');


}
try{
 await page.goto(address+"/Taierzhuang1938/ReturnToRanks.html");
 const offset=Number(process.argv.find(a=>a.startsWith("--from="))?.split("=")[1]||1)-1;
 assert(offset>=0&&offset<list.length);
 if(!offset){
   await page.locator("#start").click();
   await page.locator("#skip").click();
 }else await page.locator(".chapter").nth(offset).click();
 for(const spec of list.slice(offset)){
   await page.waitForURL(u=>u.searchParams.get("variant")===spec.id,{waitUntil:"domcontentloaded"});
   await Walk(spec);
   console.log("next",await page.locator(".ranksEnd button").first().innerText());
   await page.keyboard.press("Enter");
 }
 await page.waitForURL("**/ReturnToRanks.html",{timeout:20000});
 console.log("Returned to menu");
}finally{await browser.close();server.close()}
