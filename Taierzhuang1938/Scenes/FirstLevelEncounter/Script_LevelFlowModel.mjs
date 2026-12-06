import { FLOW_BEATS, FLOW_STAGES, FLOW_WAVES, FLOW_GROUND, FLOW_TANK_TRACKS, FLOW_OPENING, FLOW_OPENING_RETREAT, FLOW_OPENING_RESCUE, FLOW_CAMP_DEFENSE, FLOW_CAMP_LOADING, FLOW_DRAG_REARGUARD, FLOW_YAOWA_RETURN, FLOW_AMBUSH_DEFENSE } from "./Data_LevelFlow.mjs";

import { Clamp, Lerp, Distance, InsideArea, SampleRoute, SampleBeatRoute, SampleBeatElevation } from "./Script_LevelFlowGeometry.mjs";
import { CreateEncounterDocument, CompileEncounters, SampleEncounters } from "./Script_LevelFlowEncounter.mjs";
import { L0610_LANE, L0610_SOUTH_LANE } from "../../Data_EditorBlockoutFirstLevel0610Space.mjs";
import { FLOW_VILLAGE_CASUALTIES, FLOW_OPENING_DEFENSE, FLOW_WOUNDED_EVACUATION } from "./Data_LevelFlow.mjs";
import { SampleFlowDialogue } from "./Script_LevelFlowDialogue.mjs";
import { FLOW_STREET_DEFENSE } from "./Data_LevelFlow.mjs";
import { StageVillageActors, VillageStealthAt } from "./Script_LevelFlowVillage.mjs";
import { BeishaheActors, BeishaheEffects, BeishaheSignals, ApplyBeishaheSurfaces } from "./Script_LevelFlowBeishahe.mjs";
import { FLOW_FRONT_ARTILLERY } from "./Data_LevelFlowArtillery.mjs";
import { CompileArtillerySchedule, SampleArtilleryEffects, ApplyArtilleryEvasion } from "./Script_LevelFlowArtillery.mjs";
import { ResolveScriptedSquadConfig, SampleSquadSplinePoint, SampleDeterministicGaze } from "../../Script_FirstLevelSquadSpline.mjs";
export { Clamp, Lerp, Distance, SampleRoute } from "./Script_LevelFlowGeometry.mjs";

let elapsed = 0;
export const FLOW_TIMELINE = FLOW_BEATS.map((beat) => {
  const entry = { ...beat, start: elapsed, end: elapsed + beat.duration };
  elapsed = entry.end;
  return entry;
});
export const FLOW_DURATION = elapsed;
export const BeatById = (id) => FLOW_TIMELINE.find((beat) => beat.id === id);
export const STAGE_TIMELINE = FLOW_STAGES.map((stage) => {
  const beats = FLOW_TIMELINE.filter((beat) => beat.stage === stage.id);
  return { ...stage, start: beats[0].start, end: beats.at(-1).end, beats };
});
export const FLOW_FRONT_ARTILLERY_SCHEDULE = CompileArtillerySchedule(FLOW_FRONT_ARTILLERY, FLOW_TIMELINE);

function Track(points, time) {
  if (time <= points[0][0]) return points[0].slice(1);
  for (let index = 1; index < points.length; index++) {
    if (time > points[index][0]) continue;
    const a = points[index - 1], b = points[index];
    const progress = Clamp((time - a[0]) / Math.max(0.001, b[0] - a[0]), 0, 1);
    return [Lerp(a[1], b[1], progress), Lerp(a[2], b[2], progress)];
  }
  return points.at(-1).slice(1);
}

// Each authored path is expanded to absolute keys once. Seeking never replays
// spawn events or mutates state, so backward seeks produce the same frame.
function Keys(entries) {
  return entries.map(([id, fraction, x, z]) => [BeatById(id).start + BeatById(id).duration * fraction, x, z]);
}

const streetDefenderTracks=FLOW_STREET_DEFENSE.defenders.map(plan=>({...plan,track:Keys(plan.keys)}));
const stretcherCrossings=FLOW_STREET_DEFENSE.stretcherBatches.flatMap(batch=>
  Array.from({length:4},(_,index)=>BeatById(batch.beat).start+batch.delay+index*batch.interval));
const streetWarningStart=BeatById(FLOW_STREET_DEFENSE.warning.beat).start+FLOW_STREET_DEFENSE.warning.delay;

function StreetDefenseActors(actors,beat,time) {
  if(beat.stage!=="10" || time>=BeatById("10f").end) return;
  const start=BeatById("10b").start;
  for(const plan of streetDefenderTracks) {
    const actor=actors.find(entry=>entry.id===plan.id);
    actor.p=Track(plan.track,time);
    const moving=Distance(actor.p,Track(plan.track,time+0.02))>0.001;
    const reload=(time-start+plan.offset)%FLOW_STREET_DEFENSE.reloadCycleSeconds
      >=FLOW_STREET_DEFENSE.reloadCycleSeconds-FLOW_STREET_DEFENSE.reloadSeconds;
    const firing=time>=start && time<BeatById("10f").start && !moving && !reload;
    Object.assign(actor,{pose:moving?"run":firing?"shoot":"kneel",firing,defenseSector:plan.sector,
      coveringEvacuation:firing,status:FLOW_STREET_DEFENSE.statuses[moving?"moving":reload?"reload":plan.sector==="NorthYard"?"north":"east"]});
  }
  const player=actors.find(actor=>actor.id==="player");
  if(time<start) return;
  const moving=Distance(player.p,SampleBeatRoute(beat,Clamp((time+0.02-beat.start)/beat.duration,0,1)))>0.001;
  const reload=(time-start)%FLOW_STREET_DEFENSE.reloadCycleSeconds
    >=FLOW_STREET_DEFENSE.reloadCycleSeconds-FLOW_STREET_DEFENSE.reloadSeconds;
  const firing=time<BeatById("10f").start && !moving && !reload;
  Object.assign(player,{pose:moving?"run":firing?"shoot":"kneel",firing,
    defenseSector:beat.id==="10d"?"NorthYard":"EastStreet",
    status:FLOW_STREET_DEFENSE.statuses[moving?"moving":reload?"reload":beat.id==="10d"?"north":"east"]});
}

function StreetDefenseFire(actors,time) {
  const effects=[];
  for(const defender of actors.filter(actor=>actor.defenseSector && actor.firing)) {
    const sector=FLOW_STREET_DEFENSE.sectors[defender.defenseSector];
    const candidates=actors.filter(enemy=>enemy.side==="enemy" && enemy.pose!=="dead"
      && sector.groups.includes(enemy.groupId) && InsideArea(enemy.p,sector.area));
    const target=candidates.reduce((nearest,enemy)=>!nearest || Distance(defender.p,enemy.p)<Distance(defender.p,nearest.p)?enemy:nearest,null);
    if(!target) continue;
    defender.heading=Math.atan2(target.p[0]-defender.p[0],-(target.p[1]-defender.p[1]));
    effects.push({kind:"fire",a:defender.p,b:target.p,side:defender.side,sourceId:defender.id,targetId:target.id,
      heavy:defender.id==="player",phase:(time*3.2+defender.p[0])%1});
  }
  return effects;
}

const winterKeys = Keys([
  ["01a",0,67.8,64], ["01e",1,61.6,64.45], ["02a",1,61.5,64.5], ["02i",1,61.6,64.6],
  ["03a",1,47.2,65.6], ["03b",1,47.2,65.6], ["03c",1,31.2,66.8],
  ["03e",1,31.2,66.8], ["03f",1,24.7,67.2], ["03g",1,24.7,67.2],
  // 03h 0.05：从支沟口顺交通沟南拐，沿沟底走，不从拐角的沟壁上斜着拖过去（2026-11-30）
  ["03h",0.02,23.4,67.6], ["03h",0.06,23.9,71], ["03h",0.1,26,75], ["03h",0.22,30,84], ["03h",0.32,30,84], ["03h",0.5,32.5,99], ["03h",0.6,32.5,99],
  ["03h",0.68,35,114], ["03h",0.86,35,129], ["03h",1,35,140],
  ["04a",1,48,150], ["04b",1,48,150], ["04c",1,48,150],
  ["04d",1,60,157], ["05a",0.2,69,159], ["05a",0.45,74.5,173],
  ["05a",0.7,72.5,192], ["05a",1,88.5,220], ["05b",1,91.0,238], ["05c",1,89.5,255],
  ["06a",1,90.8,278], ["06b",0.25,90.8,278], ["06b",1,90.5,276], ["06c",1,90.5,276],
  ["06d",0.25,90.5,278], ["06d",0.5,91.8,282], ["06d",0.75,93.8,286], ["06d",1,95.5,290],
  ["06h",1,95.5,290], ["06i",0.6,98.5,304], ["06i",1,96.5,315],
  ["07a",1,95.3,327], ["07b",1,97.3,338], ["07c",1,100,352],
  ["08a",1,115,380], ["09j",1,115,380],
  ["10a",1,109,380], ["10b",1,100,430], ["10c",1,100,462],
  ["10d",0.25,111,465], ["10d",0.6,109,493], ["10d",1,113.25,505],
  ["10e",1,117,527], ["10f",1,117,545], ["10j",1,117,552],
]);
const SUNKEN_LANE_PTS = FLOW_GROUND.sunkenLane || L0610_LANE.line.map((point) => [point.x, point.z]);
const cartRoute=[[55,155],...SUNKEN_LANE_PTS,[104.6,379.3],
  [100,380],[100,385],[100,458],[105,465],...L0610_SOUTH_LANE.line.map(point=>[point.x,point.z]),[117,552]];
const cartLengths=[0];
for(let index=1;index<cartRoute.length;index++) cartLengths.push(cartLengths.at(-1)+Distance(cartRoute[index-1],cartRoute[index]));

