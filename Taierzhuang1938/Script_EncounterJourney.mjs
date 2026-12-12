import * as THREE from "three";
import { InsideArea } from "./Scenes/FirstLevelEncounter/Script_LevelFlowGeometry.mjs";
import { NextChapter, MarkRanks, RanksLink, RecordedLines } from "./Script_RanksCampaign.mjs";
import { FirstLevelP012CarryView } from "./Script_FirstLevelP012CarryView.mjs";
import { RANKS_UI as ui } from "./Data_RanksCampaign.mjs";

const clamp=n=>Math.max(0,Math.min(1,n));
const XZ=player=>[player.position.x,player.position.z];
const props=ui.loads;
const show=(e,yes)=>{e.hidden=!yes};
function Element(type,parent,cls){
  const e=document.createElement(type);
  if(cls)e.className=cls;
  parent.append(e);return e;
}

// Nonblocking chapter slates, navigation and the campaign's own checkpoint.
export class RanksJourney {
  constructor(owner) {
    this.owner=owner;this.host=owner.host;
    this.root=Element("section",document.body,"ranksJourney");
    this.card=Element("div",this.root,"relayHeading");
    this.place=Element("b",this.card);this.sub=Element("span",this.card);
    this.marker=Element("div",this.root,"ranksMark");
    this.dot=Element("i",this.marker);this.distance=Element("span",this.marker);
    this.effort=Element("div",this.root,"ranksEffort");
    this.bar=Element("i",this.effort);
    this.reading=Element("div",this.root,"ranksReading");
    this.end=Element("div",this.root,"ranksEnd");
    this.endTitle=Element("h2",this.end);this.after=Element("p",this.end);
    this.source=Element("small",this.end);
    this.proceed=Element("button",this.end);
    this.proceed.onclick=()=>this.Continue();
    this.home=Element("button",this.end,"ranksHome");this.home.textContent=ui.home;
    this.home.onclick=()=>location.assign(new URL("./ReturnToRanks.html",import.meta.url));
    this.change=Element("div",this.root,"ranksChange");
    this.change.hidden=true;
    this.propRoot=new THREE.Group();this.host.scene.add(this.propRoot);
    this.anchor=new THREE.Group();
    this.anchor.name="FieldLoad";
    this.key=e=>{
      if(this.done&&!e.repeat&&(e.code==="Enter"||e.code==="KeyF")){
        e.preventDefault();this.Continue();
      }
    };
    window.addEventListener("keydown",this.key,true);
    this.vector=new THREE.Vector3();
    this.Reset();
  }
  get plan(){return this.owner.plan}
  get cfg(){return this.plan.config.chapter}
  get carry(){return this.host.ctx.carry}
  get HandsBusy(){return !!this.cfg?.quiet||!!this.carry?.load?.payload?.ranks}
  async LoadAudio(){
    const audio=this.host.audio;
    if(!audio?.ctx)return;
    const entries=RecordedLines(this.plan.variant.timeline).filter(row=>!audio.voiceBank.has(row.key));
    if(entries.length)await audio.LoadVoices("",entries);
  }
  Reset(){
    this.Speech(false);
    clearTimeout(this.delay);
    this.buddy=null;this.sway=0;this.stride=0;this.effortS=0;this.stepAt=0;this.riding=false;this.boardYaw=null;
    this.arms?.Update(0,{alive:false});
    document.body.classList.remove("ranksCivilian","ranksDone");
    for(const el of [this.end,this.card,this.marker,this.effort,this.reading])show(el,false);
    this.last=null;this.held=false;this.hold=0;this.phase="";this.done=false;
    this.lastTime=-1;this.taken=null;this.still=0;this.speakingUntil=0;
    this.voicesPlayed=0;this.voiceRefs=new Set();
    this.HideProp();
    if(this.carry?.load?.payload?.ranks)this.carry.Reset("restart");
  }
  HideProp(){
    this.propRoot.clear();this.propRoot.visible=false;
    this.plank?.geometry.dispose();this.plank?.material.dispose();this.plank=null;
  }
  Speech(on){
    if(this.ducked===on)return;
    this.host.audio?.SetDialogueDuck?.(on,{ambienceDb:-5,farDb:-3});
    this.ducked=on;
  }
  Dispose(){
    this.Reset();this.arms?.Dispose();this.propRoot.removeFromParent();this.root.remove();
    window.removeEventListener("keydown",this.key,true);
  }
  OnKey(detail){
    if(detail.code==="Blur"){this.held=false;this.hold=0;return}
    if(this.plan.completed){
      if(detail.down&&!detail.repeat&&(detail.code==="KeyF"||detail.code==="Enter"))this.Continue();
      return detail.code==="Escape"?undefined:true;
    }
    if(!this.cfg)return;
    if(this.cfg.quiet&&["KeyG","KeyV","KeyH","KeyB","KeyQ","Digit1","Digit2","Digit3"].includes(detail.code))return true;
    if(detail.code!=="KeyF")return;
    if(!detail.down){this.held=false;this.hold=0;return true}
    if(this.owner.paused||this.owner.failed||detail.repeat||!this.owner.ready)return true;
    if(!this.plan.CanInteract(XZ(this.host.player)))return true;
    if(this.plan.beat.hold)this.held=true;
    else this.Interact();
    return true;
  }
  Take(id){
    const [kind,label,model,width]=props[id];
    if(!this.carry.Begin(kind,{label,note:"",canDrop:false,payload:{ranks:id}}))return false;
    this.taken=id;
    this.HideProp();
    const record=this.host.battlefield.scenePropModels?.models.get(model);
    if(record){
      const object=record.root.clone(true);
      const scale=width/(record.size[0]||1);
      const group=new THREE.Group();group.add(object);
      object.position.sub(record.box.getCenter(new THREE.Vector3()));
      group.scale.setScalar(scale);this.propRoot.add(group);
    }
    if(id==="board"){
      const material=new THREE.MeshStandardMaterial({color:0x674831,roughness:1});
      this.plank=new THREE.Mesh(new THREE.BoxGeometry(.82,.085,2.2),material);
      this.plank.castShadow=true;this.propRoot.add(this.plank);
    }
    this.propRoot.visible=true;
    return true;
  }
  Interact(){
    const plan=this.plan,b=plan.beat;
    if(!plan.CanInteract(XZ(this.host.player)))return false;
    if(b.take&&!this.Take(b.take))return false;
    if(b.put){
      if(!this.carry.Carrying)return false;
      this.carry.load.canDrop=true;
      if(!this.carry.Drop("delivered"))return false;
    }
    this.host.audio?.Play?.("clothMove",{volume:.42});
    plan.Interact();this.hold=0;this.held=false;
    return true;
  }
  BeginBeat(beat){
    this.last=beat;this.hold=0;this.still=0;this.held=false;this.lastTime=-1;
    const plan=this.plan;
    this.pendingSave=beat.id;
    if(!this.cfg)return;
    document.body.classList.toggle("ranksCivilian",!!this.cfg.quiet);
    const first=beat===plan.startBeat;
    this.place.textContent=beat.caption||(first?this.cfg.place:"");
    this.sub.textContent=beat.sub||"";
    this.reading.textContent=beat.archive||"";
    if(beat.load&&!this.carry.Active)this.Take(beat.load);
    if(!beat.load&&!beat.take){this.HideProp();this.taken=null}
  }
  Step(dt){
    const plan=this.plan,b=plan.beat;
    if(b!==this.last)this.BeginBeat(b);
    const now=plan.beatElapsed+dt;
    if(dt>0&&this.host.state.running&&!this.host.state.warming){
      for(const [start,,actor,,ref] of b.lines||[]){
        if(!ref||this.lastTime>=start||now<start)continue;
        const own=actor==="player"||(actor==="partner"&&this.taken==="partner");
        const pos=own?null:this.owner.Position(actor);
        const voice=this.host.audio.PlayDialogueLine("Ranks."+ref,{firstPerson:own,position:pos,volume:1});
        if(voice){
          this.voicesPlayed++;
          this.voiceRefs.add("Ranks."+ref);
          this.speakingUntil=plan.elapsed+(this.host.audio.voiceBank.get("Ranks."+ref)?.duration||1);
        }
      }
    }
    this.Speech(this.speakingUntil>plan.elapsed);
    if(this.pendingSave&&this.owner.isCampaign&&!this.host.state.warming&&this.host.state.running&&!this.owner.starting&&dt>0){
      MarkRanks(plan.variant.id,this.pendingSave);
      this.pendingSave=null;
    }
    if(!this.cfg){this.lastTime=now;return {}}
    const player=this.host.player,p=XZ(player),time=plan.beatElapsed+dt;
    const inside=InsideArea(p,plan.Area());
    const hit=at=>this.lastTime<at&&time>=at;
    for(const [at,sound,volume] of b.sounds||[])if(hit(at))this.host.audio.Play(sound,{volume});
    for(const [at,x,z] of b.impacts||[])if(hit(at)){
      const y=this.owner.groundAt(x,z),point=new THREE.Vector3(x,y+.35,z);
      this.host.vfx.Explosion(point,{kind:"bomb",radius:5,groundY:y});
      this.host.audio.Play("explosionFar",{position:point,volume:.7});
    }
    this.lastTime=time;
    if(b.load&&!this.carry.Active&&!plan.interacted.has(b.id))this.Take(b.load);
    if(this.held&&b.hold){
      if(!inside){this.hold=0;this.held=false}
      else {
        this.hold+=dt;
        if(this.hold>=b.hold)this.Interact();
      }
    }
    if(b.crouch){
      this.still=inside&&player.stance!=="stand"?this.still+dt:0;
    }
    show(this.card,!!this.place.textContent&&time<5);
    show(this.reading,!!b.archive&&time<9);
    const loadReady=b.put?!this.carry.Active:!(b.take||b.load)||this.carry.Carrying;
    const ready=loadReady
      &&(!b.crouch||this.still>=1.1)&&(!b.linger||time>=b.linger);
    return {chapterAction:ready};
  }
  Pose(units,dt){
    const b=this.plan.beat,p=this.host.player;
    const cv=this.carry.View();
    const speed=Math.hypot(p.velocity.x,p.velocity.z);
    this.stride+=dt*speed;
    this.effortS+=dt;
    this.sway+=((cv?.t||0)*clamp(speed/1.3)-this.sway)*(1-Math.exp(-dt*8));
    if(cv&&this.stride>this.stepAt&&speed>.25){
      this.stepAt=this.stride+1.35;
      const wood=cv.kindId==="stretcher";
      this.host.audio.Play(wood?"stretcherWood":"gearRustle",{volume:wood ? .32 : .23,pitch:.91+Math.sin(this.stride)*.09});
    }
    if(cv&&this.effortS>5){
      this.effortS=0;
      this.host.audio.Play("breathHeavy",{volume:.27,pitch:.94});
    }
    if(!this.cfg)return;
    const companion=units.find(a=>a.id==="partner");
    for (const unit of units) {
      if(unit.id==="clerk"&&b.lines?.some(l=>l[2]===unit.id)){
        Object.assign(unit,{clip:"PvStandPointL",clipSeconds:this.plan.beatElapsed});
      }
      if(unit.side==="civ"&&b.crowd?.some(c=>c[0]===unit.id)&&b.impacts){
        Object.assign(unit,{clip:"VilPanicRun",clipSeconds:this.plan.beatElapsed});
      }
    }
    this.riding=false;
    if(!cv)this.arms?.Update(dt,{alive:false});
    if(companion&&b.buddyPose==="kneel"){
      Object.assign(companion,{clip:b.take==="partner"?"PvLegHitKneelClutch":"PvSitRestRifle",directClip:true,clipSeconds:this.plan.beatElapsed});
    }
    if(companion&&b.escort){
      const target=this.plan.Area().center;
      const angle=Math.atan2(p.position.x-target[0],p.position.z-target[1]);
      const length=b.behind?-1.72:Math.min(2.15,Math.hypot(p.position.x-target[0],p.position.z-target[1]));
      const x=p.position.x-Math.sin(angle)*length+Math.cos(angle)*1.15;
      const z=p.position.z-Math.cos(angle)*length-Math.sin(angle)*1.15;
      if(!this.buddy||Math.hypot(x-this.buddy.x,z-this.buddy.z)>9)this.buddy={x,z};
      const d=Math.hypot(x-this.buddy.x,z-this.buddy.z),f=Math.min(1,dt*4.6/(d||1));
      this.buddy.x+=(x-this.buddy.x)*f;this.buddy.z+=(z-this.buddy.z)*f;
      Object.assign(companion,this.buddy,{yawDeg:angle*180/Math.PI});
    }
    if(this.cfg.quiet||this.carry.Blocking)this.host.viewmodel.root.visible=false;
    if(this.carry.Active&&this.taken){
      if(this.taken==="partner"){
        const hero=units.find(a=>a.id==="player");
        const paired={directClip:true,clipSeconds:this.stride/.9,x:p.position.x,z:p.position.z,
          yawDeg:p.yaw*180/Math.PI,visible:this.owner.view.count===2,state:"alive",stance:"stand"};
        if(companion){
          Object.assign(companion,paired,{clip:"VilRideOnBack"});
          if(hero)Object.assign(hero,paired,{clip:"VilNraCarryOnBack"});
          this.riding=true;
        }
        return;
      }
      const board=this.taken==="board",x=p.position.x,z=p.position.z;
      const end=this.plan.Area().center;
      let yaw=p.yaw;
      if(board){
        const next=this.plan.variant.timeline[this.plan.beatIndex+1];
        const target=b.take&&next?next.p[1]:end;
        const desired=Math.atan2(x-target[0],z-target[1]);
        if(this.boardYaw===null)this.boardYaw=desired;
        if(Math.hypot(x-target[0],z-target[1])>1){
          const delta=desired-this.boardYaw;
          this.boardYaw+=Math.atan2(Math.sin(delta),Math.cos(delta))*(1-Math.exp(-4*dt));
        }
        yaw=this.boardYaw;
      }
      const span=board?1.29:.49,t=this.carry.View().t;
      const tx=x-Math.sin(yaw)*span,tz=z-Math.cos(yaw)*span;
      this.propRoot.position.set(tx,p.position.y+.24+t*(board ? .55 : .86)+.018*this.sway*Math.sin(this.stride*4.2),tz);
      this.propRoot.rotation.set(0,yaw,0);
      const sourceRig=this.host.viewmodel?.armRigs?.default||this.host.viewmodel?.riggedArms;
      if(!this.arms&&sourceRig?.gltf)this.arms=new FirstLevelP012CarryView({scene:this.host.scene,sourceRig,camera:this.host.camera});
      this.anchor.position.copy(this.propRoot.position);
      this.anchor.rotation.set(0,yaw+Math.PI,0);
      this.anchor.scale.set(board?1.22:props[this.taken][3]/.66,1,board?1:.12);
      this.anchor.position.y-=board ? .105 : .13;
      this.arms?.Update(dt,{player:p,carry:{...cv,kindId:"stretcher"},litter:this.anchor});
      if(board){
        const front=units.find(a=>a.id==="old");
        if(front)Object.assign(front,{x:2*tx-x,z:2*tz-z,yawDeg:yaw*180/Math.PI,carryRole:"front"});
        const wounded=units.find(a=>a.id==="passenger");
        if(wounded)Object.assign(wounded,{x:tx,z:tz,yawDeg:yaw*180/Math.PI+180,
          groundOffsetY:this.propRoot.position.y-this.owner.groundAt(tx,tz)+.08,lie:"along",supine:true});
      }
    }else if(this.taken){this.HideProp();this.taken=null}
  }
  ShowRider(visible){
    if(!this.riding)return;
    for(const h of this.owner.puppets.puppets.get("partner")?.humans||[]){
      this.host.ctx.actorBatch?.Remove(h.actor);h.actor.root.visible=visible;
    }
  }
  Camera(camera){
    if(!this.carry.Active||this.owner.failed)return false;
    const t=this.carry.View().t,phase=this.stride*4.2;
    const weight=this.taken==="partner"?1:.63;
    camera.position.y+=this.sway*.023*Math.sin(phase)-.076*t*weight;
    camera.rotateZ(weight*(this.sway*.011*Math.sin(phase*.5)+.038*t*(this.taken==="partner"?1:0)));
    camera.updateMatrixWorld();
    return true;
  }
  Hint(){
    const b=this.plan.beat;
    if(this.cfg&&b.crouch&&this.host.player.stance==="stand")return ui.crouch;
    if((b.hold||b.holdS)&&this.owner.OwnsInteractKey())return ui.hold+" · "+this.plan.config.actionLabels[this.plan.gate.action];
    return "";
  }
  Render(){
    const plan=this.plan;
    if(this.owner.failed||this.owner.paused||this.owner.openingActive||plan.completed||!this.owner.ready){
      show(this.marker,false);show(this.effort,false);show(this.card,false);show(this.reading,false);return;
    }
    const a=plan.Area().center;
    const player=this.host.player,dx=a[0]-player.position.x,dz=a[1]-player.position.z;
    const length=Math.hypot(dx,dz),angle=Math.atan2(-dx,-dz)-player.yaw;
    const width=innerWidth/(this.owner.view.count===2?2:1);
    const pos=this.vector.set(a[0],this.owner.groundAt(...a)+1.16,a[1]).project(this.host.camera);
    const behind=Math.cos(angle)<0;
    const right=-Math.sin(angle)>0;
    const outside=behind||Math.abs(pos.x)>.88;
    const left=outside?(right ? .94 : .06):clamp(.5+pos.x*.5);
    const top=outside ? .47 : Math.max(.27,Math.min(.73,.5-pos.y*.5));
    const hold=this.owner.relay?.hold||this.hold;
    const value=hold/(plan.beat.hold||plan.beat.holdS||1);
    show(this.effort,value>0);this.bar.style.width=clamp(value)*100+"%";
    show(this.marker,!!plan.gate.clear?false:length>.95&&!plan.interacted.has(plan.beat.id));
    this.marker.style.left=left*width+"px";this.marker.style.top=top*innerHeight+"px";
    this.dot.textContent=outside?(right?"›":"‹"):"◇";
    this.distance.textContent=Math.max(1,Math.round(length))+" m";
  }
  Finish(){
    if(this.done||!this.owner.isCampaign)return;
    this.done=true;this.held=false;this.Speech(false);
    const spec=this.plan.variant.spec,next=NextChapter(spec);
    this.host.ctx.ReleasePointerLock?.();
    this.endTitle.textContent=this.cfg?.finish||this.plan.config.rescue.finish;
    this.after.textContent=this.cfg?.after||this.plan.config.rescue.endNote;
    document.body.classList.add("ranksDone");
    this.source.textContent=ui.source+"　"+(this.cfg?.source||"64、66")+" "+ui.page;
    this.proceed.textContent=next?ui.next+"　"+next.title+"　↵":ui.credits+"　↵";
    this.home.hidden=!next;
    this.proceed.disabled=true;
    this.readyAt=performance.now()+800;
    this.delay=setTimeout(()=>{this.proceed.disabled=false},820);
    MarkRanks(next?.id||spec.id,"",!next);
    show(this.end,true);
  }
  async Continue(){
    if(!this.done||this.switching||performance.now()<this.readyAt)return;
    const next=NextChapter(this.plan.variant.spec);
    if(!next||next.scene!==this.plan.variant.spec.scene){
      location.assign(next?RanksLink(next):new URL("./ReturnToRanks.html",import.meta.url));
      return;
    }
    this.switching=true;
    this.change.textContent=next.standalone.place;
    this.change.hidden=false;
    try{
      const ok=await this.owner.Begin({token:crypto.randomUUID(),variantId:next.id,time:0,opening:false});
      if(!ok||this.owner.disposed)return;
      const url=new URL(RanksLink(next));
      for(const flag of ["manual","shot","quality","audio"]){
        const v=new URLSearchParams(location.search).get(flag);
        if(v!==null)url.searchParams.set(flag,v);
      }
      history.replaceState(null,"",url);
      MarkRanks(next.id,this.plan.beat.id);
      this.host.ctx.RequestPointerLock?.();
    }catch(error){
      console.warn("Chapter restart failed, rebuilding the field.",error);
      location.assign(RanksLink(next));
    }finally{
      this.switching=false;
      this.change.hidden=true;
    }
  }
}
