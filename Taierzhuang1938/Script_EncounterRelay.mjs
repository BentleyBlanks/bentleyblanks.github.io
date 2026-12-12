// Paired evacuation. The encounter clock drives staging, not the live litter:
// its rear grip belongs to the player and its lead carrier follows the lane.
import * as THREE from "three";
import { FirstLevelP012CarryView } from "./Script_FirstLevelP012CarryView.mjs";
import { AircraftFlight } from "./Script_Aircraft.mjs";
import { InsideArea } from "./Scenes/FirstLevelEncounter/Script_LevelFlowGeometry.mjs";

const clamp = n => Math.min(1, Math.max(0,n));
const heading = (a,b) => Math.atan2(a[0]-b[0],a[1]-b[1]);
const position = player => [player.position.x,player.position.z];

export class EncounterRelay {
  constructor(owner) {
    this.owner=owner;
    this.host=owner.host;
    this.anchor=new THREE.Group();
    this.aircraft=new AircraftFlight(this.host.scene);
    this.aircraft.SetPhase({ambientAircraft:false,bounds:this.host.battlefield.bounds});
    this.aircraft.Load().catch(error=>console.warn("Encounter aircraft unavailable",error));
    this.card=document.createElement("div");
    this.card.className="relayHeading";
    this.card.append(document.createElement("b"),document.createElement("span"));
    document.body.append(this.card);
    this.Reset();
  }
  get plan(){return this.owner.plan}
  get cfg(){return this.plan.config.rescue}
  get carry(){return this.host.ctx.carry}
  Reset(){
    this.aircraft.SetFormation("relay",[]);
    this.card.hidden=true;
    this.held=false;this.hold=0;this.still=0;this.last=null;this.clock=-1;
    this.down=null;this.liftCount=0;this.covered=false;
    this.yaw=null;this.previous=null;this.attackCount=0;
    if(this.carry?.load?.payload?.relay)this.carry.Reset("restart");
    this.hands?.Update(0,{alive:false});
  }
  Dispose(){
    this.Reset();this.hands?.Dispose();this.card.remove();this.aircraft.Dispose();
  }
  Lift(){
    if(this.carry.Active)return false;
    const ok=this.carry.Begin("stretcher",{label:this.cfg.load,note:this.cfg.note,
      partner:"partner",payload:{relay:true},canDrop:false,refuseLine:this.cfg.slow});
    if(ok){this.liftCount++;this.down=null}
    return ok;
  }
  OnKey(detail){
    if(detail.code==="Blur"||detail.code==="KeyF"&&!detail.down){
      this.held=false;this.hold=0;
      return detail.code==="KeyF"?true:undefined;
    }
    if(detail.code!=="KeyF")return undefined;
    const plan=this.plan;
    if(detail.repeat||this.owner.paused||!this.owner.ready||this.owner.failed||plan.completed)return true;
    if(!plan.CanInteract(position(this.host.player)))return true;
    if(plan.beat.holdS){this.held=true;return true}
    if(plan.gate.action==="lower"){
      if(!this.carry.Carrying)return true;
      this.carry.load.canDrop=true;
      if(!this.carry.Drop("delivered"))return true;
      this.down={foot:position(this.host.player),yaw:this.yaw??0};
    }
    plan.Interact();
    return true;
  }
  Step(dt){
    const plan=this.plan, beat=plan.beat, player=this.host.player, p=position(player);
    const inZone=InsideArea(p,plan.Area());
    if(beat!==this.last){
      this.last=beat;this.still=0;this.clock=-1;this.held=false;this.hold=0;this.covered=false;
    }
    const elapsed=plan.beatElapsed+dt;
    const cross=at=>this.clock<at&&elapsed>=at;
    for(const [at,id] of beat.sounds||[])if(cross(at))this.host.audio.Play(id,{volume:.8});
    for(const [at,x,z] of beat.impacts||[]){
      if(!cross(at))continue;
      const y=this.owner.groundAt(x,z);
      const point=new THREE.Vector3(x,y+.25,z);
      this.host.vfx.Explosion(point,{kind:"bomb",radius:6,groundY:y});
      this.host.audio.Play("explosionFar",{position:point,volume:1});
      this.attackCount++;
    }
    if(beat.coverS){
      this.aircraft.SetFormation("relay",elapsed<beat.coverS?this.cfg.flights.map(plane=>({
        ...plane,x:plane.x+elapsed*3,z:plane.z+elapsed*70,dirX:3,dirZ:70,
      })):[]);
      this.covered=inZone&&["crouch","prone"].includes(player.stance);
    }
    this.clock=elapsed;
    if(beat.load==="carry"&&!this.down&&!this.carry.Active)this.Lift();
    if(beat.holdS&&this.held&&!this.carry.Active){
      if(!inZone){this.hold=0;this.held=false}
      else {
        this.hold+=dt;
        if(this.hold>=beat.holdS&&this.Lift()){
          plan.Interact();this.held=false;this.hold=0;
        }
      }
    }
    const speed=this.previous&&dt>0?Math.hypot(p[0]-this.previous[0],p[1]-this.previous[1])/dt:0;
    this.previous=p;
    if(plan.gate.event==="steady") {
      this.still=inZone&&speed<this.cfg.speedLimit&&this.carry.Carrying?this.still+dt:0;
    }
    return {
      covered:this.covered&&elapsed>=beat.coverS, lifted:this.carry.Carrying,
      loaded:this.carry.Carrying, steady:this.still>=this.cfg.waitS,
      delivered:!!this.down&&!this.carry.Active,
    };
  }
  Hint(){
    if(this.held&&this.plan.beat.holdS)return this.cfg.lift+"　"+Math.floor(100*clamp(this.hold/this.plan.beat.holdS))+"%";
    if(this.plan.beat.coverS&&!this.covered)return this.cfg.cover;
    if(this.plan.gate.event==="steady"&&InsideArea(position(this.host.player),this.plan.Area())){
      return this.cfg.stable+"　"+Math.floor(100*clamp(this.still/this.cfg.waitS))+"%";
    }
    return "";
  }
  // Align to the next stretch of road, independent of free look. A turn is
  // damped so an abrupt change of waypoint never flips the patient.
  Pose(units,dt){
    const plan=this.plan,cfg=this.cfg,beat=plan.beat;
    const unit=id=>units.find(u=>u.id===id);
    const litter=unit("litter"),patient=unit("patient"),partner=unit("partner");
    if(!litter||!patient||!partner)return;
    const carrying=this.carry.View(),t=carrying?.t||0;
    const base=position(this.host.player);
    if(beat.load==="carry"&&!this.down){
      const route=beat.p;
      let best=Infinity,desired=0;
      for(let i=1;i<route.length;i++){
        const a=route[i-1],b=route[i],dx=b[0]-a[0],dz=b[1]-a[1];
        const u=clamp(((base[0]-a[0])*dx+(base[1]-a[1])*dz)/(dx*dx+dz*dz||1));
        const d=Math.hypot(base[0]-a[0]-u*dx,base[1]-a[1]-u*dz);
        if(d<=best){best=d;desired=heading(a,b)}
      }
      const y0=this.yaw??desired;
      this.yaw=y0+Math.atan2(Math.sin(desired-y0),Math.cos(desired-y0))*(1-Math.exp(-dt*4));
    }
    const yaw=this.down?.yaw??this.yaw??litter.yawDeg*Math.PI/180;
    const fx=-Math.sin(yaw),fz=-Math.cos(yaw);
    const original=[litter.x-fx*cfg.distance,litter.z-fz*cfg.distance];
    const foot=this.down?.foot||[original[0]+(base[0]-original[0])*t,original[1]+(base[1]-original[1])*t];
    const x=foot[0]+fx*cfg.distance,z=foot[1]+fz*cfg.distance;
    const head=[x+fx*cfg.distance,z+fz*cfg.distance];
    const yawDeg=yaw*180/Math.PI;
    const ground=this.owner.groundAt;
    const height=(ground(...foot)+ground(...head))*.5+.12+cfg.gripHeight*t;
    const pitch=Math.atan2(ground(...head)-ground(...foot),2*cfg.distance);
    Object.assign(litter,{x,z,yawDeg,bearers:0,groundOffsetY:height-ground(x,z)-.12});
    Object.assign(patient,{x,z,yawDeg:yawDeg+180,groundOffsetY:height-ground(x,z)+.04,groundPitchRad:-pitch,lie:"along",supine:true});
    const clock=plan.beatElapsed;
    const pose=(target,clip)=>{if(target)Object.assign(target,{clip,directClip:true,clipSeconds:clock})};
    if(beat.establish)pose(partner,"PvKneelDig");
    if(beat.coverS&&clock<1.65)pose(partner,"DuckBlast");
    if(beat.holdS&&!carrying)pose(partner,"PvCrouchGripLitter");
    if(beat.load==="down")pose(unit("orderly"),"CareMedicBandage");
    if(!carrying&&beat.load!=="down")pose(patient,"WoundedSupineIdle");
    if(carrying){
      Object.assign(partner,{x:head[0],z:head[1],yawDeg,stance:"stand",carryRole:"front"});
      this.host.viewmodel.root.visible=false;
    }
    const vm=this.host.viewmodel,sourceRig=vm?.armRigs?.default||vm?.riggedArms;
    if(carrying&&!this.hands&&sourceRig?.gltf){
      this.hands=new FirstLevelP012CarryView({scene:this.host.scene,sourceRig,camera:this.host.camera});
    }
    this.anchor.position.set(x,height,z);
    this.anchor.rotation.set(-pitch,yaw+Math.PI,0,"YXZ");
    this.hands?.Update(dt,{player:this.host.player,carry:carrying,litter:this.anchor});
    this.pitch=pitch;
    this.card.hidden=!plan.startBeat.establish||plan.elapsed>6.5;
    if(!this.card.hidden&&!this.card.children[0].textContent){
      this.card.children[0].textContent=cfg.opening;
      this.card.children[1].textContent=cfg.unit;
    }
  }
  AfterSync(){
    const bed=this.owner.puppets.puppets.get("litter")?.body?.userData?.stretcher;
    if(bed)bed.rotation.x=this.pitch||0;
  }
  State(){
    return {held:this.held,hold:this.hold,stable:this.still,covered:this.covered,
      carrying:this.carry?.Carrying,lifts:this.liftCount,dropped:!!this.down,
      impacts:this.attackCount,hands:this.hands?.Debug?.()?.visible??false};
  }
}