function LaneAtZ(z) {
  const line=SUNKEN_LANE_PTS;
  for(let index=1;index<line.length;index++) if(line[index][1]>=z) {
    const a=line[index-1],b=line[index],fraction=Clamp((z-a[1])/Math.max(0.001,b[1]-a[1]),0,1);
    return [Lerp(a[0],b[0],fraction),z];
  }
  return [line.at(-1)[0],z];
}

const cartKeys = Keys([
  ["01a",0,55,155], ["04d",0,55,155], ["04d",1,66,158.4],
  ["05a",0.3,74.5,173], ["05a",0.6,81.5,208], ["05a",1,90.2,232],
  ["05b",1,89.5,252], ["05c",1,90.8,278], ["06a",1,95.5,290],
  ["06b",1,95.5,290], ["06h",1,95.5,290], ["06i",0.6,98.5,304],
  ["06i",1,96.5,315], ["07a",1,95.3,327], ["07b",1,97.3,338], ["07c",1,100,352],
  ["08a",1,104.6,379.3], ["09j",1,104.6,379.3],
  ["10a",1,100,385], ["10b",1,100,430], ["10c",1,103,462.2],
  ["10d",0.25,109,470], ["10d",0.6,109,493], ["10d",1,113.25,505],
  ["10e",1,117,527], ["10f",1,117,545], ["10j",1,117,552],
]).map(([time,x,z])=>[time,...(z>=159&&z<=378?LaneAtZ(z):[x,z])]);
// Project authored timing anchors to a forward-only arc length. Interpolation
// then follows every road bend instead of drawing chords between time keys.
let previousCartDistance=0;
const cartDistanceKeys=cartKeys.map(([time,x,z])=>{
  let best={error:Infinity,distance:previousCartDistance};
  for(let index=1;index<cartRoute.length;index++) {
    const a=cartRoute[index-1],b=cartRoute[index],length=cartLengths[index]-cartLengths[index-1];
    const fraction=Clamp(((x-a[0])*(b[0]-a[0])+(z-a[1])*(b[1]-a[1]))/(length*length),0,1);
    const distance=cartLengths[index-1]+fraction*length;
    if(distance<previousCartDistance-0.001) continue;
    const error=Distance([x,z],[Lerp(a[0],b[0],fraction),Lerp(a[1],b[1],fraction)]);
    if(error<best.error) best={error,distance};
  }
  previousCartDistance=best.distance;return [time,best.distance,0];
});

function CartClock(time) {
  const release = BeatById("10a");
  if (time >= release.start && time < release.end) return release.start + Math.max(0,time-release.start-5)*release.duration/(release.duration-5);
  return time;
}

function CartAt(time) {
  time = CartClock(time);
  const distance=Track(cartDistanceKeys,time)[0],total=cartLengths.at(-1);
  const point=SampleRoute(cartRoute,distance/total);
  const before=SampleRoute(cartRoute,(distance-0.6)/total),after=SampleRoute(cartRoute,(distance+0.6)/total);
  return {point,heading:Math.atan2(after[0]-before[0],-(after[1]-before[1]))};
}
function CartFollower(time,side,forward) {
  time = CartClock(time);
  const distance=Track(cartDistanceKeys,time)[0]+forward,total=cartLengths.at(-1);
  const point=SampleRoute(cartRoute,distance/total);
  const before=SampleRoute(cartRoute,(distance-6)/total),after=SampleRoute(cartRoute,(distance+6)/total);
  const heading=Math.atan2(after[0]-before[0],-(after[1]-before[1]));
  return [point[0]+Math.cos(heading)*side,point[1]+Math.sin(heading)*side];
}
const loadingCart=CartAt(BeatById("06d").start),loadingStart=Track(winterKeys,BeatById("06c").start);
const winterLoadingRoute=[loadingStart,LaneAtZ(loadingStart[1]),
  ...SUNKEN_LANE_PTS.filter(point=>point[1]>loadingStart[1]&&point[1]<loadingCart.point[1]),
  [loadingCart.point[0]-Math.sin(loadingCart.heading)*0.1,loadingCart.point[1]+Math.cos(loadingCart.heading)*0.1]];
const tankKeys = Keys(FLOW_TANK_TRACKS.tank1);
const secondTankKeys = Keys(FLOW_TANK_TRACKS.tank2);

function MarchCumulative(seconds) {
  const cycle=FLOW_GROUND.tankMoveS+FLOW_GROUND.tankWaitS;
  const wrapped=((seconds%cycle)+cycle)%cycle;
  return Math.floor(seconds/cycle)*FLOW_GROUND.tankMoveS+Math.min(FLOW_GROUND.tankMoveS,wrapped);
}

// Staggered paired bounding overwatch: tank1 (phaseOffset=0) and tank2 (phaseOffset=tankMoveS)
// alternate 6 s bounds and 6 s hull-steady overwatch halts without resetting at beat boundaries.
function TankTrack(keys,time,phaseOffset=0) {
  const end=keys.findIndex((key)=>key[0]>time);
  if(end<=0) return Track(keys,time);
  const a=keys[end-1],b=keys[end];
  const bends=FLOW_GROUND.road.filter(point=>point[1]>Math.min(a[2],b[2]) && point[1]<Math.max(a[2],b[2]));
  if(b[2]<a[2]) bends.reverse();
  const m0=MarchCumulative(a[0]+phaseOffset),m1=MarchCumulative(b[0]+phaseOffset),mt=MarchCumulative(time+phaseOffset);
  const fraction=m1>m0?(mt-m0)/(m1-m0):1;
  return SampleRoute([a.slice(1),...bends,b.slice(1)],fraction);
}

function TankState(keys,time,phaseOffset=0) {
  const position=TankTrack(keys,time,phaseOffset),next=TankTrack(keys,time+0.02,phaseOffset);
  const moving=Distance(position,next)>0.001;
  // Follow road bends, retaining the last travel direction during a cover halt.
  const lookBack=FLOW_GROUND.tankWaitS+0.5;
  let previous=TankTrack(keys,time-lookBack,phaseOffset);
  if(!moving&&Distance(position,previous)<=0.001) previous=TankTrack(keys,time-60,phaseOffset);
  const direction=moving?[next[0]-position[0],next[1]-position[1]]:[position[0]-previous[0],position[1]-previous[1]];
  const heading=Math.hypot(...direction)>0.001?Math.atan2(direction[0],-direction[1]):Math.PI;
  return {p:position,moving,heading,status:moving?"交错跃进推进（僚车架枪掩护）":"短停架枪掩护，步坦协同"};
}

function Actor(id, name, side, kind, p, pose = "stand", extra = {}) {
  return { id, name, side, kind, p, pose, ...extra };
}

function VillageCasualties(time) {
  const staging = FLOW_VILLAGE_CASUALTIES;
  const start = BeatById(staging.beat).start;
  return staging.members.flatMap(member => {
    const keys = member.keys.map(([seconds, x, z]) => [start + seconds, x, z]);
    if (time < keys[0][0]) return [];
    const fall = keys.at(-1)[0];
    const falling = time >= fall;
    const fallProgress = Clamp((time - fall) / staging.fallSeconds, 0, 1);
    return [Actor(member.id, member.name, "civilian", "person", Track(keys, time),
      falling ? fallProgress < 1 ? "hit" : "dead" : "run",
      {groupId: "VillageCasualties", born: keys[0][0], fall, heading: 0,
        ...(falling ? {fallProgress} : {}),
        status: falling ? fallProgress < 1 ? "机枪命中，扑倒" : "中弹身亡" : "冲出院门，沿主街逃跑"})];
  });
}

function VillageGunfire(time, actors, effects) {
  const staging = FLOW_VILLAGE_CASUALTIES;
  const victim = actors.find(actor => actor.groupId === "VillageCasualties"
    && time >= actor.fall - staging.burstLeadSeconds && time <= actor.fall + staging.fallSeconds);
  const gunner = actors.find(actor => actor.groupId === staging.gunGroup && actor.pose !== "dead");
  if (!victim || !gunner) return;
  Object.assign(gunner,{pose:"shoot",firing:true,status:"向逃上主街的村民射击，尚未发现路沟友军"});
  // The existing gunner turns from the ramp to the escaping civilian.
  const shot = effects.find(effect => effect.kind === "fire" && Distance(effect.a, gunner.p) < 0.01);
  const burst = {kind: "fire", a: gunner.p, b: victim.p, side: gunner.side, heavy: true,
    phase: time >= victim.fall && time < victim.fall + 0.15 ? 0 : ((time - victim.fall) * 8 % 1 + 1) % 1,
    sourceId: gunner.id, targetId: victim.id};
  if (shot) Object.assign(shot, burst);
  else effects.push(burst);
}

function RouteLength(route) {
  return route.slice(1).reduce((total, point, index) => total + Distance(route[index], point), 0);
}

const openingRetreatCfg = ResolveScriptedSquadConfig("OpeningRetreat");
const openingGunCfg = ResolveScriptedSquadConfig("OpeningGunTeam");
const openingEnemyCfgs = [
  ResolveScriptedSquadConfig("OpeningEnemyNorthMg"),
  ResolveScriptedSquadConfig("OpeningEnemyMidFlank"),
  ResolveScriptedSquadConfig("OpeningEnemyEastFlank"),
];
const openingSurvivorsCfg = ResolveScriptedSquadConfig("OpeningSurvivors");
const walkingWoundedCfg = ResolveScriptedSquadConfig("WalkingWounded");
const pitSurvivorsCfg = ResolveScriptedSquadConfig("PitSurvivors");

function OpeningWithdrawal(index) {
  const departure = BeatById("01c").start + index * FLOW_OPENING.departureInterval;
  const origin = [64 + index % 3 * 0.65, 63.5 + Math.floor(index / 3) * 0.35];
  const route = [origin, ...FLOW_OPENING.retreatRoute];
  const total = RouteLength(route);
  const stopDistance = total - index * FLOW_OPENING.retreatSpacing;
  return {departure, route, total, stopDistance};
}

function OpeningWithdrawalSample(index, time) {
  const {departure, route, total, stopDistance} = openingWithdrawals[index];
  const distance = Math.min(stopDistance, Math.max(0, time - departure) * FLOW_OPENING.retreatSpeed);
  const moving = time > departure && distance < stopDistance;
  const role = index === 0 ? "leader" : index < 3 ? "core" : "rifleman";
  const pcg = SampleSquadSplinePoint({
    squadKey: "OpeningRetreat",
    config: openingRetreatCfg,
    memberIndex: index,
    memberCount: FLOW_OPENING.retreatCount,
    role,
    route,
    distance,
    totalLength: total,
    time,
    moving,
    firing: false,
    pose: moving ? "walk" : "stand",
  });
  return {
    distance,
    p: pcg ? pcg.p : SampleRoute(route, distance / total),
    pose: moving ? "walk" : "stand",
    ...(pcg ? { marchHeading: pcg.heading, gazeYaw: pcg.gazeYaw, gazePitch: pcg.gazePitch, gazeKind: pcg.gazeKind, splineProfile: pcg.splineProfile } : {}),
  };
}

const openingWithdrawals = Array.from({length: FLOW_OPENING.retreatCount}, (_, index) => OpeningWithdrawal(index));
export const OPENING_ENEMY_ENTRY_TIME = Math.max(...openingWithdrawals.map(plan =>
  plan.departure + RouteLength(plan.route.slice(0, FLOW_OPENING.enemyEntryBendIndex + 2)) / FLOW_OPENING.retreatSpeed));
export const OPENING_GUNFIRE_TIME = Math.max(
  BeatById(FLOW_OPENING_RESCUE.gunfire.beat).start + FLOW_OPENING_RESCUE.gunfire.delay,
  OPENING_ENEMY_ENTRY_TIME + RouteLength([...FLOW_OPENING.enemyRoutes[0], FLOW_OPENING.enemyPositions[0]]) / FLOW_OPENING.enemySpeed);
export const OPENING_FRIENDLY_CRY_TIME = BeatById(FLOW_OPENING_RESCUE.friendlyCry.beat).start + FLOW_OPENING_RESCUE.friendlyCry.delay;

function BuildOpeningRetreat(index) {
  const group = FLOW_OPENING_RESCUE.groups.find(entry => entry.members.includes(index));
  const member = group.members.indexOf(index);
  const {departure, route, total, stopDistance} = openingWithdrawals[index];
  const heard = OPENING_GUNFIRE_TIME + group.responseDelay + member * FLOW_OPENING_RESCUE.memberResponseInterval;
  const turnSample = OpeningWithdrawalSample(index, heard);
  const distance = turnSample.distance;
  const turn = turnSample.p;

  // Preserve every traversed traffic-trench bend before the two lanes split.
  let traveled = 0;
  const traversed = [];
  for (let point = 1; point < route.length; point++) {
    traveled += Distance(route[point - 1], route[point]);
    if (traveled < distance && point >= 8) traversed.push(route[point]);
  }
  const rim = group.positions[member], landing = group.landings[member];
  const centerline = [turn, ...traversed.reverse(), ...group.route, rim];
  const laneOffset = FLOW_OPENING_RESCUE.memberLaneOffsets[member];
  const returning = centerline.map((point, pointIndex) => {
    if (pointIndex === 0 || pointIndex === centerline.length - 1) return point;
    const before = centerline[pointIndex - 1], after = centerline[pointIndex + 1];
    const length = Distance(before, after);
    return [point[0] - (after[1] - before[1]) / length * laneOffset,
      point[1] + (after[0] - before[0]) / length * laneOffset];
  });
  const arrival = BeatById("02e").start + group.arrivalOffset + member * FLOW_OPENING_RESCUE.memberArrivalInterval;
  const halts = returning.map((point, pointIndex) => pointIndex === 0 || pointIndex === returning.length - 1
    ? 0 : FLOW_OPENING_RESCUE.haltSeconds[(index + pointIndex) % FLOW_OPENING_RESCUE.haltSeconds.length]);
  const movingSeconds = arrival - heard - halts.reduce((sum, seconds) => sum + seconds, 0);
  const speed = RouteLength(returning) / movingSeconds;
  const keys = [[heard, ...turn]], pauses = [];
  let clock = heard;
  for (let point = 1; point < returning.length; point++) {
    clock += Distance(returning[point - 1], returning[point]) / speed;
    keys.push([clock, ...returning[point]]);
    if (halts[point] > 0) {
      pauses.push([clock, clock + halts[point]]);
      clock += halts[point];
      keys.push([clock, ...returning[point]]);
    }
  }
  return {departure, heard, route, total, stopDistance, rim, landing, stormVia: group.stormVia || null, arrival, keys, pauses,
    rescueLane: group.lane, rescueGroup: group.id};
}

const openingRetreatPlans = Array.from({length: FLOW_OPENING.retreatCount}, (_, index) => BuildOpeningRetreat(index));
const openingMeleePlans = FLOW_OPENING_RETREAT.meleeAllies.map((ally, slot) => {
  const retreat = FLOW_OPENING_RETREAT;
  const contact = BeatById(retreat.meleeBeat).start + retreat.contactDelay + slot * retreat.memberInterval;
  const enemyPosition = retreat.meleePositions[slot];
  const allyPosition = [enemyPosition[0] - retreat.meleeDistance, enemyPosition[1]];
  const route = [enemyPosition, retreat.junction, retreat.rally];
  const escape = contact + retreat.contactSeconds;
  return {ally, enemyPosition, allyPosition, contact, escape, route,
    approach: contact - retreat.approachSeconds,
    arrival: escape + RouteLength(route) / retreat.escapeSpeed};
});

function OpeningRetreat(time, index) {
  const plan = openingRetreatPlans[index];
  const {departure, heard, route, total, rim, landing, arrival, keys, pauses} = plan;
  if (time < heard) {
    const s = OpeningWithdrawalSample(index, time);
    return {
      p: s.p,
      pose: s.pose,
      ...(s.marchHeading !== undefined ? { marchHeading: s.marchHeading, gazeYaw: s.gazeYaw, gazePitch: s.gazePitch, gazeKind: s.gazeKind, splineProfile: s.splineProfile } : {}),
    };
  }
  const identity = {rescueLane: plan.rescueLane, rescueGroup: plan.rescueGroup};
  if (index === 0 && time < BeatById("02f").start) identity.status = time < OPENING_FRIENDLY_CRY_TIME
    ? "循枪声接近，准备投弹" : "沟里有自己人，暂缓投弹";
  if (time < arrival) {
    const p = Track(keys, time);
    const nextP = Track(keys, Math.min(arrival, time + 0.08));
    const dx = nextP[0] - p[0], dz = nextP[1] - p[1];
    const marchHeading = Math.hypot(dx, dz) > 0.005 ? Math.atan2(dx, -dz) : undefined;
    const paused = pauses.some(([start, end]) => time >= start && time < end);
    const gaze = openingRetreatCfg ? SampleDeterministicGaze({
      seed: 1009 + index * 97, time, tuning: openingRetreatCfg.tuning, role: index === 0 ? "leader" : "rifleman", moving: !paused, firing: false, pose: paused ? "kneel" : "walk",
    }) : null;
    return {
      p,
      pose: paused ? "kneel" : "walk",
      ...(marchHeading !== undefined ? { marchHeading } : {}),
      ...(gaze ? { gazeYaw: gaze.gazeYaw, gazePitch: gaze.gazePitch, gazeKind: gaze.gazeKind, splineProfile: openingRetreatCfg.profile } : {}),
      ...identity,
    };
  }
  const jump = BeatById("02f").start + 1.8 + index * 0.08;
  if (time < jump) return {p: rim, pose: "kneel", ...identity};
  if (time < BeatById("02f").end) {
    const stormRoute = plan.stormVia ? [rim, ...plan.stormVia, landing] : [rim, landing];
    return {p: SampleRoute(stormRoute, (time - jump) / (BeatById("02f").end - jump)), pose: "run", ...identity};
  }
  const melee = openingMeleePlans.find(plan => plan.ally === index);
  if (melee) {
    const extra = {...identity, heading: Math.PI / 2, meleePartnerId: `opening${6 + openingMeleePlans.indexOf(melee)}`};
    if (time < melee.contact) return {p: SampleRoute([landing, melee.allyPosition],
      (time - BeatById("02g").start) / (melee.contact - BeatById("02g").start)), pose: "run", ...extra};
    return {p: melee.allyPosition, pose: time < melee.escape ? "melee" : index < 10 ? "dead" : "wounded", ...extra};
  }
  if (index < FLOW_OPENING_DEFENSE.positions.length) {
    const defense = FLOW_OPENING_DEFENSE;
    const departure = BeatById("02g").start + defense.delay + index * defense.memberInterval;
    const position = defense.positions[index];
    const arrival = departure + Distance(landing, position) / defense.speed;
    if (time >= departure && time < BeatById("02h").start) return {
      p: SampleRoute([landing, position], (time - departure) / (arrival - departure)),
      pose: time < arrival ? "run" : "shoot", firing: time >= arrival,
      groupId: "OpeningDefense", status: time < arrival ? "追出支沟" : "沟口阻击", ...identity,
    };
    if (time >= BeatById("02h").start) {
      if (index >= 3) return {p: position, pose: "dead", ...identity};
      const returning = BeatById("02h").start;
      const returned = returning + Distance(position, landing) / defense.speed;
      return {p: SampleRoute([position, landing], (time - returning) / (returned - returning)),
        pose: time < returned ? "run" : "stand", status: "停止追击，回救冬瓜", ...identity};
    }
  }
  let pose = "stand";
  if (index >= 3 && time >= BeatById("02h").start) pose = index < 10 ? "dead" : "wounded";
  return {p: landing, pose, ...identity};
}

function OpeningGunTeam(time, index) {
  const origin = index === 1 ? [63,64.5] : [65 + index * 0.35,65];
  const route = [origin, ...FLOW_OPENING.gunRoute.slice(0, -1), [index * 0.65,-7]];
  const departure = BeatById("01c").start + index * FLOW_OPENING.gunInterval;
  const distance = Math.max(0, time - departure) * FLOW_OPENING.gunSpeed;
  const total = RouteLength(route);
  const moving = time > departure && distance < total;
  const pcg = SampleSquadSplinePoint({
    squadKey: "OpeningGunTeam",
    config: openingGunCfg,
    memberIndex: index,
    memberCount: 4,
    role: index === 0 ? "leader" : index === 2 ? "mgGunner" : "rifleman",
    route,
    distance,
    totalLength: total,
    time,
    moving,
    firing: false,
    pose: moving ? "run" : "stand",
  });
  return {
    p: pcg ? pcg.p : SampleRoute(route, distance / total),
    pose: moving ? "run" : "stand",
    ...(pcg ? { marchHeading: pcg.heading, gazeYaw: pcg.gazeYaw, gazePitch: pcg.gazePitch, gazeKind: pcg.gazeKind, splineProfile: pcg.splineProfile } : {}),
  };
}

function ReturnFromPit(actors, time) {
  const plan = FLOW_YAOWA_RETURN;
  const start = BeatById(plan.startBeat).start;
  const join = BeatById(plan.joinBeat).start;
  const end = BeatById(plan.exitBeat).start;
  if (time >= end) return;
  const distance = Math.max(0, time - start) * plan.speed;
  const total = RouteLength(plan.route);
  const yao = actors.find(actor => actor.id === "yao");
  if (time >= start && time < join) {
    yao.p = SampleRoute(plan.route, distance / total);
    yao.pose = distance < total ? "run" : "kneel";
  }
  for (const [index, member] of plan.survivors.entries()) {
    let actor = actors.find(entry => entry.id === member.id);
    if (!actor) {
      actor = Actor(member.id, member.name, "friend", "person", [...member.origin]);
      actors.push(actor);
    }
    if (time < start) continue;
    const route = [member.origin, ...plan.route.slice(1)];
    const length = RouteLength(route);
    const sampleDist = Math.max(0, Math.min(distance, length) - member.gap);
    const prePcg = SampleSquadSplinePoint({
      squadKey: "PitSurvivors",
      config: pitSurvivorsCfg,
      memberIndex: index,
      memberCount: plan.survivors.length,
      role: index === 0 ? "leader" : "rifleman",
      route,
      distance: sampleDist,
      totalLength: length,
      time,
      moving: time < join && sampleDist > 0 && sampleDist < length,
      firing: false,
      pose: "walk",
    });
    let p = prePcg ? prePcg.p : SampleRoute(route, sampleDist / length);
    let gazeProps = prePcg ? { marchHeading: prePcg.heading, gazeYaw: prePcg.gazeYaw, gazePitch: prePcg.gazePitch, gazeKind: prePcg.gazeKind, splineProfile: prePcg.splineProfile } : {};
    if (time >= join) {
      const endPcg = SampleSquadSplinePoint({
        squadKey: "PitSurvivors",
        config: pitSurvivorsCfg,
        memberIndex: index,
        memberCount: plan.survivors.length,
        role: index === 0 ? "leader" : "rifleman",
        route,
        distance: Math.max(0, length - member.gap),
        totalLength: length,
        time: join,
        moving: false,
        firing: false,
        pose: "walk",
      });
      const last = endPcg ? endPcg.p : SampleRoute(route, (length-member.gap)/length);
      const retreat = Keys(plan.retreatKeys).map(([stamp,x,z]) => [stamp+index*plan.retreatInterval,x,z]);
      const fullKeys = [[join,...last],...retreat,...Keys(member.evacuationKeys)];
      p = Track(fullKeys, time);
      const nextP = Track(fullKeys, time + 0.08);
      const dx = nextP[0] - p[0], dz = nextP[1] - p[1];
      const mh = Math.hypot(dx, dz) > 0.005 ? Math.atan2(dx, -dz) : undefined;
      const g = pitSurvivorsCfg ? SampleDeterministicGaze({ seed: 4201 + index * 131, time, tuning: pitSurvivorsCfg.tuning, role: "rifleman", moving: mh !== undefined, firing: false, pose: "walk" }) : null;
      gazeProps = g ? { ...(mh !== undefined ? { marchHeading: mh } : {}), gazeYaw: g.gazeYaw, gazePitch: g.gazePitch, gazeKind: g.gazeKind, splineProfile: pitSurvivorsCfg.profile } : {};
    }
    Object.assign(actor, {name: member.name, p:[p[0]+member.offset*Clamp(distance/5,0,1),p[1]], pose:"walk",
      wounded:true, alive:true, status:"负伤撤退", groupId:"PitSurvivors", ...gazeProps});
  }
}

let companionTracks = null;
function WoundedEvacuation(actors, time) {
  const plan = FLOW_WOUNDED_EVACUATION;
  const start = BeatById(plan.startBeat).start;
  if (time < start || time >= BeatById(plan.exitBeat).start) return;
  for (const [memberIndex, index] of plan.members.entries()) {
    const id = `openingAlly${index}`;
    let actor = actors.find(entry => entry.id === id);
    if (!actor) {
      actor = Actor(id, `川军 ${index - 2}`, "friend", "person", []);
      actors.push(actor);
    }
    const origin = OpeningRetreat(start, index).p;
    const route = [origin, ...plan.route.map(point => [point[0] + memberIndex * 0.6, point[1]])];
    const departure = start + memberIndex * plan.departureInterval;
    const length = RouteLength(route), arrival = departure + length / plan.speed;
    const evacuation = Keys(plan.evacuationKeys).map(([stamp,x,z]) => [stamp,x + memberIndex * 0.6,z]);
    const Position = stamp => {
      if (stamp < arrival) {
        const dist = Clamp((stamp - departure) * plan.speed, 0, length);
        const wPcg = SampleSquadSplinePoint({
          squadKey: "WalkingWounded",
          config: walkingWoundedCfg,
          memberIndex,
          memberCount: plan.members.length,
          role: memberIndex === 0 ? "leader" : "rifleman",
          route,
          distance: dist,
          totalLength: length,
          time: stamp,
          moving: stamp > departure && dist < length,
          firing: false,
          pose: "walk",
        });
        return wPcg ? wPcg.p : SampleRoute(route, dist / length);
      }
      return Track([[arrival,...route.at(-1)],...evacuation], stamp);
    };
    const p = Position(time), nextP = Position(time + 0.04), moving = Distance(p, nextP) > 0.002;
    const dx = nextP[0] - p[0], dz = nextP[1] - p[1];
    const mh = Math.hypot(dx, dz) > 0.002 ? Math.atan2(dx, -dz) : undefined;
    const wGaze = walkingWoundedCfg ? SampleDeterministicGaze({
      seed: 5107 + memberIndex * 113, time, tuning: walkingWoundedCfg.tuning, role: memberIndex === 0 ? "leader" : "rifleman", moving, firing: false, pose: moving ? "walk" : "wounded",
    }) : null;
    Object.assign(actor, {name:`川军 ${index - 2}（负伤）`, p, pose:moving ? "walk" : "wounded", alive:true, wounded:true, firing:false,
      groupId:"WalkingWounded", status:moving ? "轻伤先撤，沿沟去后送点" : time < departure ? "等前一名伤员起行" : "后送点待转运",
      ...(wGaze ? { ...(mh !== undefined ? { marchHeading: mh } : {}), gazeYaw: wGaze.gazeYaw, gazePitch: wGaze.gazePitch, gazeKind: wGaze.gazeKind, splineProfile: walkingWoundedCfg.profile } : {})});
    delete actor.meleePartnerId;
    delete actor.heading;
  }
  if (time < BeatById("03h").start) {
    const leader = actors.find(actor => actor.id === "luo");
    const keys = [[start,...OpeningRetreat(start,0).p],...Keys(plan.leaderKeys)];
    leader.p = Track(keys,time);
    const moving = Distance(leader.p,Track(keys,time+0.02)) > 0.001;
    Object.assign(leader,{pose:moving ? "walk" : "shoot", firing:!moving,
      status:moving ? "前导伤员，转移到南侧掩护位" : "守住南撤通路，掩护冬瓜和后续伤员"});
  }
}
const campDefenseTracks = FLOW_CAMP_DEFENSE.map(plan => ({...plan, track: Keys(plan.keys)}));
const ambushDefenseTracks = FLOW_AMBUSH_DEFENSE.map(plan => ({...plan, track: Keys(plan.keys)}));
const dragRearguardTracks = FLOW_DRAG_REARGUARD.map(plan => ({...plan,track:Keys(plan.keys),
  fall:BeatById(plan.fallBeat).start+BeatById(plan.fallBeat).duration*plan.fallFraction}));

function CampActors(actors, time) {
  if (time < BeatById("04b").start || time > BeatById("05a").end) return;
  for (const plan of campDefenseTracks) {
    const actor = actors.find(entry => entry.id === plan.id);
    actor.p = Track(plan.track, time);
    const moving = Distance(actor.p, Track(plan.track, time + 0.02)) > 0.001;
    const deployed = time >= BeatById("04b").start + BeatById("04b").duration * plan.readyFraction;
    Object.assign(actor, {pose: moving ? "run" : deployed ? "shoot" : "stand",
      firing: deployed && !moving, heavy: plan.heavy === true && deployed && !moving, coveringEvacuation: true,
      status: moving ? "转移阵位" : deployed ? "前沿阻击" : "准备前出"});
  }
  const loading = FLOW_CAMP_LOADING;
  if (time >= BeatById(loading.finishBeat).start) return;
  const loadingStart = BeatById(loading.startBeat).start;
  for (const [index, member] of loading.members.entries()) {
    const {id, name, route} = member;
    const finishStart = BeatById(loading.finishBeat).start - loading.finishSeconds;
    const cycle = ((Math.min(time, finishStart) - loadingStart + index * loading.memberDelaySeconds) % loading.cycleSeconds) / loading.cycleSeconds;
    const carrying = cycle < 0.5;
    const actor = actors.find(entry => entry.id === id);
    let p = SampleRoute(route, carrying ? cycle * 2 : (1 - cycle) * 2);
    if (time >= finishStart) p = SampleRoute([p, actor?.p ?? member.end], (time - finishStart) / loading.finishSeconds);
    const state = {p, pose: carrying ? "carry" : "walk", carryingAmmo: carrying,
      status: time >= finishStart ? "装车收尾" : carrying ? "搬弹药到车边" : "返回弹药堆"};
    if (actor) Object.assign(actor, state);
    else actors.push(Actor(id, name, "civilian", "person", p, state.pose, state));
  }
}

function AmbushActors(actors,time) {
  if(time<BeatById("06a").start||time>=BeatById("07a").start) return;
  for(const plan of ambushDefenseTracks) {
    const actor=actors.find(entry=>entry.id===plan.id),p=Track(plan.track,time);
    const moving=Distance(p,Track(plan.track,time+0.02))>0.001;
    Object.assign(actor,{p,pose:moving?"run":"shoot",firing:!moving,heavy:plan.heavy===true&&!moving,
      status:moving?"沿壕转移阵位":plan.heavy?"西侧浅壕吸引机枪塔":"弯北壕内交叉阻击"});
  }
}

function EvacuationActors(actors,time) {
  if(time<BeatById("06a").start||time>=BeatById("07c").end) return;
  const start=BeatById("06a").start,returnStart=BeatById("06h").start,finish=BeatById("06h").end;
  const shelter=LaneAtZ(314),geng=actors.find(actor=>actor.id==="geng"),nier=actors.find(actor=>actor.id==="nier");
  const finalTime=BeatById("07c").end,initial=CartAt(start),final=CartAt(finalTime);
  const Offset=(state,side,forward)=>[state.point[0]+Math.cos(state.heading)*side+Math.sin(state.heading)*forward,
    state.point[1]+Math.sin(state.heading)*side-Math.cos(state.heading)*forward];
  const Withdraw=(actor,origin,destination,delay)=>{
    const route=[origin,LaneAtZ(origin[1]),...SUNKEN_LANE_PTS.filter(point=>point[1]>origin[1]&&point[1]<destination[1]),LaneAtZ(destination[1]),destination];
    const length=RouteLength(route),distance=Math.max(0,time-start-delay)*1.15;
    Object.assign(actor,{p:SampleRoute(route,distance/length),pose:distance<length?"walk":"kneel",firing:false,
      status:distance<length?"沿凹路南撤，先去后方沟弯":"已到后方沟弯，隐蔽等后送车"});
  };
  for(const [index,id] of ["ammoCarrier1","ammoCarrier2"].entries()) {
    Withdraw(actors.find(entry=>entry.id===id),CartFollower(start,index?1.8:-1.8,-1-index*1.8),
      CartFollower(finalTime,index?1.8:-1.8,-1-index*1.8),index*2);
  }
  Withdraw(nier,Offset(initial,1,0.6),Offset(final,1,0.6),4);
  if(time>=finish) {
    Object.assign(geng,{p:CartFollower(time,-0.95,1.2),pose:"walk",status:"照看冬瓜，随车南撤"});
    return;
  }
  const returnToCart=BeatById("06b").start,cartSide=CartFollower(returnToCart+30,-0.95,1.2);
  const keys=[[start,...CartFollower(start,-0.95,1.2)],[start+30,...shelter],
    [returnToCart,...shelter],[returnToCart+30,...cartSide],[returnStart,...cartSide],
    [returnStart+6,94.5,289],[returnStart+18,94.5,289],[finish,...CartFollower(finish,-0.95,1.2)]];
  geng.p=Track(keys,time);
  geng.pose=Distance(geng.p,Track(keys,time+0.02))>0.001?"walk":"kneel";
  geng.status=time<returnToCart?"护送老乡过南弯":time<returnToCart+30?"折回照看冬瓜和驴车":time<returnStart?"照看冬瓜，垫轮备弹":"从车箱递第二捆";
}

function CoreActors(beat, time, player, progress, tankStart=BeatById("05a").start) {
  if(Number(beat.stage)>=11) return BeishaheActors(beat,time,player,progress,FLOW_TIMELINE);
  const cartState=CartAt(time),cart=cartState.point,heading=cartState.heading;
  const CartOffset=(side,forward)=>[cart[0]+Math.cos(heading)*side+Math.sin(heading)*forward,cart[1]+Math.sin(heading)*side-Math.cos(heading)*forward];
  const loadingProgress=Clamp((time-BeatById("06c").start)/BeatById("06c").duration,0,1);
  const aboard=time>=BeatById("06d").start;
  const winter=aboard?CartOffset(0,-0.1):time>=BeatById("06c").start?SampleRoute(winterLoadingRoute,loadingProgress):Track(winterKeys,time);
  const actors = [Actor("player", "顺子", "player", "person", player, beat.cover?"kneel":beat.pose)];
  if (beat.elevations) actors[0].elevation = SampleBeatElevation(beat, progress);
  if(beat.id==="04c") Object.assign(actors[0],{pose:progress<0.4?"run":"shoot",firing:progress>=0.4,status:progress<0.4?"前出射击壕":"前沿阻击"});
  const winterPose = time < OPENING_FRIENDLY_CRY_TIME ? "kneel" : "wounded";
  const winterStationary = !aboard && !(loadingProgress > 0) && winterPose === "wounded"
    && Distance(winter, Track(winterKeys, time + 0.5)) < 0.05 && winter[0] > 50 && winter[1] < 70;
  const winterExtra = aboard ? { parentId: "cart", elevation: 1.05, heading }
    : loadingProgress > 0 ? { elevation: 1.05 * Clamp((loadingProgress - 0.85) / 0.15, 0, 1), heading }
      : { ...(winterStationary ? { heading: -1.45 } : {}), ...(time >= OPENING_FRIENDLY_CRY_TIME && beat.id === "02b" ? { status: "受刺惨叫" } : {}) };
  actors.push(Actor("winter", "冬瓜", "friend", "quilt", winter, winterPose, winterExtra));
  const atCamp = beat.stage === "04", village = Number(beat.stage) >= 8;
  const offset = (x, z) => [player[0] + x, player[1] + z];
  let luo = offset(-1.4, -2.5), he = offset(1.1, 0), liu = offset(-0.7, -4), yao = offset(-2, 1);

  if (beat.pose === "drag") he = beat.stage === "03"
    ? (beat.id === "03h" ? offset(-0.25, -0.95) : offset(0.95, 0.1))
    : offset(0, 0.95);
  if (beat.stage === "03") {
    if (beat.id === "03g") {
      luo = [22, 69.5]; he = [23.8, 67.9]; liu = [24.0, 67.2]; yao = [24, 73];
    } else if (beat.id === "03h") {
      luo = offset(-0.3, -1.6); liu = offset(-0.35, -2.0); yao = offset(-0.35, -2.6);
    } else {
      // 03a–03f 顺东西向支沟西撤，班内掩护位置留在沟底，不上北面陡坎（2026-12-01）
      luo = offset(1.6, 0.1); liu = offset(-2.6, -0.15); yao = [0, -7];
    }
  }
  if (atCamp) { luo = [57,150]; he = [49,152]; liu = [52,150]; yao = [50,149]; }
  if (beat.stage === "06" && ["06g","06h"].includes(beat.id)) yao = [81,278];
  if (village && beat.stage !== "10") {
    luo = Track(Keys([["08a",0,98,348],["08a",1,102,383],["08e",1,110,386.6],
      ["08f",1,108.3,400.5],["09a",1,104.75,411.6],["09b",1,104.75,436.4],["09c",1,104.8,441.4],
      ["09i",1,105.8,456.5],["09j",1,106.5,460.5]]),time);
    he=[luo[0]+1,luo[1]+1.2];
    yao=time<BeatById("08a").end?offset(-2,1):[100,384];
  }
  actors.push(Actor("luo", "罗班长", "friend", "person", luo, beat.id === "03g" ? "shoot" : "stand"));
  actors.push(Actor("he", "何有田", "friend", "person", he, beat.pose === "drag" ? "drag" : "stand"));
  actors.push(Actor("liu", "刘文财", "friend", "person", liu, beat.stage === "03" ? "shoot" : "stand"));
  actors.push(Actor("yao", "幺娃", "friend", "person", yao, ["06g","06h"].includes(beat.id) ? "shoot" : "stand"));
  if (Number(beat.stage) >= 4) {
    actors.push(Actor("cart", "老耿的车", "civilian", "cart", cart, "stand",{heading}));
    actors.push(Actor("donkey", "毛驴", "civilian", "donkey", CartOffset(0,2.3), "walk",{heading}));
    actors.push(Actor("geng", "老耿", "civilian", "person", CartFollower(time,-0.95,1.2), "stand"));
    if(Number(beat.stage)<8) {
      const evacuating=time>=BeatById("04d").start;
      Object.assign(actors.at(-1),{pose:evacuating?"run":"stand",status:evacuating?"趁阻击带车后撤":"等待装运"});
    }
    for(const [index,member] of FLOW_CAMP_LOADING.members.slice(1).entries()) {
      const position=CartFollower(time,index?1.8:-1.8,-1-index*1.8);
      const moving=Distance(position,CartFollower(time+0.02,index?1.8:-1.8,-1-index*1.8))>0.001;
      const departing=time>=BeatById("04d").start&&time<BeatById("06a").start;
      actors.push(Actor(member.id,member.name,"civilian","person",position,moving||departing?"run":"kneel",
        {status:moving?"弹药已装车，随车后撤":"车旁隐蔽照看弹药"}));
    }
    let nier = CartOffset(1,0.6);
    if(beat.id === "08g") nier=SampleRoute([[104.6,379.3],[99,380],[80,382],[80,392]],progress);
    if(beat.stage === "09") nier=offset(-0.8,1.2);
    if(beat.id === "09h") nier=SampleRoute([[90.7,484.6],[90.7,473],[93.3,473],[94,484.6]],progress);
    if(beat.stage === "10" && time < BeatById("10d").end) nier=Track(Keys([["10a",0,101,478],["10b",1,108,483],["10c",1,109,465],["10d",1,113.25,505]]),time);
    actors.push(Actor("nier", "妮儿", "civilian", "child", nier, "stand"));
  }
  if (time >= tankStart) {
    const firstBurned = time >= BeatById("06f").start + BeatById("06f").duration * 0.8;
    const secondBurned = time >= BeatById("06h").start + BeatById("06h").duration * 0.8;
    const tankTime=time-tankStart+BeatById("05a").start;
    const first=TankState(tankKeys,tankTime,0),second=TankState(secondTankKeys,tankTime,FLOW_GROUND.tankMoveS);
    if(firstBurned) Object.assign(first,{moving:false,status:"第一捆命中，焚毁"});
    if(secondBurned) Object.assign(second,{moving:false,status:"第二捆命中，焚毁"});
    const tankPosition=first.p;
    const luoActor=actors.find(actor=>actor.id==="luo");
    const yaoActor=actors.find(actor=>actor.id==="yao");
    const turretTarget=["06g","06h"].includes(beat.id)?yao:(beat.stage==="06"&&Math.floor(time/6)%2===0&&luoActor?luoActor.p:player);
    const turret=time<BeatById("06a").start?first.heading
      :Math.atan2(turretTarget[0]-tankPosition[0],-(turretTarget[1]-tankPosition[1]))+Math.sin(time*0.8)*0.12;
    actors.push(Actor("tank1", "九四式 · 头车", "enemy", "tank", tankPosition, firstBurned ? "burn" : "stand",
      { ...first, surface:"ground", turret:firstBurned?first.heading:turret, disabled:firstBurned }));
    const secondTarget=beat.stage==="06"&&(yaoActor?.p)?yaoActor.p:player;
    const secondTurret=!secondBurned&&beat.stage==="06"
      ?Math.atan2(secondTarget[0]-second.p[0],-(secondTarget[1]-second.p[1])):second.heading;
    actors.push(Actor("tank2", "九四式 · 后车", "enemy", "tank", second.p, secondBurned?"burn":"stand",
      { ...second, surface:"ground", turret:secondTurret, disabled:secondBurned }));
  }
  if (time >= BeatById("04c").start && time < BeatById("06c").start) {
    const down = beat.id === "06b";
    const pose = down ? "dead" : beat.id === "04c" ? "carry" : "walk";
    // 一前一后顺着担架走的方向站（2026-11-30）：原来固定按 z 错开，凹路往东那一段后头那人就站到了沟坎上
    const ahead=Track(winterKeys,time+0.6),behind=Track(winterKeys,time-0.6);
    const hx=ahead[0]-behind[0],hz=ahead[1]-behind[1],hl=Math.hypot(hx,hz);
    const [ux,uz]=hl>0.05?[hx/hl,hz/hl]:[0,-1];
    actors.push(Actor("carrier1", "抬担架的老乡", "civilian", "person", [winter[0]+ux*1.7,winter[1]+uz*1.7], pose));
    actors.push(Actor("carrier2", "抬担架的老乡", "civilian", "person", [winter[0]-ux*1.7,winter[1]-uz*1.7], pose));
  }
  if (beat.id === "06c") actors.push(Actor("veteran", "抱捆老兵", "friend", "person", SampleRoute([[90.5,270],[93.2,269],[96.6,269],[98.2,272]], Math.min(1,progress*2)), progress > 0.5 ? "dead" : "run"));
  if(beat.stage === "10") {
    for(let index=0;index<12;index++) {
      const cross=stretcherCrossings[index];
      const p=Track([[cross-130,115,380],[cross-115,100,383],[cross-42,100,456-index%4*2.8],
        [cross-22,100,456-index%4*2.8],[cross-14,100,461],[cross-8,104,465],[cross-2,109,469],[cross,109,472],
        [cross+16,109,493],[cross+30,113.25,505],[cross+55,117,527],[cross+80,117,552]],time);
      actors.push(Actor(`stretcher${index}`,`担架 ${index+1}`,"civilian","quilt",p,"wounded"));
    }
    if(beat.id >= "10h") actors.push(Actor("platoon","负伤排长","friend","person",offset(-1,-3),"drag"));
  }
  if(companionTracks) for(const actor of actors) {
    if(companionTracks[actor.id]) actor.p=Track(companionTracks[actor.id],time);
  }
  CampActors(actors, time);
  AmbushActors(actors,time);
  if(time>=BeatById("03a").start && time<BeatById("04a").end) {
    for(const plan of dragRearguardTracks) {
      const p=Track(plan.track,Math.min(time,plan.fall));
      const dead=time>=plan.fall;
      const moving=!dead && Distance(p,Track(plan.track,time+0.02))>0.001;
      actors.push(Actor(plan.id,plan.name,"friend","person",p,dead?"dead":moving?"run":"shoot",
        {groupId:"DragRearguard",target:"enemy",fall:plan.fall,firing:!dead&&!moving,status:dead?"掩护撤退时牺牲":moving?"交替撤退":"殿后掩护"}));
    }
  }
  if (Number(beat.stage) <= 2) {
    for (const [index, id] of ["luo", "he", "liu"].entries()) Object.assign(actors.find(actor => actor.id === id), OpeningRetreat(time, index));
    Object.assign(actors.find(actor => actor.id === "yao"), OpeningGunTeam(time, 0));
  }
  if (time < BeatById("04a").start) {
    for (let index = 3; index < FLOW_OPENING.retreatCount; index++) actors.push(Actor(`openingAlly${index}`, `川军 ${index - 2}`, "friend", "person", [], "stand", OpeningRetreat(time, index)));
  }
  if (time < BeatById("04a").start) {
    for (const [index, name] of ["传令兵", "机枪手", "机枪副手"].entries()) {
      const state = OpeningGunTeam(time, index + 1);
      if (index === 1 && time >= BeatById("02c").start) state.pose = "dead";
      if (index === 0 && time < BeatById("01c").start) {
        state.p = Track(Keys([["01a",0,30,66.8],["01b",0,46,65.6],["01b",1,63,64.5]]), time);
        state.pose = "run";
      }
      actors.push(Actor(`openingGun${index}`, name, "friend", "person", [], "stand", state));
    }
  }
  ReturnFromPit(actors, time);
  WoundedEvacuation(actors, time);
  if(aboard&&actors.some(actor=>actor.id==="nier")&&(time>=BeatById("10d").end||Number(beat.stage)<8)) actors.find(actor=>actor.id==="nier").p=CartOffset(1,0.6);
  EvacuationActors(actors,time);
  StreetDefenseActors(actors,beat,time);
  StageVillageActors(actors,time,FLOW_TIMELINE,stretcherCrossings);
  return actors;
}

function BuildCompanionTracks() {
  const tracks=Object.fromEntries(["luo","he","liu","yao","nier"].map((id)=>[id,[]]));
  for(const beat of FLOW_TIMELINE) {
    const positions=Object.fromEntries(Object.keys(tracks).map((id)=>[id,[]]));
    for(let index=0;index<=10;index++) {
      const progress=index/10;
      const actors=CoreActors(beat,beat.start+beat.duration*progress,SampleBeatRoute(beat,progress),progress);
      for(const id of Object.keys(tracks)) {
        const actor=actors.find((entry)=>entry.id===id);
        if(actor) positions[id].push(actor.p);
      }
    }
    for(const id of Object.keys(tracks)) {
      if(!positions[id].length) continue;
      const previous=tracks[id].at(-1);
      const points=previous?[previous.slice(1),...positions[id]]:positions[id];
      const lengths=points.slice(1).map((point,index)=>Distance(points[index],point));
      const total=lengths.reduce((sum,length)=>sum+length,0);
      const stationary=positions[id].every((point)=>Distance(point,positions[id][0])<0.01);
      const travelDuration=stationary?Math.min(beat.duration,total/1.8):beat.duration;
      if(!previous) tracks[id].push([beat.start,...points[0]]);
      let traveled=0;
      for(let index=1;index<points.length;index++) {
        traveled+=lengths[index-1];
        if(lengths[index-1]>0) tracks[id].push([beat.start+travelDuration*traveled/total,...points[index]]);
      }
      tracks[id].push([beat.end,...points.at(-1)]);
    }
  }
  return tracks;
}

companionTracks=BuildCompanionTracks();

function OpeningActors(time) {
  const retreat = FLOW_OPENING_RETREAT;
  if (time < BeatById("01c").start || time >= BeatById(retreat.endBeat).end) return [];
  const defeated = time >= BeatById("02g").start;
  return Array.from({ length: 9 }, (_,index) => {
    const laneIdx = index < 2 ? 0 : index < 6 ? 1 : 2;
    const laneStart = laneIdx === 0 ? 0 : laneIdx === 1 ? 2 : 6;
    const laneCount = laneIdx === 0 ? 2 : laneIdx === 1 ? 4 : 3;
    const laneMember = index - laneStart;
    const laneRole = laneIdx === 0 ? (laneMember === 0 ? "mgGunner" : "mgAssistant") : (laneMember === 0 ? "leader" : "rifleman");
    const route = [...FLOW_OPENING.enemyRoutes[laneIdx], FLOW_OPENING.enemyPositions[index]];
    const total = RouteLength(route);
    const born = OPENING_ENEMY_ENTRY_TIME + index * FLOW_OPENING.enemyInterval;
    const arrival = born + total / FLOW_OPENING.enemySpeed;
    const rawDist = Clamp((time - born) * FLOW_OPENING.enemySpeed, 0, total);
    const movingIn = time >= born && time < arrival;
    const pcg = SampleSquadSplinePoint({
      squadKey: `OpeningEnemyLane${laneIdx}`,
      config: openingEnemyCfgs[laneIdx],
      memberIndex: laneMember,
      memberCount: laneCount,
      role: laneRole,
      route,
      distance: rawDist,
      totalLength: total,
      time,
      moving: movingIn,
      firing: false,
      pose: movingIn ? "run" : "stand",
    });
    let p = pcg ? pcg.p : SampleRoute(route, (time - born) / (arrival - born));
    if (time < born || index < 6 && time >= BeatById(retreat.blockBeat).start) return null;
    const melee = openingMeleePlans[index - 6];
    if (melee && time >= melee.approach && time < melee.escape) {
      p = SampleRoute([FLOW_OPENING.enemyPositions[index], melee.enemyPosition],
        (time - melee.approach) / (melee.contact - melee.approach));
      return Actor(`opening${index}`, "日军", "enemy", "person", p, time < melee.contact ? "run" : "melee",
        {born,arrival,heading:-Math.PI / 2,meleePartnerId:`openingAlly${melee.ally}`});
    }
    if (melee && time >= melee.escape) {
      const rally = BeatById(retreat.rallyBeat);
      const approaching = time < rally.end;
      const spread = Clamp((time - melee.escape) / (melee.arrival - melee.escape), 0, 1);
      const escapeRoute = time < rally.start ? melee.route : [retreat.rally, retreat.junction, retreat.block];
      const escTotal = RouteLength(escapeRoute);
      const escFrac = time < rally.start ? spread : Clamp((time - rally.start) / rally.duration, 0, 1);
      const end = BeatById(retreat.endBeat);
      const fall = end.start+end.duration*retreat.fallFractions[index-6];
      const dead = time >= fall;
      const moving = time < rally.start ? time < melee.arrival : approaching;
      const escPcg = !dead ? SampleSquadSplinePoint({
        squadKey: "OpeningSurvivors",
        config: openingSurvivorsCfg,
        memberIndex: index - 6,
        memberCount: 3,
        role: index === 6 ? "leader" : "rifleman",
        route: escapeRoute,
        distance: escFrac * escTotal,
        totalLength: escTotal,
        time,
        moving,
        firing: !dead && !moving,
        pose: moving ? "run" : "shoot",
      }) : null;
      p = escPcg ? escPcg.p : SampleRoute(escapeRoute, escFrac);
      p = [p[0],p[1]+(index-7)*0.45*spread];
      return Actor(`opening${index}`, "退逃日军", "enemy", "person", p, dead ? "dead" : moving ? "run" : "shoot",
        {groupId:"OpeningSurvivors",firing:!dead&&!moving,fall,born,arrival,
          ...(escPcg ? { marchHeading: escPcg.heading, gazeYaw: escPcg.gazeYaw, gazePitch: escPcg.gazePitch, gazeKind: escPcg.gazeKind, splineProfile: escPcg.splineProfile } : {})});
    }
    const firing = index === 0 && !defeated && time >= arrival && time >= OPENING_GUNFIRE_TIME && time < BeatById("02f").start;
    const pose = defeated && index < 6 ? "dead" : time < arrival ? "run" : firing ? "shoot" : index < 2 ? "kneel" : "stand";
    const status = index === 0 && !defeated
      ? (time < arrival ? "静默包抄" : firing ? "向后沟扫射（无停火预警）" : "静默架枪")
      : (index >= 6 && !defeated && time >= arrival ? "守支沟西口警戒" : undefined);
    return Actor(`opening${index}`, index < 2 ? "北沿机枪组" : index === 3 ? "老兵乙" : index === 4 ? "丙" : index === 5 ? "新兵丁" : "日军", "enemy", "person", p, pose, {
      born, arrival, firing, status,
      ...(index >= 6 && time >= arrival ? { heading: -Math.PI / 2 } : {}),
      ...(pcg && pose !== "dead" && !firing ? { marchHeading: pcg.heading, gazeYaw: pcg.gazeYaw, gazePitch: pcg.gazePitch, gazeKind: pcg.gazeKind, splineProfile: pcg.splineProfile } : {}),
    });
  }).filter(Boolean).concat((() => {
    const extras = [];
    const t02a = BeatById("02a").start, t02f = BeatById("02f").start, t02g = BeatById("02g").start, t02h = BeatById("02h").start;
    if (time >= t02a && time < t02h) {
      const woundedDead = time >= t02a + 14.5;
      extras.push(Actor("openingWounded", "无名重伤川军", "friend", "person", [58.6, 64.5], woundedDead ? "dead" : "wounded", {
        status: woundedDead ? "遭老兵乙补刀牺牲" : "泥沟挣扎",
      }));
      const interpDead = time >= t02f + 3.2;
      extras.push(Actor("interpreter", "翻译", "enemy", "person", interpDead ? [54.2, 64.2] : [58.5, 64.4], interpDead ? "dead" : "stand", {
        status: interpDead ? "逃窜遭追砍倒毙" : "哈腰翻译审问",
      }));
      const officerDead = time >= t02g + 4.8;
      const officerPos = time >= t02g ? [57.8, 65.4] : [57.6, 64.1];
      extras.push(Actor("openingOfficer", "日军军官", "enemy", "person", officerPos,
        officerDead ? "dead" : time >= t02g ? "melee" : "stand", {
          heading: -Math.PI / 2,
          status: officerDead ? "被顺子大刀劈毙" : time >= t02g ? "负伤举刀扑向顺子" : "冷血审问逼杀新兵",
        }));
    }
    return extras;
  })());
}

function Effects(beat, time, progress, actors) {
  const effects = [], player = actors[0];
  const winter = actors.find((actor) => actor.id === "winter");
  const tank = actors.find((actor) => actor.id === "tank1");
  const AddArc = (a,b,t0,length) => {
    const phase = (time-t0)/length;
    if (phase>=0 && phase<=1) effects.push({ kind: "grenade", a,b, phase });
    if (phase>1 && phase<1.7) effects.push({ kind: "blast", p:b, age:(phase-1)*length });
  };
  if (beat.fx === "rescue") {
    AddArc(actors.find(actor=>actor.id === "luo").p,[54.5,61.4],beat.start,2.5);
    AddArc(actors.find(actor=>actor.id === "he").p,[57.5,61.2],beat.start+0.4,2.5);
  }
  if (beat.fx === "returnGrenade") {
    AddArc(beat.grenadeFrom??[21,61],[winter.p[0],winter.p[1]],beat.start,2.2);
    AddArc(winter.p,beat.grenadeFrom??[21,61],beat.start+4,2.1);
  }
  if (["trackBlast","engineBlast","collapse"].includes(beat.fx)) {
    const age = time - (beat.start + beat.duration * 0.8);
    const target=actors.find(actor=>actor.id===beat.blastTarget)??tank;
    if (age >= 0 && age < 5) effects.push({ kind: "blast", p: target?.p ?? player.p, age });
  }
  const targets = actors.filter((actor) => actor.side === "enemy" && actor.pose !== "dead" && actor.kind !== "tank" && actor.pose !== "run");
  const blockers = actors.filter((actor) => actor.groupId === "OpeningSurvivors" && actor.firing);
  const forwardDefenders = actors.filter(actor => actor.groupId === "OpeningDefense" && actor.pose !== "dead");
  for (const actor of blockers) {
    const target = forwardDefenders.reduce((nearest, defender) => !nearest || Distance(actor.p, defender.p) < Distance(actor.p, nearest.p) ? defender : nearest, null);
    effects.push({kind:"fire",a:actor.p,b:target?.p ?? player.p,side:"enemy",phase:(time*2.3+actor.p[1])%1});
  }
  for (const defender of forwardDefenders.filter(actor => actor.firing)) {
    const target = actors.filter(actor => ["OpeningSurvivors","ForkRelief"].includes(actor.groupId) && actor.pose !== "dead")
      .reduce((nearest, enemy) => !nearest || Distance(defender.p, enemy.p) < Distance(defender.p, nearest.p) ? enemy : nearest, null);
    if (target) effects.push({kind:"fire",a:defender.p,b:target.p,side:"friend",phase:(time*2.1+defender.p[0])%1});
  }
  if (blockers.length) for (const id of ["luo","liu"]) {
    const defender = actors.find((actor) => actor.id === id);
    if (defender.pose === "walk") continue;
    effects.push({kind:"fire",a:defender.p,b:blockers[0].p,side:"friend",phase:(time*2.1+defender.p[0])%1});
  }
  for (const defender of actors.filter(actor => actor.firing && !actor.defenseSector && campDefenseTracks.some(plan => plan.id === actor.id))) {
    const target = targets.reduce((nearest, enemy) => !nearest || Distance(defender.p, enemy.p) < Distance(defender.p, nearest.p) ? enemy : nearest, null);
    if (target) effects.push({kind:"fire",a:defender.p,b:target.p,side:"friend",heavy:defender.heavy,phase:(time*3+defender.p[0])%1});
  }
  if (["shoot","retreat"].includes(player.pose) && targets.length && !player.defenseSector) {
    const target = targets[Math.floor(time/3) % targets.length];
    effects.push({ kind: "fire", a:player.p, b:target.p, side:"player", phase:(time*1.2)%1 });
  }
  for(const tank of actors.filter(actor=>beat.stage==="06"&&actor.kind==="tank"&&actor.pose!=="burn")) {
    const cover=actors.filter(actor=>actor.coveringEvacuation && actor.firing)
      .reduce((nearest,actor)=>!nearest||Distance(tank.p,actor.p)<Distance(tank.p,nearest.p)?actor:nearest,null);
    const yaoPos=actors.find((actor)=>actor.id==="yao")?.p;
    const luoPos=actors.find((actor)=>actor.id==="luo")?.p;
    const hePos=actors.find((actor)=>actor.id==="he")?.p;
    const sectorTargets=tank.id==="tank2"
      ?[yaoPos,luoPos,player.p].filter(Boolean)
      :[luoPos,hePos,player.p].filter(Boolean);
    const rotated=sectorTargets[Math.floor(time/6)%sectorTargets.length];
    const target = ["06g","06h"].includes(beat.id) ? yaoPos : cover?.p ?? rotated ?? player.p;
    effects.push({ kind:"fire", a:tank.p, b:target, side:"enemy", heavy:true, phase:(time*5)%1 });
  }
  if (["crossfire","north"].includes(beat.fire) && beat.stage === "02") {
    const gunner = actors.find(actor => actor.id === "opening0");
    const leader = actors.find(actor => actor.id === "luo");
    if (gunner?.firing) {
      effects.push({kind:"fire",a:gunner.p,b:leader.p,side:"enemy",phase:(time*6)%1,heavy:true});
    }
    const westGun = actors.find(actor => actor.id === "openingGun1");
    if (gunner?.firing && beat.fire === "crossfire" && westGun && westGun.pose !== "run") effects.push({kind:"fire",a:westGun.p,b:gunner.p,side:"friend",phase:(time*3)%1,heavy:true});
  }
  if (beat.id === "03g") effects.push({kind:"fire",a:[22,69.5],b:[12,44],side:"friend",phase:(time*5)%1,heavy:true});
  const rearTank=actors.find(actor=>actor.id==="tank2"&&actor.pose!=="burn");
  if (["06g","06h"].includes(beat.id)&&rearTank) effects.push({kind:"fire",a:actors.find(actor=>actor.id==="yao").p,b:rearTank.p,side:"friend",phase:(time*5)%1});
  if (beat.fx === "planes") {
    for (let index=0;index<3;index++) effects.push({kind:"plane",p:[105+(index-1)*9,180+progress*150-index*6],height:35});
  }
  if(beat.fx === "mortar") {
    const cycle=Math.floor((time-beat.start)/12),phase=((time-beat.start)%12)/3;
    const landing=[[127,467],[120,466],[113,474],[113,465]][Math.min(cycle,3)];
    const mortar=actors.find(actor=>actor.groupId==="MortarTeam" && actor.pose!=="dead");
    if(phase<=1 && mortar) effects.push({kind:"grenade",a:mortar.p,b:landing,phase});
    else if(mortar && phase>1 && phase<1.7) effects.push({kind:"blast",p:landing,age:(phase-1)*2});
  }
  if(beat.fx === "artillery") {
    const age=(time-beat.start)%5;
    const behind=[player.p[0]+Math.sin(Math.floor(time/5))*4,player.p[1]-5];
    effects.push({kind:"blast",p:behind,age});
  }
  if(beat.fx === "yardBlast") {
    const age=(time-beat.start)%12;
    if(age<3) {effects.push({kind:"blast",p:[111,465],age});effects.push({kind:"blast",p:[116,464],age:age+0.4});}
  }
  if(beat.fx === "runner") effects.push({kind:"runner",p:SampleRoute([[110,465],[180,465],[230,465]],progress)});
  if(beat.fx === "column") for(let index=0;index<14;index++) effects.push({kind:"column",p:[225+index*2-progress*10,330+index*3+progress*10]});
  return effects;
}

export { CoreActors as SharedFrontActors, OpeningActors as SharedFrontOpeningActors, Effects as SharedFrontEffects };
export const DEFAULT_ENCOUNTER_DOCUMENT = CreateEncounterDocument(FLOW_TIMELINE, FLOW_WAVES);
const compiledDocuments = new WeakMap();

export function EvaluateFlow(requestedTime, document = DEFAULT_ENCOUNTER_DOCUMENT) {
  const time = Clamp(Number.isFinite(requestedTime) ? requestedTime : 0, 0, FLOW_DURATION);
  const beat = FLOW_TIMELINE.find((entry) => time < entry.end) ?? FLOW_TIMELINE.at(-1);
  const stage = STAGE_TIMELINE.find((entry) => entry.id === beat.stage);
  const progress = Clamp((time - beat.start) / beat.duration, 0, 1);
  let player = SampleBeatRoute(beat, progress);
  if (!compiledDocuments.has(document)) compiledDocuments.set(document, CompileEncounters(document, FLOW_TIMELINE));
  const tankTrigger=compiledDocuments.get(document).triggers.find((trigger)=>trigger.id==="Trigger_TankEscort");
  const tankStart=tankTrigger?.firedAt??Infinity;
  const actors = CoreActors(beat,time,player,progress,tankStart);
  if(Number(beat.stage)<11) actors.push(...VillageCasualties(time));
  const encounter = SampleEncounters(compiledDocuments.get(document), time, actors, (sampleTime)=>{
    const sampleBeat=FLOW_TIMELINE.find((entry)=>sampleTime<entry.end)??FLOW_TIMELINE.at(-1);
    const sampleProgress=Clamp((sampleTime-sampleBeat.start)/sampleBeat.duration,0,1);
    return CoreActors(sampleBeat,sampleTime,SampleBeatRoute(sampleBeat,sampleProgress),sampleProgress,tankStart);
  });
  actors.push(...OpeningActors(time), ...encounter.actors);
  if(Number(beat.stage)>=11) ApplyBeishaheSurfaces(actors,time,FLOW_TIMELINE);
  const villageEngaged=time>=BeatById("09j").start && time<BeatById("09j").end;
  if(time>=BeatById("08a").start && time<BeatById("09j").end) {
    for(const id of ["luo","he","yao"]) {
      const actor=actors.find(entry=>entry.id===id);
      const firing=villageEngaged && (id!=="yao" || time>=BeatById("09j").start+1.5);
      Object.assign(actor,{firing,pose:firing?"shoot":"kneel",status:firing?id==="yao"?"班长开火后，从坡道接战":"从东院发起战斗":"隐蔽待命，不暴露友军位置"});
    }
  }
  const effects = [...(Number(beat.stage)<11?Effects(beat,time,progress,actors):[]),
    ...encounter.effects, ...StreetDefenseFire(actors,time), ...BeishaheEffects(beat,time,progress,actors,FLOW_TIMELINE)];
  if(villageEngaged) {
    for(const id of ["luo","he","yao"]) {
      const actor=actors.find(entry=>entry.id===id);
      const target=actors.find(entry=>entry.groupId===(id==="yao"?"VillageGun":"VillageRifles") && entry.pose!=="dead")
        || actors.find(entry=>["VillageGun","VillageRifles"].includes(entry.groupId) && entry.pose!=="dead");
      if(actor.firing && target) effects.push({kind:"fire",a:actor.p,b:target.p,side:actor.side,heavy:id==="yao",phase:(time*3.2+actor.p[0])%1,sourceId:actor.id,targetId:target.id});
    }
  }
  if(Number(beat.stage)<11) VillageGunfire(time, actors, effects);
  if (beat.id === "03h") {
    actors[0].pose = (progress >= 0.22 && progress < 0.32) || (progress >= 0.5 && progress < 0.6) ? "shoot" : "drag";
    const pursuer = encounter.actors.find(actor => actor.wave === "RearPursuit" && actor.pose !== "dead");
    if (pursuer) for (const id of ["luo", "liu", ...(actors[0].pose === "shoot" ? ["player"] : [])]) {
      const defender = actors.find(actor => actor.id === id);
      effects.push({kind:"fire", a:defender.p, b:pursuer.p, side:defender.side, phase:(time*3.2+defender.p[0])%1});
    }
  }
  effects.push(...SampleArtilleryEffects(FLOW_FRONT_ARTILLERY_SCHEDULE, time));
  player = ApplyArtilleryEvasion(FLOW_FRONT_ARTILLERY_SCHEDULE, time, actors, player);
  const evadingIds = new Set(actors.filter((actor) => actor.evadingArtillery).map((actor) => actor.id));
  if (evadingIds.size) {
    for (let i = effects.length - 1; i >= 0; i--) {
      const eff = effects[i];
      if (eff.kind === "fire" && (evadingIds.has(eff.sourceId) || (eff.side === "player" && evadingIds.has("player")))) {
        effects.splice(i, 1);
      }
    }
  }
  const zone = beat.zone ? { p:beat.zone.slice(0,2), radius:beat.zone[2], condition:beat.gate, active:progress>=0.75 } : null;

  const nearest = actors.filter((actor)=>actor.side === "enemy" && actor.pose !== "dead")
    .reduce((value,actor)=>Math.min(value,Distance(player,actor.p)),Infinity);
  const stretchersPassed=beat.stage === "10" ? stretcherCrossings.filter(cross=>time>=cross).length : null;
  const defenseWarning=time>=streetWarningStart && time<streetWarningStart+FLOW_STREET_DEFENSE.warning.seconds
    ?FLOW_STREET_DEFENSE.warning.text:null;
  const dialogue = SampleFlowDialogue(beat, time, actors);
  const stealth = VillageStealthAt(time,FLOW_TIMELINE);
  const signals=BeishaheSignals(time,FLOW_TIMELINE);
  const nightBlend=time<BeatById("17a").start?0:Clamp((time-BeatById("17a").start)/(BeatById("18g").start-BeatById("17a").start),0,1);
  return {time,beat,stage,progress,player,actors,effects,dialogue,spawns:encounter.groups,groups:encounter.groups,triggers:encounter.triggers,zone,nearest,stretchersPassed,defenseWarning,stealth,signals,nightBlend};
}

export function FormatFlowTime(time) {
  const seconds = Math.floor(time);
  return `${String(Math.floor(seconds/60)).padStart(2,"0")}:${String(seconds%60).padStart(2,"0")}`;
}
