// Narrative source is the 2026-11-11 Notion script. Coordinates reuse the
// FirstLevelWhitebox space drawings. Timing, cover offsets and wave intervals
// describe this planning preview and have not been validated by gameplay.
import { BEISHAHE_STAGES, BEISHAHE_BEATS, BEISHAHE_DIALOGUE, BEISHAHE_WAVES } from "./Data_LevelFlowBeishahe.mjs";
export const FLOW_SOURCE = {
  url: "https://app.notion.com/p/3fb60335331c81faa38dfe84c25d29f0",
  revision: "01–07 2026-11-11；11–18 第五版 2026-11-16",
  coordinateSource: "FirstLevelEncounter (forked from FirstLevelWhitebox / L1Map0107 / L0610Space)",
  notice: "调度预演 · 点位与时刻为演示值",
};

// Restore the existing 08A screenplay beat. Seconds are relative to 08A,
// after the squad reaches the village mouth. Bodies remain on the same street.
export const FLOW_VILLAGE_STEALTH = {
  fromBeat: "08f", attackBeat: "09j", checkpointBeat: "09a",
  pullBeat: "09b", pullSeconds: 1.8, pullLeadSeconds: 0.3, patrolClearSeconds: 32,
  exposureGraceSeconds: 1.25, alarmSeconds: 2.5,
  detectionRangeM: 24, detectionHalfAngleDeg: 60, enemyEyeM: 1.45, lookAt: [84.5,429.5],
  playerCover: [80,426.7], liuCover: [80.9,426.9], nierCover: [79.8,427.2],
  objective: "隐蔽绕到枪眼后方，途中禁止开火",
  failure: "绕后行动暴露，后送通道被封锁",
  tether: [107.9,380], cart: [104.6,379.3],
  shelters: [[45,48.5,52,55.5],[63,66.5,70,73.5],[112,115.5,119,122.5]],
  patrol: {
    id: "TempleSearch", label: "关帝庙搜巷兵", beat: "09a", endBeat: "09b",
    side: "enemy", target: "none", enabled: true,
    area: {shape:"rect",center:[94.5,433.5],size:[1,1]},
    route: [[94.5,433.5],[92,433.5],[88,435],[84.5,429.5],[88,435],[92,433.5],[94.5,433.5]],
    count: 2, maxAlive: 2, interval: 0, lifetime: 1000, speed: 2.2,
    behavior: "withdraw", deployDelay: 60, spawnOffsets: [[0,0],[1,0.6]],
    afterRouteLookAt: [96.75,442.5],
    memberPlans: [
      {delay:4,route:[[92,433.5],[88,435],[84.5,429.5],[88,435],[92,433.5],[94.5,433.5]],waitSeconds:[0,0,0,4,0,0,0]},
      {delay:7,route:[[92,434.1],[89.8,435],[89.8,431],[92,435],[95.5,434.1]],waitSeconds:[0,0,0,5,0,0]}
    ],
    note: "进庙前预置在院墙后，进入庙院搜查、门前停步张望后回院口警戒；不因预演寿命自动死亡"
  }
};

export const FLOW_VILLAGE_CASUALTIES = {
  beat: "08a",
  gunGroup: "VillageGun",
  burstLeadSeconds: 0.65,
  fallSeconds: 0.85,
  members: [
    {id: "villager2", name: "逃出院门的村民", keys: [
      [20,104.8,432.5], [20.7,103.25,432.5], [21.4,101.2,432.5], [26,101.2,419],
    ]},
    {id: "villager3", name: "跟着逃上主街的村民", keys: [
      [21.4,105.2,432.5], [22.2,103.25,432.5], [23.2,99.8,432.5], [28.4,99.8,417.8],
    ]},
  ],
};

// Street defense is deterministic encounter blocking. Reloads, cover changes,
// warning times and stretcher batches are creative staging values.
export const FLOW_STREET_DEFENSE = {
  reloadCycleSeconds: 14, reloadSeconds: 3.5,
  statuses: {moving:"沿掩体转移",reload:"低姿态换弹",east:"封东街，掩护担架过口",north:"守北院门，阻断包抄"},
  sectors: {
    EastStreet:{groups:["EastStreet","TempleGun"],area:{shape:"rect",center:[145,465],size:[69,3]}},
    NorthYard:{groups:["NorthYard"],area:{shape:"rect",center:[106.5,459.5],size:[3,3]}},
  },
  stretcherBatches: [
    {beat:"10b",delay:15,interval:6},
    {beat:"10c",delay:18,interval:6},
    {beat:"10e",delay:3,interval:5},
  ],
  warning: {beat:"10d",delay:0,seconds:12,text:"北院砸门声接近，班长指向左院门"},
  defenders: [
    {id:"luo",sector:"NorthYard",offset:1,keys:[["10a",0,106.5,460.5],["10a",1,105.5,462],["10e",1,105.5,462],["10f",1,108.5,467]]},
    {id:"he",sector:"NorthYard",offset:5,keys:[["10a",0,107.5,461.7],["10a",1,105.5,460.5],["10d",0,105.5,460.5],["10d",0.6,104.5,463.2],["10e",1,104.5,463.2],["10f",1,107.8,467.5]]},
    {id:"liu",sector:"EastStreet",offset:8,keys:[["10a",0,99.3,477],["10a",0.3,101,480.5],["10a",0.5,106.6,483.5],["10a",0.6,109,483.5],["10a",1,109,465.8],["10e",1,109,465.8],["10f",1,109,469]]},
    {id:"yao",sector:"EastStreet",offset:3.5,keys:[["10a",0,100,462],["10a",1,110.8,464.7],["10e",1,110.8,464.7],["10f",1,110.8,467]]},
  ],
  groups: [
    {id:"EastStreet",label:"东街交替推进组",beat:"10b",endBeat:"10e",area:{shape:"rect",center:[193,449],size:[2,2]},
      route:[[193,449],[192.4,449],[192.4,454.8],[194,455],[194,458],[180,458],[180,465],[166,465],[148,465],[130,465]],
      count:8,maxAlive:4,interval:0,lifetime:220,speed:3.2,behavior:"bounds",coverWaitSeconds:4,standoffMetres:12,
      spawnOffsets:[[-0.3,-0.3],[0.3,0.3],[-0.3,0.3],[0.3,-0.3]],
      memberPlans:[
        {delay:0,lifetime:70,route:[[192.2,448.6],[192.2,454.8],[193.8,455],[193.8,457.8],[180,458],[180,464.4],[166,464.4],[148,464.4],[130,464.4]]},
        {delay:0.7,lifetime:120,route:[[192.4,449.2],[192.4,454.2],[194.2,455],[194.2,458.2],[180,458],[180,465.6],[166,465.6],[148,465.6],[130,465.6]]},
        {delay:3,lifetime:155,route:[[191.8,447.8],[192.1,453.3],[193.7,455],[193.6,457.5],[180,458],[180,464.4],[166,464.4],[148,464.4],[132,464.4]]},
        {delay:3.7,lifetime:200,route:[[192.4,447.6],[192.4,452.5],[194.3,455],[194.5,458.5],[180,458],[180,465.6],[166,465.6],[148,465.6],[132,465.6]]},
      ],
      firingArea:{shape:"rect",center:[145,465],size:[69,3]},fireCycle:{seconds:8,active:5,offset:0},withdrawAlongRoute:true,
      note:"两对步兵从折街后的院门接近，绕实墙后交替跃进；占住近处墙角，哨响后撤"},
    {id:"NorthYard",label:"北院包抄组",beat:"10c",endBeat:"10e",area:{shape:"rect",center:[169,448],size:[2,3]},
      route:[[169,448],[167,448],[167,455.5],[151,455.5],[151,450],[149,450],[149,456],[123.5,456],[123.5,455],[118.25,455],[112,455],[106.5,455],[106.5,458.6]],
      count:3,maxAlive:3,interval:0,lifetime:180,speed:2.8,behavior:"flank",deployDelay:57,
      spawnOffsets:[[0,0],[0.6,0],[1.2,0]],
      memberPlans:[
        {delay:0,route:[[167,448],[167,455.5],[151,455.5],[151,450],[149,450],[149,456],[123.5,456],[123.5,455],[118.25,455],[112,455],[106.5,455],[106.5,458.6]]},
        {delay:1.8,route:[[167,448],[167,455.5],[151,455.5],[151,450],[149,450],[149,456],[123.5,456],[123.5,455],[118.25,455],[112,455],[106.5,455],[107.3,457.2]]},
        {delay:3.6,route:[[167,448],[167,455.5],[151,455.5],[151,450],[149,450],[149,456],[123.5,456],[123.5,455],[118.25,455],[112,455],[106.5,455],[105.7,456.5]]},
      ],
      firingArea:{shape:"rect",center:[106.5,459.5],size:[3,3]},fireCycle:{seconds:7,active:3.5,offset:1},withdrawAlongRoute:true,
      note:"场院墙后集结；10D先砸门预警，十二秒后起行，经三处真实门洞绕向石碾西北"},
    {id:"TempleGun",label:"土地庙压制组",beat:"10c",endBeat:"10e",area:{shape:"rect",center:[193,451.4],size:[1.4,1]},
      route:[[193,451.4],[194,455],[194,458],[180,458],[180,465],[172.8,465.3]],spawnOffsets:[[0,0],[0.5,0]],count:2,maxAlive:2,interval:1,lifetime:170,speed:2.6,behavior:"advance",weapon:"machineGun",
      memberPlans:[
        {delay:0,route:[[193.8,455],[193.8,458],[180,458],[180,465],[172.8,465.3]]},
        {delay:0.8,route:[[194.2,455],[194.2,458.3],[180,458.3],[180,465.6],[173.5,465.6]]},
      ],
      firingArea:{shape:"rect",center:[172.8,465.3],size:[2,1.5]},
      fireCycle:{seconds:8,active:4.5,offset:0},withdrawAlongRoute:true,note:"短点射压住石碾，停火和换弹时留下还击窗口"},
    {id:"MortarTeam",label:"麦秸垛后掷弹筒",beat:"10c",endBeat:"10e",area:{shape:"rect",center:[164,449],size:[1.5,1]},
      route:[[164,449]],spawnOffsets:[[-0.4,0],[0.4,0]],count:2,maxAlive:2,interval:0,lifetime:170,speed:2.2,behavior:"guard",target:"none",
      withdrawAlongRoute:true,note:"麦秸垛北侧隐蔽，沿用10C逐发校射"},
  ],
};

export const FLOW_STAGES = [
  { id: "01", title: "防炮洞", status: "定稿", bounds: [0, 90, -15, 100] },
  { id: "02", title: "刺刀", status: "定稿", bounds: [12, 83, 37, 90] },
  { id: "03", title: "拖冬瓜", status: "定稿", bounds: [8, 77, 38, 146] },
  { id: "04", title: "干沟集结处", status: "定稿", bounds: [25, 85, 128, 170] },
  { id: "05", title: "凹路行军", status: "定稿", bounds: [65, 108, 154, 242] },
  { id: "06", title: "坦克车", status: "定稿", bounds: [68, 110, 180, 319] },
  { id: "07", title: "喘口气", status: "定稿", bounds: [75, 238, 288, 390] },
  { id: "08", title: "村口", status: "草稿", bounds: [52, 155, 360, 484] },
  { id: "09", title: "摸进老耿家", status: "草稿", bounds: [60, 130, 395, 496] },
  { id: "10", title: "守路口，撤出庄子", status: "草稿", bounds: [87, 245, 430, 555] },
  ...BEISHAHE_STAGES,
];

// User-directed opening blocking. Counts, speeds and routes are preview values.
export const FLOW_OPENING = {
  retreatCount: 12, retreatSpeed: 2.7, departureInterval: 0.35, retreatSpacing: 2,
  retreatRoute: [[63,64.5],[60,65.6],[46,65.6],[30,66.8],[23.5,67.2],[26,75],[30,86],[32.5,101],[35,114],[35,129]],
  gunSpeed: 3, gunInterval: 0.5,
  gunRoute: [[63,64.5],[60,65.6],[46,65.6],[30,66.8],[23.5,67.2],[22,66],[12,44],[13,21],[0,11],[0,0],[0,-7]],
  enemySpeed: 3,
  enemyEntryBendIndex: 4, enemyInterval: 0.4,
  enemyRoutes: [
    [[74,23],[72,36],[65,49],[59,57]],
    [[92,26],[87,40],[77,50],[62,55.5],[61,60.5],[60,65.6]],
    [[94,41],[86,51],[76,60],[67,65],[60,65.6]],
  ],
  enemyPositions: [[54.5,61.4],[57.5,61.2],[59,65],[59.8,64],[56,65],[53.5,65.2],[34.2,66.4],[31.2,66.7],[28.2,66.5]],
};

// User-drawn rescue approaches, 2026-11-13 / 2026-11-29 concealment & timing revision.
// South lanes creep behind the south earth-spoil ridge; branch lanes stay hidden
// south of the 90° junction bend inside Traffic until the 02f grenades detonate.
export const FLOW_OPENING_RESCUE = {
  gunfire: {beat: "02a", delay: 13},
  friendlyCry: {beat: "02b", delay: 29},
  memberArrivalInterval: 0.75,
  memberResponseInterval: 0.4,
  memberLaneOffsets: [-0.65,0.1,0.75],
  haltSeconds: [0.7, 1.2, 1.7],
  groups: [
    { id: "SouthLead", lane: "south", members: [0,1,2], responseDelay: 0, arrivalOffset: -0.6,
      route: [[30,86],[35,85.2],[42,83.5],[48,79.5],[53.5,75.4]],
      positions: [[57.8,73.2],[55.0,73.8],[52.2,73.3]],
      landings: [[60.0,65.3],[58.8,66.2],[55.8,65.5]] },
    { id: "SouthFollow", lane: "south", members: [3,4,5], responseDelay: 4.5, arrivalOffset: 0.2,
      route: [[30,86],[35,86.2],[41,85.0],[45.5,80.8]],
      positions: [[47.8,73.6],[44.8,74.2],[41.8,73.6]],
      landings: [[52.2,66.2],[49.4,65.6],[46.6,66.3]] },
    { id: "BranchLead", lane: "branch", members: [6,7,8], responseDelay: 2.0, arrivalOffset: -0.4,
      route: [[30,86],[28.0,80.5],[26.4,75.5]],
      stormVia: [[23.5,67.2]],
      positions: [[24.8,70.6],[25.6,72.8],[26.4,75.0]],
      landings: [[37.2,65.9],[35.2,66.6],[33.2,65.9]] },
    { id: "BranchFollow", lane: "branch", members: [9,10,11], responseDelay: 6.5, arrivalOffset: 0.4,
      route: [[30,86],[28.6,82.0]],
      stormVia: [[23.5,67.2]],
      positions: [[27.2,77.2],[28.0,79.4],[28.8,81.6]],
      landings: [[29.0,66.7],[26.8,66.8],[24.6,67.0]] },
  ],
};

// The three surviving opening actors keep their identities across 02 and 03.
// They hold the west trench mouth during 02b–02f, clash with BranchFollow, then
// meet the northeastern relief at point 1 and block point 2 together.
export const FLOW_OPENING_RETREAT = {
  meleeBeat: "02g", contactDelay: 0.8, contactSeconds: 1.3, memberInterval: 0.25,
  approachSeconds: 4, escapeSpeed: 3.6, meleeDistance: 1.2,
  meleeAllies: [9,10,11], meleePositions: [[31.5,66.3],[29.2,66.8],[27.0,66.5]],
  rallyBeat: "02i", blockBeat: "03a", endBeat: "03b",
  rally: [12,44], junction: [21.9,67.1], block: [26,66.8],
  fallFractions: [0.76,0.86,0.96],
};

export const FLOW_OPENING_DEFENSE = {
  delay: 3, memberInterval: 0.25, speed: 2.9,
  positions: [[39,65.6],[41.4,66.6],[43.8,65.6],[37.2,66.6],[35.0,65.6],[32.8,66.7],[30.2,65.7],[27.6,66.5],[25.0,65.8]],
};

// Return from the gun pit is shared by Yaowa and three surviving wounded men.
// Counts, timing and spacing are user-directed creative preview blocking.
export const FLOW_YAOWA_RETURN = {
  startBeat: "03d", joinBeat: "03h", exitBeat: "05b", speed: 1.65, retreatInterval: 1.2,
  route: [[0,-7],[0,11],[13,21],[12,44],[22,66],[24,73]],
  retreatKeys: [["03h",4/44,26,76.6],["03h",9/44,30,86],["03h",17/44,32.5,101],
    ["03h",26/44,35,116],["03h",35/44,35,131]],
  survivors: [
    {id:"openingGun0",name:"传令兵（负伤）",gap:3,offset:0.45,origin:[0.65,-7],
      evacuationKeys:[["04a",1,42,146],["04d",0,42,146],["04d",1,58,157],["05a",0.3,69,159],["05a",0.65,74.5,173],["05a",1,73.2,194]]},
    {id:"openingGun2",name:"机枪副手（负伤）",gap:5.5,offset:-0.45,origin:[1.95,-7],
      evacuationKeys:[["04a",1,44.2,146],["04d",0,44.2,146],["04d",1,59.2,157],["05a",0.3,69.8,159.5],["05a",0.65,74.8,174],["05a",1,74.5,196.5]]},
    {id:"pitRifleman",name:"川军伤兵",gap:8,offset:0.4,origin:[2.8,-8.8],
      evacuationKeys:[["04a",1,46.4,146],["04d",0,46.4,146],["04d",1,60.4,157],["05a",0.3,70.5,160],["05a",0.65,75.0,175.5],["05a",1,75.8,199]]},
  ],
};

export const FLOW_WOUNDED_EVACUATION = {
  startBeat: "03a", exitBeat: "05b", speed: 0.85, departureInterval: 2,
  members: [10,11],
  route: [[30,66.8],[23.5,67.2],[26,76.6],[30,86],[32.5,101],[35,116],[35,131],[35,141.5],[42,146]],
  evacuationKeys: [["04d",0,42,146],["04d",1,58,157],["05a",0.3,69,159],["05a",0.65,74.5,173],["05a",1,73.5,195]],
  leaderKeys: [["03a",1,46,65.6],["03b",0.25,30,66.8],["03b",0.4,23.5,67.2],
    ["03b",0.6,25,74],["03g",0.8,25,74],["03h",0,22,69.5]],
};

// 04B–04D user-directed defense while the camp loads ammunition and casualties.
// Keys use [beat, fraction, x, z]. The last keys rejoin after the 05A rear guard.
export const FLOW_CAMP_DEFENSE = [
  { id: "luo", readyFraction: 0.52, keys: [["04b",0,57,150],["04b",0.14,65,153],["04b",0.32,72,149],["04b",0.43,72,137],["04b",0.52,66,129],["04d",0,66,129],["04d",0.35,72,137],["04d",0.8,65,153],["05a",0.12,69,159],["05a",0.55,69,159],["05a",0.72,74.2,172.5],["05a",0.84,74.2,172.5],["05a",1,71.1,189.5]] },
  { id: "he", readyFraction: 0.7, keys: [["04b",0,49,152],["04b",0.2,48,150],["04b",0.35,42,153],["04b",0.55,45,140],["04b",0.7,57,127],["04d",0,57,127],["04d",0.35,45,140],["04d",0.8,48,150],["05a",0.12,68,158.6],["05a",0.55,68,158.6],["05a",0.72,74.8,173.5],["05a",0.84,74.8,173.5],["05a",1,73.6,192.0]] },
  { id: "liu", readyFraction: 0.52, keys: [["04b",0,52,150],["04b",0.18,65,153],["04b",0.4,72,149],["04b",0.52,84,145],["05a",0.22,84,145],["05a",0.32,72,149],["05a",0.42,65,153],["05a",0.55,69.5,159.2],["05a",0.8,69.5,159.2],["05a",1,71.8,188.0]] },
  { id: "yao", readyFraction: 0.6, keys: [["04b",0,50,149],["04b",0.2,65,153],["04b",0.42,79,147],["04b",0.6,86.4,143.2],["05a",0.22,86.4,143.2],["05a",0.32,79,147],["05a",0.42,65,153],["05a",0.55,68.5,159.5],["05a",0.8,68.5,159.5],["05a",1,70.5,193.0]], heavy: true },
];

export const FLOW_CAMP_LOADING = {
  startBeat: "04b", finishBeat: "04d", cycleSeconds: 32, memberDelaySeconds: 7, finishSeconds: 8,
  members: [
    // 2026-11-30：干沟北岸是陡坎，背弹药上下坡走岸边 (47–49, 140–143) 那道缓坡，不从陡坎上直着爬（Script_TrenchExitTest）
    {id:"geng",name:"老耿",route:[[50,136.8],[47.8,140.8],[47.8,141.3],[48.8,142.8],[47.5,143],[50,149],[54,153.5]],end:[54,154]},
    {id:"ammoCarrier1",name:"运弹药的老乡",route:[[50.8,136.8],[47.7,140.6],[47.8,141.3],[48.8,142.8],[48.1,143],[50.8,149],[54.5,153.5]],end:[54.8,154]},
    {id:"ammoCarrier2",name:"运弹药的老乡",route:[[51.6,136.8],[47.6,140.4],[47.9,141.4],[48.9,142.8],[48.7,143],[51.6,149],[55,153.5]],end:[55.6,154]},
  ],
};

// User-directed rear-guard losses during 03. Ordinary covering soldiers keep
// their positions after falling. Counts and hit times are creative blocking.
export const FLOW_DRAG_REARGUARD = [
  {id:"dragGuard1",name:"殿后川军一",fallBeat:"03c",fallFraction:0.68,
    keys:[["03a",0,57,65.5],["03a",1,49.5,65.7],["03b",1,49.5,65.7],["03c",0.45,42.5,65.7],["03c",1,42.5,65.7]]},
  {id:"dragGuard2",name:"殿后川军二",fallBeat:"03e",fallFraction:0.48,
    keys:[["03a",0,54,65.0],["03a",1,43,65.4],["03c",0,43,65.4],["03c",1,36.5,66.2],["03e",1,36.5,66.2]]},
];

// Authored encounter staging. Heights are relative to the planning trench floor.
// These placements and timings are creative blocking for the design tool.
export const FLOW_GROUND = {
  bounds: [0, 160, 0, 315], height: 2,
  tankMoveS: 6, tankWaitS: 6, coverWaitS: 4,
  sunkenLane: [
    [58.2,156.8],[69.0,159.0],[74.5,173.0],[72.5,192.0],[81.5,208.0],[88.5,220.0],
    [91.0,236.0],[89.5,252.0],[88.5,264.0],[90.8,278.0],[95.5,290.0],[98.5,304.0],
    [96.5,315.0],[94.5,322.0],[96.0,332.0],[98.5,344.0],[101.5,362.0],[100.0,378.0],
  ],
  road: [[175,-40],[142,44],[132,62],[138,84],[113,104],[110,118],[108,154],[112.0,174],[108.5,195],[103.0,208],[99.5,220],[99.5,236],[98.5,252],[98.6,271],[99.0,278]],
  pockets: [
    {name:"凹路北避弹凹口",box:[84.5,91.5,224.0,230.0]},
    {name:"凹路中避弹凹口",box:[86.0,92.5,240.0,246.0]},
    {name:"第一捆凹口",box:[84.5,92.0,254.0,260.0]},
    {name:"担架后送凹口",box:[86.5,93.5,273.0,281.0]},
  ],
  ramps: [
    {id:"DugoutPressureRamp",points:[[60,65.6],[61,60.5],[62,55.5]],width:2.6},
    {id:"NorthPursuitRamp",points:[[12,44],[14.5,40],[17,36]],width:2.6},
    {id:"TrafficFlankRamp",points:[[26,76.6],[20,76.8],[14,77]],width:2.6},
    {id:"DragWestRamp",points:[[30,86],[23,88],[18,90]],width:2.6},
    {id:"CrestEastRamp",points:[[35,117],[42,118],[48,120]],width:3},
    {id:"CampWestRamp",points:[[48,150],[42,153],[36,155]],width:3},
    {id:"CampEastRamp",points:[[65,153],[72,149],[79,147]],width:3},
    {id:"LaneNorthRamp",points:[[83,181],[90,183],[96,185]],width:3},
    {id:"LaneMiddleRamp",points:[[85,222],[92,224],[96,225]],width:3},
    {id:"LitterRamp",points:[[91,243],[94.5,246],[96.2,248]],width:3},
    {id:"TankRearRamp",points:[[90,269],[93.5,269],[96.6,269]],width:3},
    {id:"TankFrontRamp",points:[[94.5,284],[96.5,286],[98.5,287]],width:3},
    {id:"BendGunRamp",points:[[89,276],[85,275],[83,275]],width:2.4},
  ],
  // [id, x, z, width, height, depth, material]
  cover: [
    ["TankApproachScreen",116,78,34,3.4,1.6,"Earth"],
    ["NorthSpawnWall",70.5,40.8,1.2,2.8,13,"Earth"],
    ["EastSpawnWall",72.3,63.8,1.6,2.8,20,"Stone"],
    ["DugoutDoorBags",59,63.45,2.2,0.85,0.55,"Sandbag",3],
    ["DugoutDoorReturn",57.4,67.95,0.65,1.0,2.0,"Stone"],
    ["DugoutInnerCrates",54.0,63.8,2.0,0.9,0.6,"Wood",-4],
    ["DragFirstShield",47.2,63.8,2.4,1.0,0.6,"Sandbag",-4],
    ["DragCornerShield",29.8,64.5,2.2,1.0,0.6,"Sandbag",6],
    ["PursuitRearCrates",64.5,64.4,0.65,1.05,1.2,"Wood"],
    ["PursuitForwardBags",52.6,67.3,0.6,0.95,1.0,"Sandbag",4],
    ["TrafficFlankBags",21.6,79.4,2.2,0.9,0.65,"Sandbag",14],
    ["DragWestBerm",20.6,93.8,4.4,0.95,1.15,"Earth",10],
    ["PitPursuitScreen",-6,-13,12,2.8,1.2,"Earth"],
    ["NorthPursuitSpawnScreen",24,37.5,12,3.2,1.4,"Earth"],
    ["NorthPursuitSpawnReturn",30,31,1.4,3.2,14.4,"Earth"],
    ["WestPursuitScreen",11.5,75.5,1.4,3.2,12,"Earth"],
    ["WestPursuitReturn",3.5,81.5,17,2.6,1.2,"Earth"],
    ["NorthPursuitBags",11.8,52.0,1.9,1.0,0.65,"Sandbag",-22],
    ["NorthPursuitFrontBags",14.0,55.8,3.8,1.05,0.7,"Sandbag",-22],
    ["NorthPursuitSideBags",11.0,53.8,0.6,1.05,3.2,"Sandbag",-22],
    ["BendPursuitFrontBags",22.8,86.4,5.8,0.95,0.65,"Sandbag",-8],
    ["CrestWestSandbags",27.5,126.5,5,1,1,"Sandbag"],
    ["CrestEastSandbags",43,127.5,5,1,1,"Sandbag"],
    ["CampWestGun",41,135.5,5,1.1,1,"Sandbag"],
    ["CampEastGun",74,137,5,1.1,1,"Sandbag"],
    ["PlainB4_Wellhead",101.5,102.5,2.2,1.15,2.0,"Plaster",14],
    ["PlainB4_WellTrough",99.8,103.0,1.3,0.58,0.72,"Plaster",14],
    ["LiGrove_SouthGraveStele",121.6,113.8,0.9,1.35,0.35,"Plaster",-18],
    ["SunkenC1_KilnBody",96.5,196.0,4.4,2.25,3.8,"Plaster",-14],
    ["SunkenC1_WestRuin",86.5,166.5,4.2,1.15,1.35,"Earth",-19],
    ["SunkenC1_EastMound",122.5,170.0,4.8,1.18,1.8,"Earth",22],
    ["SunkenC1_EastBrick",121.5,194.5,4.4,1.22,1.1,"Plaster",-15],
    ["SunkenC2_EastBank1",115.5,222.5,4.6,1.15,1.6,"Earth",17],
    ["SunkenC2_EastBank2",114.8,246.5,4.4,1.12,1.5,"Earth",-21],
    ["SunkenC5_ChokeWest",95.3,274.5,1.9,1.32,6.8,"Earth",-5],
    ["SunkenC5_ChokeEast",102.6,274.2,2.1,1.42,6.4,"Earth",7],
    ["BendWestGun",80,277,5,1,1,"Sandbag"],
    ["BendWestBerm",97,280,4,1.2,8,"Earth"],
    ["BendEastBerm",105,280,4,1.2,8,"Earth"],
    ["AmbushNorthLip",90,262,7,1.05,0.8,"Sandbag"],
    ["AmbushGunLip",81,276.6,5,1,0.8,"Sandbag"],
    ["AmbushRearTraverse",92,285,1,1.2,3,"Earth"],
    ["AmbushFrontShield",97,292,1,1.05,3,"Sandbag"],
    ["EvacuationScreen",100,302,1.6,2.4,9,"Earth"],
  ],
};

// Ground pursuit blocking. Separate lanes and staggered depth are authored
// preview choices. Bounds groups advance in two mutually covering pairs.
export const FLOW_FRIEND_REINFORCEMENTS = [
  {id:"DragGround",center:[48,153],delay:0,
    route:[[48,153],[42,153],[36,155],[24,144],[20,120],[20,96]],
    previous:{beat:"03a",area:{shape:"rect",center:[20,96],size:[3,3]},route:[[20,96]],interval:2,lifetime:800,speed:2.2,behavior:"guard",note:"关卡调度布设"}},
  {id:"CrestWest",center:[51,156],delay:2,
    route:[[51,156],[48,150],[42,153],[36,155],[29,142],[28.5,129]],
    previous:{beat:"03g",area:{shape:"rect",center:[27.5,128],size:[3,3]},route:[[27.5,128],[28.5,129]],interval:2,lifetime:160,speed:2.2,behavior:"guard",note:"关卡调度布设"}},
  {id:"FieldGround",center:[56,154],delay:4,
    route:[[56,154],[65,153],[72,149],[79,147],[64,132],[54,126],[48,122]],
    previous:{beat:"03a",area:{shape:"rect",center:[48,122],size:[3,3]},route:[[48,122]],interval:2,lifetime:800,speed:2.2,behavior:"guard",note:"关卡调度布设"}},
];

export const FLOW_GROUND_FORMATIONS = [
  {id:"GroundWest", previousAreaSize:[3,3], previousCenter:[96,108],
    previousRoute:[[96,108],[95,156],[95,192],[96,218],[95,251]],
    center:[110,70], areaSize:[10,10],
    route:[[110,70],[96,75.5],[95,93],[95,112],[92,135],[91,155],[90,186],[92,216],[94,248]],
    triggerDelay:28, interval:4, speed:3.2, coverWaitSeconds:3.2,
    weapon:"machineGun",
    fireCycle:{seconds:8,active:5,offset:0},
    firingArea:{shape:"rect",center:[96,174],size:[64,184]},
    holdUntil:{beat:"05a",fraction:0.8,waypoint:3},
    offsets:[[-3.2,2.6],[-0.4,2.2],[1.4,-1.6],[-2.2,-1.2]], delays:[0,0.7,0.4,1.1],
    note:"从北侧土垄后沿东北来路隐蔽展开，依托鲁南平原炮弹坑、砖砌水井台与田间排水浅沟建立轻机枪基准火力与翼侧压制，05A 后段先于战车越坡两两交互跃进清扫凹路西沿",
    routes:[
      [[95.6,75.6],[94.0,92.8],[92.8,108.8],[88.5,108.5],[88.5,134.0],[89.5,156.5],[89.5,188.5],[91.8,213.0],[93.8,233.0],[92.3,250.5]],
      [[97.8,76.2],[101.8,92.0],[102.3,100.8],[97.5,99.5],[95.0,134.5],[91.8,155.0],[92.5,188.5],[93.8,215.0],[94.6,236.5],[94.0,249.0]],
      [[95.6,76.0],[104.8,96.4],[104.8,113.8],[102.0,118.5],[99.5,136.5],[91.6,151.0],[92.2,178.0],[93.2,209.0],[94.4,228.0],[94.8,238.0]],
      [[92.0,75.2],[85.2,95.6],[80.2,112.8],[76.8,113.5],[79.8,136.5],[89.6,147.0],[89.6,178.0],[90.2,205.5],[91.8,228.0],[92.0,233.0]],
    ]},
  {id:"GroundEast", previousAreaSize:[3,3], previousCenter:[125,109],
    previousRoute:[[125,109],[123,160],[118,189],[118,222],[118,253]],
    center:[131,68], areaSize:[10,10],
    route:[[131,68],[136,75.5],[134,94],[128,113],[127,136],[123,158],[118,188],[118,220],[118,251]],
    triggerDelay:28, interval:4.2, speed:3.1, coverWaitSeconds:3.2,
    weapon:"machineGun",
    fireCycle:{seconds:8,active:5,offset:1.5},
    firingArea:{shape:"rect",center:[128,174],size:[56,184]},
    holdUntil:{beat:"05a",fraction:0.8,waypoint:3},
    offsets:[[-1,3],[2.2,2.4],[-1.8,-1.2],[1.8,-2]], delays:[0.3,1,0.6,1.3],
    note:"沿东北驿道自北侧土垄后隐蔽接敌，绕垄东端穿李家林展开：十一年式轻机枪组占住林南天然坟包高地压制，翼侧包抄对依托东南弹坑带试探东壕，05A 后段先于战车沿东侧高地交互跃进",
    routes:[
      [[134.4,76.2],[131.0,92.5],[121.8,109.5],[118.2,107.2],[117.5,135.0],[119.6,158.0],[119.2,174.0],[116.5,187.0],[119.0,217.0],[118.5,248.0]],
      [[137.0,76.4],[133.2,91.2],[124.8,111.2],[126.8,114.5],[125.2,136.0],[126.4,158.0],[126.2,175.0],[126.2,189.0],[124.5,218.5],[121.5,249.5]],
      [[135.6,73.6],[134.6,97.4],[132.4,116.2],[129.0,117.5],[129.0,138.0],[119.5,153.5],[119.0,165.0],[118.2,182.5],[118.2,213.0],[118.0,242.5]],
      [[138.8,74.0],[140.5,96.2],[136.8,117.8],[139.0,120.5],[134.6,138.5],[126.4,153.5],[126.2,165.0],[125.8,184.5],[125.8,214.0],[121.2,243.5]],
    ]},
  {id:"TankEscort", previousAreaSize:[2.4,3], areaSize:[10,22],
    engageOn:"06a",
    fireCycle:{seconds:7.5,active:4.5,offset:0.5},
    offsets:[[-2.6,-2.5],[2.1,-4.5],[-2.1,-8.0],[3.5,-9.5],[-0.8,-13.5]], delays:[0,0.5,1.0,1.5,2.0]},
  {id:"TankRearScreen", previousAreaSize:[3,3], areaSize:[10,18],
    weapon:"machineGun",
    engageOn:"06a",
    fireCycle:{seconds:8.5,active:5.0,offset:1.5},
    offsets:[[2.2,-3.5],[4.0,-6.5],[-1.7,-5.5],[0.8,-11.0]], delays:[0.4,1,1.6,2.2]},
  {id:"TankReinforce", previousAreaSize:[2.4,3], areaSize:[18,12],
    areaCenter:[112,214],
    behavior:"bounds",
    weapon:"machineGun",
    interval:0,
    coverWaitSeconds:2.5,
    fireCycle:{seconds:7.5,active:4.5,offset:0.5},
    offsets:[[1.0,1.5],[9.5,1.0],[-5.0,-1.0],[-1.0,0.5],[-7.0,-4.5]], delays:[0,0.6,1.2,1.8,2.4],
    routes:[
      [[111.0,234.0],[111.0,251.5]],
      [[123.5,235.0],[124.2,252.5]],
      [[105.0,235.0],[104.2,252.0],[103.8,263.5]],
      [[107.8,234.0],[106.5,250.0],[105.5,259.5]],
      [[102.5,230.0],[99.2,247.0],[97.2,262.0]],
    ]},
];

export const FLOW_TANK_TRACKS = {
  tank1: [
    ["05a",0,132,62],["05a",1,110.0,120],["05b",1,108.5,144],["05c",1,112.0,174],
    ["06a",0,112.0,174],["06a",1,99.0,244],["06b",1,98.6,260],
    ["06c",1,98.6,271],["06d",1,98.8,275.5],["06e",1,98.8,275.5],["06f",0.7,98.8,275.5],["06i",1,98.8,275.5],
  ],
  tank2: [
    ["05a",0,147,35],["05a",1,123,96],["05b",1,110.0,120],["05c",1,108.5,144],
    ["06a",0,108.5,144],["06a",1,99.5,224],["06b",1,99.2,240],["06c",1,98.5,250],
    ["06d",1,98.5,254],["06e",1,98.5,256],["06f",1,98.5,258.5],
    ["06g",1,98.5,258.5],["06h",1,98.5,258.5],["06i",1,98.5,258.5],
  ],
};

export const FLOW_AMBUSH_DEFENSE = [
  {id:"luo", keys:[["06a",0,87.1,217.5],["06a",1,88,262.8],["06h",1,88,262.8],["06i",1,95.1,312.5]]},
  {id:"he", keys:[["06a",0,89.6,220.0],["06a",1,92,264],["06h",1,92,264],["06i",1,97.6,315.0]]},
  {id:"liu", keys:[["06a",0,87.8,216.0],["06a",1,89,277],["06h",1,89,277],["06i",1,95.8,311.0]]},
  {id:"yao", heavy:true, keys:[["06a",0,86.5,221.0],["06a",1,89,276],["06b",1,81,275],["06h",1,81,275],["06i",1,94.5,316.0]]},
];

// p = player route. Optional pace keys mark pauses during combat withdrawal.
// Encounter regions are compiled from this route and edited in the workbench.
export const FLOW_BEATS = [
  { id: "01a", stage: "01", duration: 25, title: "黑屏制作字幕与炮响惊醒，冬瓜递眼色藏短褂", p: [[66.5,64.5]], pose: "look",
    passage: "黑屏滚动片头制作字幕期间炮声渐近，幺娃在暗场里紧张数炮：「……七哈、八哈……九哈。比刚才慢了。」何有田扣帽嫌吵：「数个锤子哦幺娃！鬼子炮又不是数完就不落了，缩好莫吵老子打瞌睡——」近炮震醒渐显睁眼，顺子呸土：「呸——妈卖批，老子还没埋，坟头土先盖起了！」冬瓜推肩偷瞥洞口班长、朝背包努嘴：「龟儿子，日你妈，遭震傻了嗦？把你包口那截破褂子摁进去，亮起给班长看嗦！」说完后亮出 [F] 塞好短褂；刘文财甩来三夹子弹：「顺儿、冬瓜，一人三夹，多的没得！」顺子：「三夹？妈卖批，打麻雀都不够塞牙缝的。」刘文财冷怼：「嫌少？你龟儿爬出去找鬼子领嘛！」", task: "黑屏片头字幕入场，自由环顾并按 [F] 塞好短褂", threat: "洞外炮击", gate: "冬瓜提醒后弹出 F 塞短褂", exit: "短褂藏妥、子弹到手", fx: "collapse" },
  { id: "01b", stage: "01", duration: 13, title: "东头破防，班长令全班先撤", p: [[66.5,64.5]], pose: "look",
    passage: "传令兵撞进洞口破音嘶喊：「罗班长——！！东头破了！狗日的贴到炮摸进沟了！连长喊往后沟撤！」罗班长：「日他妈，守不到了！全给老子往后沟撤！顺儿，去西边坑喊机枪组——」幺娃抢先蹿到洞口：「班长我去！我腿杆快！」罗班长推幺娃出洞并回头吼：「滚快点龟儿子！顺儿、冬瓜，磨你妈啥子，把包背起跟斗走！」", task: "听撤退命令", threat: "东边缺口 → 支沟", gate: "传令兵撞口报信", exit: "大部队开始出洞" },
  { id: "01c", stage: "01", duration: 6, title: "幺娃去机枪坑，全班先撤出洞", p: [[66.5,64.5]], pose: "look",
    passage: "幺娃跟传令兵、机枪手和副手一起去机枪坑。罗班长带刘文财、何有田和其他士兵先行钻出洞口沿撤退路线往后沟撤离，洞里彻底只剩顺子和冬瓜两个人。", task: "待全班撤出洞口", threat: "东面清沟", gate: "收到命令", exit: "洞里只剩顺子和冬瓜", planning: "幺娃随传令兵、机枪手和副手成队去西边机枪坑。班长一队共十二人沿支沟向西，经支沟口转向南面的后沟，继续沿后续拖冬瓜的撤退路线离开。全班在场时绝口不提跑路。" },
  { id: "01d", stage: "01", duration: 20, title: "最后两人贴耳密谋：不当汉奸", p: [[66.5,64.5]], pose: "pack",
    passage: "洞内只剩最后两个人，借洞外炮火掩护压成极低声贴耳交底。冬瓜按住顺子胳膊：「顺儿——今天就跑。等哈撤的时候乱，我嗯两个跟斗伤兵溜。」顺子瞥一眼空洞口压声问：「……今天？路上遭逮到咋整？」冬瓜咬牙亮出骨气底线：「日他先人板板，咱又不投鬼子、不当二鬼子！保长拿麻绳捆老子来填炮眼，老子又没欠他狗日的命——逃回四川种地活命咋了？到了汉口，坐老子舅那条船！」顺子甩包上肩拍板：「……妈卖批，走！屋头幺妹还等起交租，老子才不替保长东家埋在这儿。」", task: "贴耳听密谋并准备冲出洞口", threat: "炮声逼近", gate: "两人定下趁乱回川活命", exit: "准备冲出防炮洞" },
  { id: "01e", stage: "01", duration: 5, title: "冲出洞口遇近炮塌方", p: [[66.5,64.5],[63,64.5]], pose: "down",
    passage: "冬瓜跨到洞口赖皮催促：「那路上饭钱你龟儿先垫斗——快走！妈卖批炮追上来了！」顺子跟跑回怼：「垫你个锤子——」头顶炮弹尖啸骤裂，冬瓜猛回头扑向沟壁嘶吼：「炮——！趴倒！！」近爆白闪，洞口塌木横压腰胯，黑场耳鸣。", task: "冲出洞口", threat: "近爆塌洞冲击", gate: "跨出洞口门框", exit: "黑场耳鸣接塌木苏醒", fx: "collapse" },
  { id: "02a", stage: "02", duration: 19, title: "塌木苏醒：冷血补刀、占沟口与尸背架机枪", p: [[63,64.5],[61.8,65.6]], pose: "kneel",
    passage: "顺子腰腿被塌木压死、自由转头 ±80°。日军先头分队跳沟清扫：三名步兵直插西侧支沟口布防警戒，日兵丙甩九一式手榴弹冷报：「角、片付いた！（折角，清了！）」机枪组把两具川军尸体搭上北沿架起歪把子朝后沟开火；老兵乙冷血一脚踩住泥里挣扎的无名重伤川军脊背、一刀捅死甩血冷啐：「支那の豚め。（支那猪。）」日军少尉军官与汉奸翻译随抵塌土边。", task: "自由转头，目睹清沟杀俘", threat: "老兵乙补刀杀俘；西沟口三名日军布防警戒；北沿尸背架机枪扫射后沟", gate: "塌木下苏醒", exit: "冬瓜被拽出按跪、军官命翻译审问", fire: "crossfire", planning: "九个日军分三路从北面、东北面与东面绕到后方：机枪组登上北沿尸背架枪，三人抢占支沟西口（X28–34）朝西戒备防来敌，02A 第13秒北沿机枪开火引来已撤出的班长一队分路折返。老兵乙补刀杀俘，日军少尉军官与翻译抵场。" },
  { id: "02b", stage: "02", duration: 38, title: "审问冬瓜、狂抽新兵骂支那猪", p: [[61.8,65.6]], pose: "kneel",
    passage: "日军少尉军官冷平吩咐：「通訳、聞け。機関銃はどこだ。（翻译，问他。机枪在哪儿。）」翻译秒变恶犬揪领逼问：「说！后沟还剩多少人？机枪架哪儿了？痛快招了，太君赏恁条狗命、有饭吃！」冬瓜满嘴血沫狠啐翻译一脸：「呸！狗汉奸！给东洋人舔沟子的畜生，你也配跟老子讲人话？！」翻译反手抽耳光急报：「太君！这支那兵光骂人，一个字不说！」军官打断命新兵丁刺杀：「時間がない。初年兵！こいつを刺せ！（没时间了。新兵！捅了它！）」老兵乙嗤笑起哄：「おい、また震えてるぞ！豚一匹も殺せないのか！（哟，又抖上了！连头猪都不敢宰吗！）」军官反手爆抽新兵钢盔揪领贴脸爆喝：「貴様、よく見ろ！支那人だ、人間じゃない、豚だ！帝国軍人の面汚しめ——刺せ！！（混账，睁眼看清楚！是支那人，不是人，是猪！丢帝国军人的脸——捅！！）」新兵丁嘶吼「はいっ！！やああっ！！（是！！）」第一刀扎偏左肩，冬瓜死骂「来噻！日你先人——啊——！！」，军官冷斥「下手くそ！腹だ！（蠢货！扎肚子！）」新兵补进第二刀入腹，冬瓜惨嚎栽倒泥水里。", task: "看冬瓜与南沿援军动静", threat: "《南京照相馆》式冷血军官逼杀新兵见血", gate: "审问持续，冬瓜连挨两刀惨叫", exit: "援兵确认沟里有自己人，老兵乙走向顺子", fire: "crossfire", planning: "班长、何有田、刘文财与南路队员借南沿土垄掩蔽匍匐接近；西路六名川军严格隐蔽在交通沟支沟口南拐角后（Z>=70.6），绝不提前露头。02B 第29秒冬瓜受刺惨叫，援兵确认沟里有自己人，暂缓盲目向沟内投弹。" },
  { id: "02c", stage: "02", duration: 11, title: "西边枪停，顺子暴露遭抽脸", p: [[61.8,65.6]], pose: "kneel",
    passage: "西边的捷克式打着打着停了。老兵乙踩泥踩上顺子手背，揪领把顺子扯出反手一耳光：「おっ、ここにもう一匹生きてるぞ！（哟，这儿还有一头活的！）」翻译刚想表功「太君，问问这——」，军官不耐烦挥手打断、掏白手帕慢擦手指冷指顺子：「構わん。次はお前一人でやれ——一突きだ。（别废话了。下一头你自己来——一刀毙命。）」", task: "辨认西面枪停与自身暴露", threat: "老兵乙抽脸，军官直接下令一刀毙命", gate: "冬瓜倒下、顺子暴露", exit: "新兵丁端滴血刺刀逼近", fire: "north" },
  { id: "02d", stage: "02", duration: 8, title: "滴血刀尖抵眉心", p: [[61.8,65.6]], pose: "kneel",
    passage: "新兵丁满眼血丝，端起还在滴着冬瓜鲜血的刺刀直往顺子眉心压下来；北沿歪把子机枪仍在哒哒扫射，毫不停歇。", task: "直面血刀，余光见南沿寒光", threat: "新兵丁刺刀距眉心一拳", gate: "丁拔刀逼近玩家", exit: "零预警突袭瞬间引爆", fire: "north" },
  { id: "02e", stage: "02", duration: 3, title: "机枪未停、零预警突袭前瞬", p: [[61.8,65.6]], pose: "kneel",
    passage: "删去旧版“停火”预告：北沿歪把子仍在持续扫射，血刀悬在顺子眼前最高压一刻，南沿罗班长与西拐角潜伏组全员就位，两颗木柄手榴弹脱手翻越头顶。", task: "零预告高压临战", threat: "机枪声未停、手榴弹飞越头顶", gate: "南沿与西拐角双路全员就位", exit: "零预警两雷直炸北沿机枪", fire: "north" },
  { id: "02f", stage: "02", duration: 7, title: "南沿零预警甩雷跳沟，西拐角同步反冲", p: [[61.8,65.6]], pose: "down",
    passage: "罗班长破音怒吼：「甩——！！」两颗手榴弹从南垄后直炸北沿机枪组；南沿一排齐射瞬间撂倒压向顺子的新兵丁，西侧潜伏在支沟口南拐角后的六名川军闻爆冲拐杀向沟口三名日军警戒兵！翻译惊叫「敵だ！後ろだ！（有敌袭！后面！）」逃窜遭追砍。罗班长率众吼着「砍狗日的——！！日你先人，杀——！！」越过南垄跳沟一刀劈翻老兵乙；何有田紧随跃入顺子身侧双手掀飞塌木、把宽刃川军大刀甩插在泥里吼道：「顺儿！抄家伙！爬起来！！」", task: "起身抄起手边川军大刀", threat: "南垄越墙投弹突击＋西拐角突袭日军沟口哨兵", gate: "何有田掀飞塌木甩出大刀", exit: "实机还权进入 02g 大刀反杀", fx: "rescue" },
  { id: "02g", stage: "02", duration: 15, title: "实机大刀反杀军官，接汉阳造打丙", p: [[61.8,65.6]], pose: "shoot",
    passage: "实机全面还权！正前方烟尘里，左臂中弹的日军军官嚎叫「支那の豚め！！（支那猪！！）」踉跄举刀猛扑顺子！玩家单击 [F] 抄起川军大刀，在军官临身瞬间触发 0.8s 肾上腺素微滞缓（0.45x），亲手按左键 / V 一刀劈死军官并暴骂：「狗日的小日本！老子砍死你妈卖批——！！」随即罗班长踢来汉阳造吼道：「枪拿起！岔口那几个龟儿跑去喊人了，先压住——何有田，拿被子兜冬瓜！」玩家单击 [F] 接汉阳造撂倒岔口日兵丙。", task: "抄大刀亲手劈死扑来的日军军官，再接汉阳造打掉丙", threat: "负伤日军军官近身扑杀 → 岔口日兵丙冷枪", gate: "实机还权，大刀在手边", exit: "军官与丙倒下，无缝进 02h", fire: "player", planning: "去 COD 锁镜头大圆环 QTE：02g 实机直接还权抄起川军大刀，仅在军官临身 1.8m 处通过 Script_GameClock 触发极克制 0.45x 滞缓（最多 0.8s，出刀即弹回 1.0x）。西侧三名日军与后排三名川军短促近战后沿支沟西撤北退到标记 1。" },
  { id: "02h", stage: "02", duration: 15, title: "三个日军退向岔口", p: [[61.8,65.6]], pose: "look",
    passage: "鬼子九个倒下六个，三个从岔口退走；泥里躺着七个川军，两个挂彩。刘文财：「跑了三个！往岔口去了！」", task: "找冬瓜", threat: "三个逃兵 → 北沟 → 会合绕后日军", gate: "近战结束", exit: "班长找到冬瓜", planning: "三个逃兵已在上一拍近战后脱离，继续沿支沟向西、再向北退到标记 1。东北绕来的两名日军经北侧坡道下沟，双方在北沟会合。" },
  { id: "02i", stage: "02", duration: 15, title: "勒住伤口，找被子", p: [[61.8,65.6],[61,64.6]], pose: "kneel",
    passage: "班长：「莫追！那三个要喊人回来的。何有田，被子！」", task: "准备拖冬瓜", threat: "逃兵会合绕后日军 → 南压路口", gate: "冬瓜止血", exit: "单被兜住冬瓜", planning: "标记 1 会合的三名逃兵与两名绕后日军沿交通沟南下，在标记 2 路口转向东侧支沟，阻击准备拖冬瓜撤退的顺子一行。" },
  { id: "03a", stage: "03", duration: 18, title: "顺子和何有田揪被角", p: [[61,64.6],[46,65.6]], pose: "drag",
    passage: "顺子和何有田揪被角拖冬瓜，班长在前带路，刘文财殿后看岔口。按住键拖，松开键举枪。", task: "把冬瓜拖到坡顶", threat: "会合后的日军从西侧路口阻击", gate: "按住拖拽", exit: "单被进入箱垛后", zone: [46,65.6,3], winter: "drag", planning: "五名日军已由北沟抵达路口，朝东侧支沟阻击。班长与刘文财交替压住路口，掩护顺子和何有田拖冬瓜。" },
  { id: "03b", stage: "03", duration: 55, title: "第一回，箱垛后松手射击", p: [[46,65.6]], pose: "shoot",
    passage: "第一拨日军从北侧地面压到防炮洞门口，朝沟内射击。玩家把被子拽到箱垛后头，利用门口沙包与折墙逐段退开，松手回身打。", task: "借箱垛压住北侧门口来的五个", threat: "① 北侧地面 → 防炮洞门外 → 沟内", gate: "冬瓜进箱垛后", exit: "五个追兵解除，接着拖", zone: [46,65.6,3], wave: "Fork", winter: "ground", fire: "player", cover: true, planning: "① 北侧五人在叉位整批生成，集结后两人分别到沙包与箱垛后掩护，三人错峰从坡道下沟前压；东侧六人在断墙后集结，再分组绕北端下沟。门外沙包、折墙和箱垛继续掩护玩家。" },
  { id: "03c", stage: "03", duration: 22, title: "再拖，接近支沟拐角", p: [[46,65.6],[30,66.8]], pose: "drag",
    passage: "第一拨被压住后，东侧来敌绕到门外坡道，下沟沿支沟追赶。玩家把冬瓜拖到下一处拐角掩体。", task: "拖到拐角掩体", threat: "② 东侧地面 → 门外坡道 → 支沟追击", planning: "② 六名追兵分组交替掩护下沟，后组守箱垛、前组守沙包，与撤退队保持距离。两名普通川军交替殿后，其中一人在箱垛向拐角转移后中弹牺牲。", gate: "第一拨解除", exit: "手榴弹滚到单被旁", winter: "drag", zone: [30,66.8,3] },
  { id: "03d", stage: "03", duration: 12, title: "捡起脚边手榴弹，甩回去", p: [[30,66.8]], pose: "throw",
    passage: "何有田：「手榴弹！」玩家捡起甩回去。", task: "捡雷，甩回拐角", threat: "冬瓜脚边近爆", gate: "手榴弹到冬瓜脚边", exit: "甩回并爆炸", winter: "ground", fx: "returnGrenade", grenadeFrom: [48,65.6], planning: "坡道下沟的追兵向拐角投弹，捡起甩回后马上处理烟里的近敌。" },
  { id: "03e", stage: "03", duration: 25, title: "烟里两个敌人冲出来", p: [[30,66.8]], pose: "shoot",
    passage: "沿坡道下沟的两个鬼子从东侧烟里追近，玩家借拐角沙包回身打。", task: "借拐角掩体打追近的敌人", threat: "② 坡道下沟追兵 → 东侧支沟 → 玩家", gate: "手榴弹爆炸", exit: "近敌两人解除", winter: "ground", wave: "Corner", fire: "player", cover: true, planning: "② 六名追兵停在箱垛和沙包后射击，前组两人探头、后组继续掩护。另一名殿后川军在拐角掩护时中弹牺牲。压住这拨追兵后再拖向支沟口。" },
  { id: "03f", stage: "03", duration: 24, title: "到支沟口，幺娃扛枪赶来", p: [[30,66.8],[23.5,67.2]], pose: "drag",
    passage: "幺娃从交通沟北头连滚带爬下来，扛着捷克式：「班长！机枪手死在坑头了，后头跟起来了！」", task: "拖到支沟口，准备南拐", threat: "交通沟北头追兵", gate: "单被进入支沟口", exit: "班长接过捷克式", winter: "drag", zone: [23.5,67.2,3], planning: "幺娃带传令兵、机枪副手和一名川军伤兵从机枪坑沿北沟撤回；三人均负伤存活，错开距离跟随。追兵已在后方沿同一来路推进，在北沟沙包后停步射击，保持交战距离。" },
  { id: "03g", stage: "03", duration: 40, title: "班长压北面，玩家打北沿", p: [[23.5,67.2],[25,71]], pose: "shoot",
    passage: "班长把机枪架在拐角朝北压。追兵从北侧坡道分两波下沟，沿交通沟追到岔口，玩家与班长交替掩护，把冬瓜向南拖。", task: "挡住北坡下沟的第一波，准备南撤", threat: "③ 北侧坡道 → 北沟 → 岔口", gate: "单被准备往南拐", exit: "北坡第一波解除，第二波接上，班长继续压北", planning: "③ 从标记 1 的北侧坡道先来两波，每波三人。第二波在第一波之后接入，迫使玩家从岔口向南撤。后方集结处的八名援兵听到枪声后分三路赶来：三人沿西侧外沿去拖行段，两人去坡顶西侧，三人经东侧坡道去东侧地面；途中不开火，到位后阻击。", winter: "ground", wave: "Rim", fire: "north" },
  { id: "03h", stage: "03", duration: 44, title: "边打边撤，拖过坡顶", p: [[25,71],[26,76.6],[30,86],[30,86],[32.5,101],[32.5,101],[35,116],[35,131],[35,141.5]], pace: [0,0.1,0.22,0.32,0.5,0.6,0.68,0.86,1], pose: "drag",
    passage: "班长边打边退：「拖！往坡上拖！」翻过坡顶，别的班在沟沿上接应：「这边！快过来！」", task: "翻坡顶，进干沟", threat: "北侧追兵与两翼步兵追击，坡顶机枪接应", gate: "北沟两波追兵接上", exit: "单被过坡顶，前沿三回结束", planning: "玩家到达标记 2 的拐弯处 X30、Z86 后，西侧追兵从土墙后绕行下沟。北侧第二波与西坡追兵分守弯口沙包北侧，向我军阻击阵地还击；阻击步兵或集结处西侧机枪仍在有效射击时不再向南硬冲。玩家借接应火力拖冬瓜过坡顶；未安排接应机枪手牺牲。", winter: "drag", zone: [35,131,4] },
  { id: "04a", stage: "04", duration: 20, title: "下干沟，把冬瓜送到驴车边", p: [[35,141.5],[46,149]], pose: "drag", winter: "drag", zone: [48,150,4],
    passage: "满地伤号，老乡两人抬一副担架往南送。老耿的驴车停在树下，妮儿站在车边。顺子把冬瓜拖到驴车边放下，交给老乡等担架。", task: "把冬瓜拖下干沟，送到驴车边交给老乡", threat: "前沿在坡顶另一边", gate: "单被送到驴车边", exit: "老乡接手冬瓜，勤务兵叫住顺子搬皮箱" },
  { id: "04b", stage: "04", duration: 35, title: "先抬营长的皮箱", p: [[46,149],[52,151],[55,154]], pose: "carry", winter: "ground",
    passage: "任务字：把箱子抬上车。玩家自己去抬。何有田小声：「日你妈，人还不如箱子。」", task: "把箱子抬上车", threat: "班长带队前出阻击，冬瓜仍在地上等", gate: "拾起皮箱", exit: "箱子在车上", prop: "case", planning: "班长带何有田、刘文财和幺娃分路进入北侧两处射击壕与东侧折线阻击壕。老耿与两名老乡在后方弹药堆和驴车之间搬运弹药。" },
  { id: "04c", stage: "04", duration: 20, title: "老乡抬担架，顺子前出阻击", p: [[55,154],[65,153],[72,149],[72,137],[68.6,128.6],[68.6,128.6]], pace: [0,0.1,0.2,0.32,0.4,1], pose: "shoot",
    passage: "两个老乡把冬瓜抬上担架，顺子交接后跑到班长身边参加阻击。", task: "前出射击壕，掩护伤员与弹药装运", threat: "北、东两面仍在交火，顺子与班长并肩阻击", gate: "担架到达，伤员交给老乡", exit: "冬瓜上担架，顺子在前沿阻击", planning: "顺子沿东侧通路跑入班长身旁的北侧射击壕，停稳后射击，不留在车后等候。罗班长、何有田守北侧两处射击壕；刘文财、幺娃守东侧折线壕。老耿等人继续搬弹药，另两名老乡抬冬瓜；此时尚无战车。" },
  { id: "04d", stage: "04", duration: 15, title: "三班跟车殿后", p: [[68.6,128.6],[72,137],[72,149],[65,153],[58.2,156.8]], pose: "walk",
    passage: "班长：「听到没得？跟到车屁股，压住后头！」任务字：跟着后送队，压住后头。", task: "跟着后送队，压住后头", threat: "前出小队交替撤回，北面与东侧攻势仍在", gate: "后送命令", exit: "队伍拐进凹路", planning: "车和担架先起行，北侧两人先撤、东侧两人多压一阵，再沿各自来路收回车后，接入凹路殿后队形。" },
  { id: "05a", stage: "05", duration: 36, title: "担架、驴车、小队依次转入 S 弯凹路", p: [[58.2,156.8],[69.0,159.0],[74.5,173.0],[72.5,192.0]], pose: "walk",
    passage: "担架在前，老耿的车居中，殿后的班跟在车屁股后头沿 S 弯凹路南撤；中间 1.45 m 麦田土埂与残窑暂时隔断东侧官道视线。", task: "跟着冬瓜的担架", threat: "班长小队交替阻击，两翼先导步兵越坡跟进", gate: "进入凹路", exit: "远处飞机出现", planning: "Act 1 盲区压迫（压缩为 36s 紧凑行军）：老耿和搬运老乡立即随车南撤，两翼先导步兵自鲁南平原炮弹坑与坟包高地交互跃进，两辆九四式隐蔽沿东侧老官道跟进，被中间盲区土埂与残窑完全遮挡。" },
  { id: "05b", stage: "05", duration: 14, title: "三架飞机高高向南飞过", p: [[72.5,192.0],[81.5,208.0]], pose: "look",
    passage: "幺娃：「飞机！」三架日机高高往南飞过。班长：「莫抬头，它不下来。」", task: "继续跟队", threat: "高空北 → 南，无俯冲；砖窑东侧传出低沉引擎震动", gate: "飞机进入视野", exit: "飞机远去，拐过残窑", fx: "planes" },
  { id: "05c", stage: "05", duration: 14, title: "绕过残窑，九四式拐角显形", p: [[81.5,208.0],[88.5,220.0]], pose: "look",
    passage: "何有田：「……后头啥子声音？」班长：「车。坦克车。」话音未落，头辆九四式撞破东侧残窑烟尘，在 35 米外猛然显形！", task: "回头辨认北面的坦克车，贴壁进入挤压廊", threat: "两辆九四式绕过残窑显形，两翼轻机枪步兵同步跃进", gate: "绕出残窑盲区", exit: "两辆九四式与护卫压入狭窄挤压廊", planning: "COD Turn-the-Corner Reveal：05a–05b 盲区压缩至 38s 后，05c 绕过 Z196 残窑瞬间在约 25–35 m 距离正面揭露九四式头车与护卫，06A 立即进入狭窄挤压廊激战。" },
  { id: "06a", stage: "06", duration: 45, title: "挤压廊贴壁逐口后撤", p: [[88.5,220.0],[91.0,236.0],[89.5,252.0],[88.5,264.0],[90.8,274.0]], pose: "retreat",
    passage: "凹路与老官道骤然收窄至 5–8 m 挤压廊，九四式贴着头顶倒木隆隆碾过，每辆车后跟四五个护卫步兵！班长喝令一个木护壁凹口一个凹口往后退，边退边打跟车步兵。", task: "打跟车步兵，借避弹凹口退进伏击弯", threat: "两翼轻机枪跃进＋双车交错短停俯压＋双翼近距护卫与投弹", gate: "挤压廊逐口后撤", exit: "班长小队退入弯北伏击壕，老乡与妮儿继续南撤", wave: "TankEscort", fire: "tank", zone: [90.8,274.0,3], planning: "Act 2 挤压廊高张力后撤：沿 224/240/254 三处木护壁避弹凹口钻过 2.2 m 倒木退至弯口。运弹药老乡带妮儿南撤至后方沟弯隐蔽；老耿折回照看陷车；罗班长与何有田守弯北射击壕，刘文财守后轮侧袭口，幺娃上西坎浅壕。" },
  { id: "06b", stage: "06", duration: 30, title: "老乡倒下，拖担架进凹口", p: [[90.8,274.0],[90.8,278.0],[90.5,276.0]], pose: "drag",
    passage: "抬冬瓜的两个老乡被打倒。玩家顶着机枪把担架拖进木护壁避弹凹口。", task: "把冬瓜拖进凹口", threat: "坦克机枪压住担架落地点", gate: "担架落地", exit: "担架进凹口", winter: "dragStretcher", fire: "tank", zone: [90.5,276.0,3] },
  { id: "06c", stage: "06", duration: 20, title: "老兵扑车倒下，第一捆滚进凹口", p: [[90.5,276.0]], pose: "shoot",
    passage: "老兵抱着一捆手榴弹经西坡道扑向咽喉口头车，被跟车步兵打倒。未拉火的第一捆滚回西坡道旁凹口。", task: "记住第一捆的位置", threat: "头车抵近 4.5 m 咽喉口，护卫封住西坡道", gate: "老兵倒在西坡道口", exit: "未拉火的第一捆落回凹口", fire: "tank", prop: "bundle" },
  { id: "06d", stage: "06", duration: 16, title: "抢占弯北壕，压制头车观察缝", p: [[90.5,276.0],[90.0,267.0]], pose: "shoot",
    passage: "不打断战斗节奏！头车被 4.5 m 咽喉工事卡死前进通道，班长挥手命顺子立刻抢占弯北射击壕，配合全班点射头车观察缝与护卫，撕开西坡道反攻窗口！", task: "进入弯北射击壕，配合全班压制头车", threat: "头车卡在 4.5 m 咽喉口扫射弯北壕，护卫散开掩护", gate: "进入弯北射击位", exit: "展开反攻清护卫", fire: "tank", zone: [90.0,267.0,3], planning: "COD Act 3 零断档反攻：取消旧版在激战中退回垫皮箱的节奏断点，06d 紧接老兵倒下立刻压入弯北壕反击头车，驴车陷泥与皮箱垫轮顺延至炸毁头车后的黑烟间隙（06g）一并爆发。" },
  { id: "06e", stage: "06", duration: 45, title: "清掉头车后面的护卫步兵", p: [[90.0,267.0],[89.6,269.0]], pose: "shoot",
    passage: "班长：「跟车的不打掉，挨不到它！」没清完之前，靠近西坡道无法塞炸药。", task: "清光头车护卫", threat: "机枪塔＋头车后五名护卫", gate: "头车护卫清零才开放西坡道突袭", exit: "头车后五名护卫解除", fire: "tank" },
  { id: "06f", stage: "06", duration: 45, title: "西坡道突袭，第一捆堵死咽喉", p: [[89.6,269.0],[93.2,269.0],[96.6,269.0],[98.4,273.5],[96.6,269.0],[93.2,269.0],[89.6,269.0],[90.8,276.0]], pose: "plant", planning: "COD Act 3 高潮：经西侧后坡道冲上老官道，把第一捆塞进卡在 4.5 m 咽喉口的头车后轮下，退回凹口引爆；头车侧斜焚毁彻底堵死官道，迫使后车停死在北侧并升起滚滚黑烟。",
    passage: "抓起第一捆冲上西侧后坡道，贴着车尾死角塞进头车后轮底下，拉火后急退回凹口！轰然巨响，头车侧斜烧毁死死塞住 4.5 m 咽喉口，彻底挡住后车去路，浓烟遮蔽半个弯道。", task: "沿西坡道用第一捆炸毁头车，退回凹口", threat: "先清护卫，趁头车停稳贴死角接近", gate: "护卫清零＋塞第一捆＋撤回凹口", exit: "头车焚毁堵死咽喉，建立存档", fx: "engineBlast", blastTarget: "tank1", zone: [98.4,273.5,3], prop: "bundle" },
  { id: "06g", stage: "06", duration: 65, title: "黑烟下垫皮箱取第二捆，击退后车反扑", p: [[90.8,276.0],[92.2,282.0],[94.8,288.0]], pose: "shoot", planning: "COD Act 4 双线紧迫：借头车黑烟奔至南弯陷住的驴车旁，把营长皮箱掀下塞进车轮露出现成第二捆；同时后车五人反扑组借残骸与东坎压来，幺娃在西坎用捷克式把后车炮塔死死拽向西侧！",
    passage: "头车浓烟冲天、死死堵住后车！老耿在南弯急喊驴车轮子陷死了——顺子借烟奔到车尾，一脚掀下营长皮箱垫住车轮，箱底第二捆集束手榴弹赫然露出！后车五名护卫借残车反扑，幺娃在西坎扫射引开后车机枪塔，必须立刻清光反扑日军。", task: "用皮箱垫轮取第二捆，并清光后车反扑步兵", threat: "后车五人反扑组借残车两翼摸进；后车炮塔被幺娃拽向西坎", gate: "皮箱垫轮取弹＋后车反扑清零", exit: "反扑步兵清零、第二捆就绪", wave: "TankReinforce", fire: "tank", prop: "case", zone: [94.8,288.0,4], checkpoint: "06f" },
  { id: "06h", stage: "06", duration: 55, title: "东翼隐蔽浅沟绕杀，第二捆终结后车", p: [[94.8,288.0],[94.8,288.0],[99.0,286.5],[103.0,285.5],[106.5,282.5],[108.5,277.5],[109.2,272.5],[110.5,266.0],[108.4,260.0],[107.0,256.5],[101.5,255.0],[99.8,257.5],[101.5,255.0],[107.0,256.5],[108.4,260.0],[110.5,266.0],[109.2,272.5],[108.5,277.5],[106.5,282.5],[103.0,285.5],[99.0,286.5],[95.5,288.5]], pace: [0,0.20,0.24,0.28,0.32,0.36,0.40,0.45,0.50,0.54,0.58,0.62,0.66,0.70,0.74,0.78,0.82,0.86,0.90,0.94,0.97,1], pose: "plant", planning: "COD Act 5 空间升级收尾：西坡道已被残车与后车火力封死，不再重复跑同一条路线！老耿递出第二捆，顺子趁幺娃西坎吸炮塔、借东侧前坡道切入全新东翼排水浅沟＋双弹坑暗道，在黑烟死角绕至后车东侧车头塞弹引爆，沿东翼浅沟疾退回驴车旁。",
    passage: "西坡道已被残车和火网封死！老耿从箱底递出第二捆，幺娃在西坎死咬住后车机枪塔。顺子弯腰从东侧前坡道切入全新东翼排水浅沟，借草皮土埂与双弹坑全隐蔽摸到后车东侧盲区，将第二捆猛塞车头底下，拉火后顺东翼浅沟疾退！轰隆一声，第二辆九四式化作火球。", task: "沿东翼隐蔽浅沟绕杀后车，拉火后疾退回沟里", threat: "西坡道封死，须走东翼浅沟借幺娃诱敌与头车黑烟绕侧", gate: "反扑清零＋东翼潜行至后车车头＋撤回南弯", exit: "后车焚毁，两车火力全部停止", fx: "engineBlast", blastTarget: "tank2", prop: "bundle", zone: [99.8,257.5,3] },
  { id: "06i", stage: "06", duration: 30, title: "双车焚毁，推车绕过南弯残墙撤离", p: [[95.5,288.5],[98.5,304.0],[96.5,315.0]], pose: "run", planning: "两辆战车焚毁堵死咽喉，众人推垫好皮箱的驴车脱困，借南弯破砖角、弃牛车与树林自然遮挡撤离战场。",
    passage: "两辆九四式燃起冲天黑烟堵死官道咽喉。众人合力借皮箱把驴车推出泥辙，带上冬瓜绕过南弯破砖墙角与弃牛车，与先撤老乡和妮儿会合。", task: "推车脱困，跟班长撤过南弯", threat: "残余步兵与远炮仍在北侧，不能逗留", gate: "两辆战车焚毁＋驴车脱困", exit: "后送车与小队向后方会合", fx: "burn" },
  { id: "07a", stage: "07", duration: 20, title: "报数，喘一口气", p: [[96.5,315.0],[94.5,322.0]], pose: "look",
    passage: "弯南边，班长：「报数。」幺娃：「一。」何有田：「二。」刘文财：「三。」顺子：「四。」", task: "跟车，报数", threat: "追车被弯口残车挡住", gate: "全班过弯", exit: "确认四个人都在" },
  { id: "07b", stage: "07", duration: 22, title: "一根绳子上的", p: [[94.5,322.0],[96.0,332.0]], pose: "walk",
    passage: "何有田：「保长拿绳子捆来的，还给他们卖命。」冬瓜（车上）：「……一根绳子上的。」", task: "跟着车继续向南", threat: "暂时脱离近敌", gate: "报数结束", exit: "注意转向东北" },
  { id: "07c", stage: "07", duration: 18, title: "东北大队扬土，庄东冒烟", p: [[96,332],[98.5,344]], pose: "look",
    passage: "东北远处一长溜大队带着骡驮山炮扬土，耿家庄东头冒烟。班长：「耿家庄。走。」", task: "看东北，再向耿家庄走", threat: "东北大队 → 庄东；为村战建立方向", gate: "大队进入远景", exit: "接村口枪眼", fx: "column" },
  { id: "08a", stage: "08", duration: 35, title: "村口，主街正对枪眼", p: [[98.5,344],[101.5,362],[100,378],[100,383],[100,383]], pace: [0,0.23,0.45,0.55,1], pose: "crouch",
    passage: "主街笔直，正对着枪眼，上了街就没处躲；活下来的都是走岔路出来的。枪眼里又打出一梭。", task: "进路沟，伏在坡道", threat: "南面枪眼沿主街向北打", gate: "队伍进入村口路沟", exit: "后送队藏到东半截", fire: "loophole", zone: [100,380,4] },
  { id: "08b", stage: "08", duration: 35, title: "藏车拴驴，担架分散隐蔽", p: [[100,383]], pose: "crouch",
    passage: "老耿牵驴沿沟往东挪，拴在背坡木桩上，垫住车轮。担架分三处靠沟南沿放下，抬担架的老乡留在旁边。班长：“车藏好，伤号都靠里！枪眼没哑，哪个都表出来！”", task: "隐蔽伤员，等班长分路", threat: "主街枪眼未除，后送队留在遮挡后", gate: "驴拴好、车轮垫住、担架分散隐蔽", exit: "战斗人员前出探路", planning: "按本次用户定稿安顿后送队。驴车停在路沟东半截，驴仍套车；十二副担架分三组沿沟底藏在南沿后，老乡守在担架旁。枪眼端掉后解绳、抬架起行。" },
  { id: "08c", stage: "08", duration: 45, title: "隐蔽观察枪眼，不暴露友军", p: [[100,383]], pose: "crouch",
    passage: "玩家与幺娃伏在路沟内观察枪眼，不探头、不还击。日军仍在封锁主街，尚未发现沟内的我方人员。", task: "低姿观察，保持静默", threat: "枪眼封街，探头会暴露", gate: "保持隐蔽", exit: "确认绕后路线" },
  { id: "08d", stage: "08", duration: 20, title: "日军向东联络，友军继续隐蔽", p: [[100,383]], pose: "crouch",
    passage: "墙角一个鬼子穿过路口往东联络，尚未发现沟内友军。幺娃压低声音：“跑了一个！往东边跑了！”", task: "隐蔽观察联络兵去向", threat: "路口 → 东街 → 东北来路", gate: "观察敌军联络", exit: "班长准备分路", fx: "runner" },
  { id: "08e", stage: "08", duration: 30, title: "三路分工", p: [[100,383],[96,382]], pose: "crouch",
    passage: "班长：“有田跟老子。文财跟顺儿，摸到后头再打！”刘文财：“表放枪。把这条路惊了，后头的伤号咋个走？”", task: "隐蔽绕到枪眼后方，途中禁止开火", threat: "西巷暴露会引来搜查，封死后送通道", gate: "禁枪命令已交代，伤员原地隐蔽", exit: "幺娃与一名士兵守入口，两路前出", planning: "从08F起到09J就位前禁止开枪、投弹。举枪观察允许；短暂露头先引起怀疑，持续被发现并示警才失败。失败返回进庙前检查点，原因是绕后暴露、后送通道被封锁。" },
  { id: "08f", stage: "08", duration: 25, title: "班长穿东院，玩家爬向西巷", p: [[96,382],[80,382]], pose: "crouch",
    passage: "班长带何有田和后送队一个兵，猫腰钻进那道后门。幺娃和后送队另一个兵伏在坡道内侧，不开枪，等班长先打。", task: "沿沟南沿向西爬", threat: "保持隐蔽，不能提前惊动搜屋日军", gate: "两路开始绕后", exit: "进入巷子口", zone: [80,382,3] },
  { id: "08g", stage: "08", duration: 20, title: "进巷十来米，妮儿溜出路沟", p: [[80,382],[80,394]], pose: "crouch",
    passage: "两个人钻进巷子十来米，交还操作。身后听见老耿压着嗓子喊：“妮儿！妮儿——！”", task: "沿西巷往南摸", threat: "友军仍隐蔽，尚未交火", gate: "转入巷子", exit: "妮儿追到玩家身后" },
  { id: "09a", stage: "09", duration: 60, title: "西巷搜掠痕迹，借关帝庙绕行", p: [[80,394],[80,400],[71,400],[71,407],[71,416],[71,423.8],[76.7,423.8],[76.7,424.8],[80,424.8],[80,426]], pose: "crouch",
    passage: "门闩断在地上，包袱被翻开；后窗敞着，三人蹲着挪过。右手夹道被塌墙堵死，妮儿指着左侧庙墙缺口，文财先钻进去探。殿里神龛积灰，香案前摆着几张旧课桌，练字纸散在脚下。", task: "右侧塌墙不通，保持隐蔽从左侧缺口借庙绕行", threat: "日军已经搜过这条巷子，前面可能还有人", gate: "沿真实缺口进入庙殿", exit: "文财在殿边发现搜巷兵", planning: "进庙前右侧夹道在X67、Z423被实体塌墙封死，必须从左侧缺口借庙绕行；不是空气墙或临时封路。西墙北侧缺口通殿西侧小门，南侧缺口接回街坊家方向，出庙后的南巷保持畅通。妮儿只通过手势和熟路引导；进庙前存检查点。" },
  { id: "09b", stage: "09", duration: 64, title: "文财拉低顺子，庙里避过搜查", p: [[80,426],[80,426],[80,426.7],[80,426.7],[80,424.8],[84.5,424.8],[84.5,429.3],[76.5,429.3],[76.5,431],[71,431],[63,431],[63,442]], pace: [0,0.0046875,0.028125,0.5,0.522,0.57,0.65,0.76,0.79,0.85,0.92,1], pose: "crouch",
    passage: "文财：“有人。蹲下。”他伸手拽住顺子的肩膀，把人拉到门侧墙后，落稳便还操作。两个搜巷兵走进庙院，一个停在殿门外张望，另一个盯院口。脚步远去后，文财先探出去，三人经南侧缺口接回窄巷。", task: "蹲在侧墙后，等搜查兵走远再出庙", threat: "门外日军近距离搜查，提前开火会暴露后送路线", gate: "只接管拉低身体1.8秒，随后自行隐蔽通过", exit: "接回街坊家西北豁口", zone: [80,426.7,1.2], planning: "一次短接管，眼位随身体降低，玩家能看见文财的手。枪仍可瞄准；短露头有回避余地，确认示警或开枪、投弹才失败。两名日军预先在院墙后生成，经正常移动露面，不原地刷出。" },
  { id: "09c", stage: "09", duration: 30, title: "窄夹道，隔墙听见搜人", p: [[63,442],[63,448],[63,450],[65.2,450],[66.6,451.6]], pose: "crouch",
    passage: "妮儿拽着他们从豁口钻进黑屋。", task: "从西北豁口进西配房", threat: "左墙后院里搜人，右窗里有日军", gate: "到西配房塌角", exit: "进入窗下观察点", zone: [71,443,2], fire: "loophole" },
  { id: "09d", stage: "09", duration: 40, title: "窗下看院子，捂住妮儿", p: [[66.6,451.6]], pose: "hold",
    passage: "顺子捂住她的嘴：屏幕上只亮一个按住的键，第一人称看得见自己的手指，上面露着她瞪大的眼睛。两只手都在她脸上，枪在背上。", task: "按住，别让妮儿哭出声", threat: "院内四人，隔壁两人", gate: "妮儿开始呜咽", exit: "东街哨声催援，搜人组离院", fire: "loophole" },
  { id: "09e", stage: "09", duration: 30, title: "日军催援，五名搜屋兵离院", p: [[66.6,451.6]], pose: "hold",
    passage: "东街传来催援的哨声，三个拎起枪出院门，隔壁那两个也跟着往路口跑。文财按住枪口，等他们走远。", task: "等五人走远，继续保持隐蔽", threat: "后院五人 → 丁字路口", gate: "日军哨声催援，搜人组离院", exit: "门房只剩一人", wave: "YardTransfer", planning: "催援来自日军一侧；班长与幺娃仍等09J背后就位信号，不提前暴露绕后路线。" },
  { id: "09f", stage: "09", duration: 22, title: "门房背后一刀，文财补刺", p: [[66.6,451.6],[66.6,455],[68.8,455],[68.8,461.8],[73,462],[73,465.5]], pose: "melee",
    passage: "顺子从背后抡大刀，砍偏了，砍在肩膀上；那个鬼子嚎了一声扭过身来，两个人扭在一起，刘文财扑上来补了一刺刀。", task: "近身解决门房，保持安静", threat: "开枪会招回刚走的五个", gate: "五人离院后接近门房", exit: "门房解除，继续隐蔽接近枪眼", zone: [83,451,2] },
  { id: "09g", stage: "09", duration: 20, title: "牵走妮儿，穿本家院", p: [[73,465.5],[73,462],[68.8,462],[68.8,466.3],[66.5,466.3],[66.5,468.75],[75,468.75],[75,491],[78.5,491]], pose: "walk",
    passage: "三个人穿过院子，妮儿在窖口僵住，顺子拽着她走。出院门往西，顺着夹道到本家院子。", task: "把妮儿带到便门边", threat: "东头哨声和脚步越来越近", gate: "门房解除", exit: "到达闩死的便门", fire: "loophole" },
  { id: "09h", stage: "09", duration: 23, title: "妮儿钻狗洞，拔开门闩", p: [[78.5,491],[78.5,488.4],[84.5,484.6],[90.7,484.6]], pose: "crouch",
    passage: "妮儿推开他，自己钻过去，从那边拔开了门闩。她知道他们钻不过，是特意去开门的。", task: "贴墙等妮儿开门", threat: "胡同脚步在墙外停了一下", gate: "妮儿从狗洞到门另一侧", exit: "便门打开", zone: [91,486,2], fire: "loophole" },
  { id: "09i", stage: "09", duration: 25, title: "灶屋守卫，背刺或倒地解围", p: [[90.7,484.6],[93.3,484.6],[97.2,479.3]], pose: "melee",
    passage: "玩家自己摸过去，从背后一刀；走快了、靠太近被他听见，他就扭身扑上来，把顺子撞翻在灶台边。", task: "解决灶屋看后院的守卫", threat: "灶屋守卫可转身扑倒玩家", gate: "便门打开后经过灶屋", exit: "守卫解除，妮儿咬手只发生一次", zone: [97,480,2] },
  { id: "09j", stage: "09", duration: 35, title: "从背后端枪眼，班长同步冲墙角", p: [[97.2,479.3],[99,477],[100,476]], pose: "shoot",
    passage: "从背后开打。机枪还在往街上扫的那两三秒里，先撂倒机枪手和压子弹的那个。同一时刻，班长从东院开火，幺娃随即从坡道接战，墙外路口“轰、轰”两声。", task: "清北屋，端掉枪眼", threat: "北屋三间；班长从东院冲墙角", gate: "绕后就位，班长开火为两路同步信号", exit: "机枪哑；残敌从东窗退到东街", wave: "GengHouse", fx: "yardBlast", fire: "player", zone: [100,476,3] },
  { id: "10a", stage: "10", duration: 30, title: "两路会合，把机枪拖到石碾", p: [[100,476],[101,480.5],[106.6,483.5],[109,483.5],[109,465.65],[111.2,464.2],[112.5,464.2]], pose: "carry",
    passage: "枪眼端掉，班长招手：“调过来！朝东打！担架过胡同！”老耿解开拴绳，踢开垫轮木，老乡抬起担架分批起行。顺子把缴来的十一年式轻机枪拖到石碾后朝东压住东街。", task: "石碾后朝东守路口", threat: "东街新援兵；伤员从背后向南过", gate: "枪眼机枪停止", exit: "建立路口射位，后送队开始过", zone: [112.5,464.2,3] },
  { id: "10b", stage: "10", duration: 50, title: "点射，换弹时门洞跃进", p: [[112.5,464.2]], pose: "shoot",
    passage: "我们一换弹，他们就两三个一组从街北边的院门里冲出来，跑几步扑进下一个门洞。每换一次弹，他们就近一个门洞。", task: "守东街，掩护第一批四副担架过口", threat: "东口 → 门洞链；南墙枪眼打冷枪", gate: "守路口开始；换弹开放跃进窗口", exit: "第一批担架过胡同", wave: "EastStreet", fire: "street", zone:[112.5,464.2,2], planning:"两对日军从折街后的院门起行，绕街角交替跃进，停稳后短点射。幺娃补换弹空当，班长与何有田警戒北院，刘文财守担架出口。前三批各四副担架，后队在街墙遮挡后等待。" },
  { id: "10c", stage: "10", duration: 45, title: "土地庙机枪压，掷弹筒校射", p: [[112.5,464.2],[111.3,464.2],[111.3,466.23],[111.15,466.23],[111.15,466.23]], pace:[0,0.07,0.23,0.27,1], pose: "shoot",
    passage: "土地庙后头一挺轻机枪压过来；场院麦秸垛后头“嘭”一声，掷弹筒开始找石碾：第一发落在十几米外，下一发近一点。", task: "沿石碾西侧向南换位，接第二批四副担架", threat: "东南庙后机枪；东北场院曲射", gate: "东街推进受阻", exit: "换到石碾另一侧", fx: "mortar", fire: "street", zone:[111.15,466.23,2], planning:"机枪组从折街后实际跑到土地庙，停步架枪后间歇压制。掷弹筒在麦秸垛北侧校射石碾原射位，顺子沿石碾西侧向南换位；第二批担架通过后，北院的砸门声接近。" },
  { id: "10d", stage: "10", duration: 45, title: "北院砸门，从西北抄后路", p: [[111.15,466.23],[111.15,466.23],[105.5,464],[105.5,464]], pace:[0,0.27,0.5,1], pose: "shoot",
    passage: "一伙人一个院子一个院子往西挪，要从石碾背后西北角钻出来抄后路。班长：“左手院子！”", task: "移到路口西侧，协助班长封北院门", threat: "北院 → 西北背后；东街同时前拱", gate: "砸门声接近、院门破开", exit: "北侧包抄解除，东街又近一段", wave: "NorthYard", fire: "street", zone: [105.5,464,2], planning:"先给十二秒砸门预警，北院三人才从场院出发，经场院西门、第一个院西门、路口北门依次绕来。班长与何有田守门，幺娃维持东街火力，顺子只转向当前北院缺口。最后四副担架继续在墙后等待。" },
  { id: "10e", stage: "10", duration: 25, title: "守住出口，最后担架过", p: [[105.5,464],[108.5,466],[108.5,466]], pace:[0,0.25,1], pose: "shoot",
    passage: "一组人趁着烟冲路口空地，被扫倒在街当中。后送队一副一副从路口拐进窄胡同。", task: "守南巷出口，接最后四副担架", threat: "东街冲锋；过胡同口的人暴露", gate: "最后一批担架转进胡同", exit: "十二副全部通过", fire: "street", zone:[108.5,466,2], planning:"顺子回到南巷出口接最后一批，班长与何有田继续封北门。东街步兵已经占到近处墙角，双方仍有射击与换弹间隙；最后一副担架完全进入南巷后，哨声才响，日军沿接近路线撤回。" },
  { id: "10f", stage: "10", duration: 20, title: "哨子响，敌人退，街上静下", p: [[108.5,466]], pose: "look",
    passage: "东街那头一声哨子，门洞里的枪口火一下子全停了，鬼子往东缩回去。街上静了两三秒。", task: "辨认步兵撤下的信号", threat: "东北大队炮即将接替步兵", gate: "步兵攻不下＋后送队过完", exit: "炮击开始，停止补充步兵" },
  { id: "10g", stage: "10", duration: 15, title: "近炮掀翻，班长拉起顺子", p: [[108.5,466],[109,468]], pose: "down",
    passage: "第一发炮落在石碾边上。顺子被掀出去好几步，枪从手里飞出去。枪就在脚边，按 F 弯腰捡回来。", task: "被拉起，捡回脚边的枪", threat: "第一发落石碾，近爆耳鸣与白闪", gate: "步兵火力停止后炮落", exit: "捡枪，向南巷撤", fx: "artillery" },
  { id: "10h", stage: "10", duration: 25, title: "卸枪栓，门框设雷，跑进胡同", p: [[109,468],[109,495],[113.25,495],[113.25,500]], pose: "run",
    passage: "幺娃把机枪的枪栓卸下来，路过院门扔进门里的水缸。何有田胳膊上缠着布，蹲在院门框边往门缝里卡手榴弹。", task: "跟班长跑，别堵胡同口", threat: "炮一排一排往南追", gate: "小队撤入南巷", exit: "前面院墙塌下堵路", fx: "artillery" },
  // Approach the pile, step up, clear the east wall, then leave through the side gate at z=518.
  { id: "10i", stage: "10", duration: 20, title: "院墙堵路，踩柴垛翻墙",
    p: [[113.25,500],[112.94,500],[112.94,501.3],[112.94,501.3],[113.85,501.3],[113.85,501.3],[115.22,501.3],[115.5,502.5],[118.5,513],[115.3,518],[113.25,518],[113.25,519]],
    pace: [0,0.05,0.16,0.185,0.225,0.25,0.31,0.37,0.68,0.85,0.945,1],
    elevations: [0,0,0,1.24,1.24,2.26,2.26,0,0,0,0,0], pose: "vault",
    passage: "班长：“过不去！翻墙！”他先踩着墙根那垛柴爬上墙头，翻进旁边的院子，回身把人一个个拽上去。", task: "翻进旁院，从院门接回胡同", threat: "前方塌墙封路；后方落炮", gate: "炮击造成塌墙", exit: "全队穿过旁院接回路线", fx: "artillery", zone: [106,506,3] },
  { id: "10j", stage: "10", duration: 25, title: "架起排长，过槐树到村南口", p: [[113.25,519],[113.25,521],[117,521],[117,545],[117,552]], pose: "run",
    passage: "幺娃和刘文财一边一个架起他跑。班长：“往那棵大槐树跑！过了槐树就是村口！”", task: "等人跟上，撤到南口后送队", threat: "落炮向后方滚进", gate: "过翻墙院出口", exit: "全队到南口，接 11", fx: "artillery", zone: [117,545,4] },
  ...BEISHAHE_BEATS,
];

// Speech references quoted lines in the current beat passage, in reading order.
// Offsets/durations are preview blocking in seconds, independent of voice audio.
// Sound effects in quotes deliberately have no speech cue.
export const FLOW_DIALOGUE = {
  ...BEISHAHE_DIALOGUE,
  "01a": [
    {actor:"yao", quote:0, at:0.8, duration:3.4},
    {actor:"he", quote:1, at:4.4, duration:4.8},
    {actor:"player", quote:2, at:10.4, duration:2.8},
    {actor:"winter", quote:3, at:13.4, duration:4.6},
    {actor:"liu", quote:4, at:18.2, duration:2.2},
    {actor:"player", quote:5, at:20.5, duration:2.0},
    {actor:"liu", quote:6, at:22.6, duration:2.2},
  ],
  "01b": [
    {actor:"openingGun0", quote:0, at:0.4, duration:3.6},
    {actor:"luo", quote:1, at:4.1, duration:3.5},
    {actor:"yao", quote:2, at:7.7, duration:1.6},
    {actor:"luo", quote:3, at:9.4, duration:3.0},
  ],
  "01d": [
    {actor:"winter", quote:0, at:1.0, duration:4.2},
    {actor:"player", quote:1, at:5.5, duration:2.4},
    {actor:"winter", quote:2, at:8.2, duration:7.8},
    {actor:"player", quote:3, at:16.1, duration:3.8},
  ],
  "01e": [
    {actor:"winter", quote:0, at:0.0, duration:2.4},
    {actor:"player", quote:1, at:2.4, duration:1.0},
    {actor:"winter", quote:2, at:3.5, duration:1.3},
  ],
  "02a": [
    {actor:"opening4", name:"日兵丙", quote:0, at:10.5, duration:3.0},
    {actor:"opening3", name:"老兵乙", quote:1, at:14.5, duration:3.2},
  ],
  "02b": [
    {actor:"openingOfficer", name:"日军军官", quote:0, at:0.5, duration:2.8},
    {actor:"interpreter", name:"翻译", quote:1, at:3.5, duration:4.6},
    {actor:"winter", quote:2, at:8.3, duration:4.0},
    {actor:"interpreter", name:"翻译", quote:3, at:12.5, duration:2.4},
    {actor:"openingOfficer", name:"日军军官", quote:4, at:15.1, duration:2.8},
    {actor:"opening3", name:"老兵乙", quote:5, at:18.1, duration:3.0},
    {actor:"openingOfficer", name:"日军军官", quote:6, at:21.3, duration:5.8},
    {actor:"opening5", name:"新兵丁", quote:7, at:27.3, duration:1.8},
    {actor:"winter", quote:8, at:29.3, duration:2.6},
    {actor:"openingOfficer", name:"日军军官", quote:9, at:32.2, duration:2.6},
  ],
  "02c": [
    {actor:"opening3", name:"老兵乙", quote:0, at:0.8, duration:3.0},
    {actor:"interpreter", name:"翻译", quote:1, at:4.0, duration:1.6},
    {actor:"openingOfficer", name:"日军军官", quote:2, at:5.8, duration:4.6},
  ],
  "02f": [
    {actor:"luo", quote:0, at:0.1, duration:1.3},
    {actor:"interpreter", name:"翻译", quote:1, at:1.6, duration:1.6},
    {actor:"luo", quote:2, at:3.3, duration:1.7},
    {actor:"he", quote:3, at:5.1, duration:1.8},
  ],
  "02g": [
    {actor:"openingOfficer", name:"日军军官", quote:0, at:0.3, duration:2.0},
    {actor:"player", quote:1, at:2.4, duration:3.2},
    {actor:"luo", quote:2, at:5.8, duration:4.8},
  ],
  "02h": [{actor:"liu", quote:0, at:1, duration:5}],
  "02i": [{actor:"luo", quote:0, at:1, duration:9}],
  "03d": [{actor:"he", quote:0, at:0, duration:3}],
  "03f": [{actor:"yao", quote:0, at:12, duration:9}],
  "03h": [{actor:"luo", quote:0, at:1, duration:5}, {group:"FieldGround", quote:1, at:34, duration:5}],
  "04b": [{actor:"he", quote:0, at:3, duration:6}],
  "04d": [{actor:"luo", quote:0, at:0, duration:7}],
  "05b": [{actor:"yao", quote:0, at:1, duration:3}, {actor:"luo", quote:1, at:4, duration:5}],
  "05c": [{actor:"he", quote:0, at:1, duration:5}, {actor:"luo", quote:1, at:6, duration:4}],
  "06e": [{actor:"luo", quote:0, at:1, duration:6}],
  "07a": [{actor:"luo", quote:0, at:1, duration:3}, {actor:"yao", quote:1, at:4, duration:2},
    {actor:"he", quote:2, at:6, duration:2}, {actor:"liu", quote:3, at:8, duration:2}, {actor:"player", quote:4, at:10, duration:2}],
  "07b": [{actor:"he", quote:0, at:1, duration:8}, {actor:"winter", quote:1, at:10, duration:5}],
  "07c": [{actor:"luo", quote:0, at:3, duration:4}],
  "08d": [{actor:"yao", quote:0, at:2, duration:5}],
  "08b": [{actor:"luo", text:"车藏好，伤号都靠里！枪眼没哑，哪个都表出来！", at:4, duration:7}],
  "08e": [{actor:"luo", text:"有田跟老子。文财跟顺儿，摸到后头再打！", at:1, duration:6}, {actor:"liu", text:"表放枪。把这条路惊了，后头的伤号咋个走？", at:9, duration:6}],
  "09b": [{actor:"liu", text:"有人。蹲下。", at:0, duration:1.8}],
  "08g": [{actor:"geng", quote:0, at:3, duration:5}],
  "10a": [{actor:"luo", quote:0, at:1, duration:6}],
  "10d": [{actor:"luo", quote:0, at:4, duration:3}],
  "10i": [{actor:"luo", quote:0, at:1, duration:4}],
  "10j": [{actor:"luo", quote:0, at:1, duration:7}],
};

export const FLOW_WAVES = [
  ...BEISHAHE_WAVES,
  { id: "ForkRelief", beat: "02e", until: "03b", count: 2, source: [96,-24], route: [[96,-24],[88,-10],[76,4],[62,14],[46,19],[30,21],[21,26],[17,36],[14.5,40],[12,44],[21.9,67.1],[23,67.1]], label: "东北突破口长途绕后增援", interval: 0, lastFall: 126, speed: 2.88, target: "player", trigger: {mode:"time",delay:0}, repeat: "从东头失守前沿（北侧军脊后）隐蔽切入，经东坡绕至北侧坡道下沟，与三名退逃日军在标记 1 会合后南下标记 2 阻击" },
  { id: "DragDugoutHarass", beat: "03a", until: "03b", count: 2, maxAlive: 2, source: [75,56], areaSize: [3,4],
    spawnOffsets: [[0,-1.2],[0.8,1.2]],
    route: [[75,56],[74,51.5],[69,51.5],[62,55.5],[61,60.5],[58.5,65.2]],
    label: "东口追击尖兵", interval: 0.8, lifetime: 36, speed: 3.5, target: "player",
    trigger: {mode:"time",delay:0.5}, repeat: "藏在东侧断墙后（避开玩家视线），03A 开拖即绕北端坡道下沟紧咬，维持交火压迫" },
  { id: "Fork", beat: "03b", count: 5, source: [75,44], areaSize: [24,24], deployDelay: 10, spawnOffsets: [[2.3,-9.9],[10.3,-3.5],[1.2,-5],[5.5,3.8],[2.4,1.8]],
    memberPlans: [
      {delay:0, route:[[72,51.5],[69,51],[62,57.5],[59,62.8]]},
      {delay:2, route:[[74,51.5],[70,53.5],[62,59.5],[60.8,64.7],[60,65.0],[58.8,64.9]]},
      {delay:0, route:[[74,49.5],[69,51.5],[62,53],[55,60],[53.5,62.8]]},
      {delay:9, route:[[75,51.5],[70,51.5],[63,60.5],[61,66],[57.7,65.6],[55.5,64.9]]},
      {delay:13, route:[[74.8,52.5],[69.8,52.5],[62,55.5],[61,60.5],[60.8,65.8],[60,66],[51.5,66]]},
    ], route: [[75,44],[72,51.5],[69,51],[62,57.5],[54,60.5]], label: "① 北侧地面门口压制", interval: 0, lastFall: 54, target: "player", repeat: "第一回五人分散集结，两人到洞口沙包与箱垛后掩护，三人错峰经坡道下沟前压，各守独立位置" },
  { id: "Corner", beat: "03c", until: "03e", count: 6, source: [77,58], areaSize: [8,8],
    spawnOffsets: [[0,-2.5],[2,-1],[0,1],[2,2.5],[4,-2.5],[4,1.5]],
    memberPlans: [
      {delay:0,route:[[75,51.5],[69,51.5],[62,55.5],[61,60.5],[63.5,62.5],[65.5,64.4]]},
      {delay:0.6,route:[[76,52.5],[69,52.5],[62.8,55.5],[61.8,60.5],[67,63.5],[67,66.7]]},
      {delay:0.4,route:[[75.5,51.5],[69.5,51.5],[62.4,55.5],[61.4,60.5],[60.8,65.9],[57,66.9],[54,65.4]]},
      {delay:1,route:[[76.5,52.5],[70,52.5],[63.2,55.5],[62.2,60.5],[61.6,66.2],[57.8,66.8],[55,67]]},
      {delay:1.2,route:[[77.5,51.5],[70.5,51.5],[63.6,55.5],[62.6,60.5],[62.4,65.8],[59,66.9],[56.2,66.2]]},
      {delay:1.8,route:[[78,52.5],[71,52.5],[64,55.5],[63,60.5],[63.2,65.8],[60,66.9],[57.4,67.2]]},
    ], behavior:"bounds", standoffMetres:12, spacingMetres:0.8, coverWaitSeconds:0.8,
    route: [[77,58],[75,52],[69,52],[62,55.5],[61,60.5],[60,65.6],[54,65.4]],
    label: "② 门外坡道下沟追兵", interval: 0, lastFall: 58, speed: 3, target: "player", repeat: "第二回六人在东侧断墙后集结，分组交替掩护下沟；后组守箱垛，前组停在支沟沙包东侧射击，与撤退队保持距离" },
  { id: "Rim", beat: "03d", until: "03g", count: 3, source: [-8,-20],
    route: [[-8,-20],[2,-20],[2,-10],[0,-7],[0,11],[13,21],[17,36],[14.5,40],[12,44],[13.8,50.7],[13.8,53.4]],
    label: "③ 追着幺娃来的日军", interval: 2, lifetime: 82, speed: 1.7, standoffMetres: 16, target: "player",
    trigger: {mode:"time",delay:10}, repeat: "从机枪坑北侧土墙后跟进，经北坡进入交通沟，停在北沟正面沙包北侧射击，不越过掩体追向班长" },
  { id: "TrafficFlank", beat: "03h", until: "04a", count: 6, maxAlive: 3, reinforceAfterClear: true,
    source: [-2,70], areaSize: [3,5], route: [[-2,70],[8,68],[14,68],[14,77],[20,76.8],[26,76.6],[22,80],[22,83.8],[29,83.8],[29,89],[30,91],[32.5,101],[34,117]],
    suppressedBy: ["DragGround","CrestWest","CampWestGun"], suppressionStop: [22,83.8],
    label: "西坡土墙后追兵", interval: 2, lifetime: 30, speed: 3.4, standoffMetres: 16, grenadeInterval: 10, target: "player",
    trigger: {area:{shape:"rect",center:[30,86],size:[4,4]}}, repeat: "玩家到标记 2 后，西坡两批各三人从土墙后绕行进入；我军阻击线仍在射击时停在弯口沙包北侧还击，只有阻击失效才绕出推进" },
  { id: "DragMidEastHarass", beat: "03h", until: "03h", count: 3, maxAlive: 3,
    source: [47,92], areaSize: [4,5], behavior: "flank",
    spawnOffsets: [[0,-1.2],[1.2,0.8],[-0.8,1.6]],
    memberPlans: [
      {delay:0, route:[[42,95],[38,98]]},
      {delay:0.5, route:[[42,99],[38,103]]},
      {delay:1.0, route:[[41,94],[36,97],[32.5,100]]},
    ],
    route: [[47,92],[42,95],[38,98]],
    label: "拖行段东沿伏兵", interval: 0.4, lifetime: 54, speed: 3.8, grenadeInterval: 11, target: "player",
    trigger: {area:{shape:"rect",center:[26,76.6],size:[10,12]}}, repeat: "藏在东侧高坡后（视线外），玩家拖入长沟前中段即摸上东侧沟沿俯射并有一人下沟骚扰，逼玩家松手举枪交火" },
  { id: "DragCrestFlankHarass", beat: "03h", until: "04a", count: 3, maxAlive: 3,
    source: [19,112], areaSize: [4,5], behavior: "flank",
    spawnOffsets: [[0,-1.2],[0.8,1.0],[-1.0,1.6]],
    memberPlans: [
      {delay:0, route:[[24,112],[29,112]]},
      {delay:0.5, route:[[25,115],[30.5,117]]},
      {delay:1.0, route:[[23,107],[27,104]]},
    ],
    route: [[19,112],[24,112],[29,112]],
    label: "坡顶西沿截击组", interval: 0.4, lifetime: 54, speed: 3.8, grenadeInterval: 10, target: "player",
    trigger: {area:{shape:"rect",center:[31,94],size:[10,14]}}, repeat: "藏在西侧高坡后（视线外），玩家拖过长沟中段即扑上西侧沟沿截击，制造翻坡顶前的第二波交火压迫" },
  { id: "TankEscort", beat: "06a", until: "06e", count: 5, source: [108.5,195], route: [[108.5,195],[103.0,208],[99.5,220],[99.5,236],[98.5,252],[98.6,267]], label: "头车护卫", interval: 2.2, lastFall: 195, target: "player", repeat: "步兵阻击后才随两辆战车追入，头车护卫五人" },
  { id: "TankReinforce", beat: "06g", count: 5, source: [112,219], route: [[112,219],[106,236],[104,252],[103,262]], label: "第二车护卫", interval: 3, lastFall: 70, target: "player", repeat: "头车焚毁后反扑五人，清完并垫轮取弹后再沿东翼浅沟炸后车" },
  { id: "YardTransfer", beat: "09e", count: 5, source: [74,459], route: [[74,459],[68.8,459],[66.5,467.5],[66.5,468.75],[99,468.75],[106.5,465],[106.5,460]], label: "搜院组转援", interval: 1.2, lastFall: 80, target: "front", transfer: true, repeat: "原有六人中五人转去路口，门房留一人" },
  { id: "GengHouse", beat: "09j", count: 6, source: [100,473], route: [[100,473],[103,472]], label: "北屋守军", interval: 0, lastFall: 28, target: "player", repeat: "预置北屋六人，倒四人，两人从东窗逃" },
  { id: "EastStreet", beat: "10b", until: "10e", count: 15, source: [232,465], route: [[232,465],[207,458],[178,461],[166,461],[147,461],[133,465]], label: "东街援兵", interval: 10, lastFall: 172, target: "player", cyclic: true, repeat: "提议每 30 秒补三人；同时前排最多五人；12 副担架过完、哨响即停" },
  { id: "NorthYard", beat: "10d", count: 3, source: [166,449], route: [[166,449],[146,449],[128,450],[123,457]], label: "北院包抄", interval: 2.5, lastFall: 39, target: "player", repeat: "一次三人，先有砸门声，再从西北破门" },
];

// Corner defaults before the user-requested six-person covering pursuit.
export const FLOW_PREVIOUS_CORNER = {
  count:2,maxAlive:2,area:{shape:"rect",center:[77,58],size:[6,6]},
  spawnOffsets:[[0,-1.5],[2,1.5]],
  route:[[77,58],[75,52],[69,52],[62,55.5],[61,60.5],[60,65.6],[50,65.6],[38,66],[33,66.8]],
  behavior:"advance",speed:2.1,
  note:"第二回两人在东侧断墙后整批生成，经门外坡道下沟，投弹后追到拐角",
};

// West-ramp defaults before the user-requested second batch.
export const FLOW_PREVIOUS_FLANK = {
  group: {count:3,maxAlive:3,endBeat:"03h",route:[[5,74],[14,77],[20,76.8],[26,76.6],[28,81]],note:"玩家进入标记 2 拐弯处才从西坡下沟一波三人"},
  trigger: {endBeat:"03h"},
};

// Baseline for a field-wise upgrade of existing v2 browser drafts.
export const FLOW_PREVIOUS_ENCOUNTER = {
  revision: "2026-11-12",
  groups: [
    {"id":"Fork"},
    {"id":"Corner"},
    {"id":"Rim"},
    {"id":"TankEscort","beat":"06a","area":{"shape":"rect","center":[83,181],"size":[2.4,3]},"route":[[83,181],[80,211],[85,239],[87,259]],"lifetime":186.2,"speed":2.5},
    {"id":"TankReinforce","area":{"shape":"rect","center":[83,220],"size":[2.4,3]},"route":[[83,220],[86,246],[88,262],[89,270]],"speed":2.5},
    {"id":"YardTransfer"},
    {"id":"GengHouse"},
    {"id":"EastStreet"},
    {"id":"NorthYard"},
    {"id":"RearPursuit","behavior":"advance"},
    {"id":"CrestWest"},
    {"id":"CrestEast"},
    {"id":"VillageGun"},
    {"id":"VillageRifles"},
    {"id":"SearchYard"},
    {"id":"SearchNeighbor"},
    {"id":"GateGuard"},
    {"id":"KitchenGuard"},
    {"id":"TempleGun"},
    {"id":"MortarTeam"},
  ],
  triggers: [
    {"id":"Arrival_03a"},
    {"id":"Arrival_03b"},
    {"id":"Arrival_03c"},
    {"id":"Arrival_03f"},
    {"id":"Arrival_03h"},
    {"id":"Arrival_06a"},
    {"id":"Arrival_06b"},
    {"id":"Arrival_06d"},
    {"id":"Arrival_06f","area":{"shape":"circle","center":[90,274],"size":[6,6]}},
    {"id":"Arrival_06h","area":{"shape":"circle","center":[92,280],"size":[6,6]}},
    {"id":"Arrival_08a"},
    {"id":"Arrival_08f"},
    {"id":"Arrival_09b"},
    {"id":"Arrival_09c"},
    {"id":"Arrival_09f"},
    {"id":"Arrival_09h"},
    {"id":"Arrival_09i"},
    {"id":"Arrival_09j"},
    {"id":"Arrival_10a"},
    {"id":"Arrival_10d"},
    {"id":"Arrival_10i"},
    {"id":"Arrival_10j"},
    {"id":"Trigger_Fork"},
    {"id":"Trigger_Corner"},
    {"id":"Trigger_Rim"},
    {"id":"Trigger_TankEscort","beat":"06a","area":{"shape":"rect","center":[86,225],"size":[6,6]}},
    {"id":"Trigger_TankReinforce"},
    {"id":"Trigger_YardTransfer"},
    {"id":"Trigger_GengHouse"},
    {"id":"Trigger_EastStreet"},
    {"id":"Trigger_NorthYard"},
    {"id":"Trigger_RearPursuit"},
    {"id":"Trigger_CrestWest"},
    {"id":"Trigger_CrestEast"},
    {"id":"Trigger_VillageGun"},
    {"id":"Trigger_VillageRifles"},
    {"id":"Trigger_SearchYard"},
    {"id":"Trigger_SearchNeighbor"},
    {"id":"Trigger_GateGuard"},
    {"id":"Trigger_KitchenGuard"},
    {"id":"Trigger_TempleGun"},
    {"id":"Trigger_MortarTeam"},
  ],
};

// Defaults before the annotated three-direction drag encounter.
export const FLOW_PREVIOUS_DRAG_ENCOUNTER = {
  revision: "2026-11-12-ground-1",
  groups: [
    {"id":"Fork","label":"岔口追兵","area":{"shape":"rect","center":[12,44],"size":[2.4,3]},"route":[[12,44],[18,58],[23,66],[35,66]],"lifetime":41.8,"note":"一拨五人，三名逃兵带回两人"},
    {"id":"Corner","label":"烟里近敌","beat":"03e","area":{"shape":"rect","center":[15,51],"size":[2.4,3]},"route":[[15,51],[20,59],[24,65]],"interval":1.3,"lifetime":18.7,"speed":2.5,"note":"一次两人"},
    {"id":"Rim","label":"支沟北沿","target":"winter","area":{"shape":"rect","center":[27,56],"size":[2.4,3]},"route":[[27,56],[26,61.8]],"count":2,"interval":1.4,"maxAlive":2,"lifetime":31.6,"speed":2.5,"note":"一次两人，由玩家击倒"},
    {"id":"TankEscort"},
    {"id":"TankReinforce"},
    {"id":"YardTransfer"},
    {"id":"GengHouse"},
    {"id":"EastStreet"},
    {"id":"NorthYard"},
    {"id":"RearPursuit","label":"北沟追兵","area":{"shape":"rect","center":[12,44],"size":[3,3]},"route":[[12,44],[21.9,67.1],[26,76.6],[30,86],[32.5,101],[34,117]],"count":6,"interval":7,"lifetime":34},
    {"id":"TankRearScreen"},
    {"id":"GroundWest"},
    {"id":"GroundEast"},
    {"id":"DragGround"},
    {"id":"FieldGround"},
    {"id":"CampWestGun"},
    {"id":"CampEastGun"},
    {"id":"LaneGround"},
    {"id":"BendGround"},
    {"id":"CrestWest"},
    {"id":"CrestEast"},
    {"id":"VillageGun"},
    {"id":"VillageRifles"},
    {"id":"SearchYard"},
    {"id":"SearchNeighbor"},
    {"id":"GateGuard"},
    {"id":"KitchenGuard"},
    {"id":"TempleGun"},
    {"id":"MortarTeam"},
  ],
  triggers: [
    {"id":"Arrival_03a"},
    {"id":"Arrival_03b"},
    {"id":"Arrival_03c"},
    {"id":"Arrival_03f"},
    {"id":"Arrival_03h"},
    {"id":"Arrival_06a"},
    {"id":"Arrival_06b"},
    {"id":"Arrival_06d"},
    {"id":"Arrival_06f"},
    {"id":"Arrival_06h"},
    {"id":"Arrival_08a"},
    {"id":"Arrival_08f"},
    {"id":"Arrival_09b"},
    {"id":"Arrival_09c"},
    {"id":"Arrival_09f"},
    {"id":"Arrival_09h"},
    {"id":"Arrival_09i"},
    {"id":"Arrival_09j"},
    {"id":"Arrival_10a"},
    {"id":"Arrival_10d"},
    {"id":"Arrival_10i"},
    {"id":"Arrival_10j"},
    {"id":"Trigger_Fork","label":"岔口追兵"},
    {"id":"Trigger_Corner","label":"烟里近敌","beat":"03e","area":{"shape":"rect","center":[30,66.8],"size":[6,6]}},
    {"id":"Trigger_Rim","label":"支沟北沿"},
    {"id":"Trigger_TankEscort"},
    {"id":"Trigger_TankReinforce"},
    {"id":"Trigger_YardTransfer"},
    {"id":"Trigger_GengHouse"},
    {"id":"Trigger_EastStreet"},
    {"id":"Trigger_NorthYard"},
    {"id":"Trigger_RearPursuit","label":"北沟追兵","delay":0},
    {"id":"Trigger_GroundWest"},
    {"id":"Trigger_GroundEast"},
    {"id":"Trigger_DragGround"},
    {"id":"Trigger_FieldGround"},
    {"id":"Trigger_CampWestGun"},
    {"id":"Trigger_CampEastGun"},
    {"id":"Trigger_LaneGround"},
    {"id":"Trigger_BendGround"},
    {"id":"Trigger_CrestWest"},
    {"id":"Trigger_CrestEast"},
    {"id":"Trigger_VillageGun"},
    {"id":"Trigger_VillageRifles"},
    {"id":"Trigger_SearchYard"},
    {"id":"Trigger_SearchNeighbor"},
    {"id":"Trigger_GateGuard"},
    {"id":"Trigger_KitchenGuard"},
    {"id":"Trigger_TempleGun"},
    {"id":"Trigger_MortarTeam"},
  ],
};

// Defaults before the annotated simultaneous, dispersed spawn revision.
export const FLOW_PREVIOUS_BATCH_ENCOUNTER = {
  revision: "2026-11-13-drag-1",
  groups: [
    {"id":"Fork","area":{"shape":"rect","center":[75,44],"size":[2.4,3]},"route":[[75,44],[69,51],[62,57.5],[54,60.5]],"count":5,"interval":1.8,"maxAlive":5,"lifetime":46.8,"note":"第一回五人压住洞口，玩家借沙包与箱垛后撤"},
    {"id":"Corner","route":[[77,58],[69,56],[62,55.5],[61,60.5],[60,65.6],[50,65.6],[38,66],[33,66.8]],"area":{"shape":"rect","center":[77,58],"size":[2.4,3]},"interval":2.2,"lifetime":55.8,"note":"第二回两人从东侧经门外坡道下沟，投弹后追到拐角"},
    {"id":"Rim"},
    {"id":"TrafficFlank"},
    {"id":"TankEscort"},
    {"id":"TankReinforce"},
    {"id":"YardTransfer"},
    {"id":"GengHouse"},
    {"id":"EastStreet"},
    {"id":"NorthYard"},
    {"id":"RearPursuit"},
    {"id":"TankRearScreen"},
    {"id":"GroundWest"},
    {"id":"GroundEast"},
    {"id":"DragGround"},
    {"id":"FieldGround"},
    {"id":"CampWestGun"},
    {"id":"CampEastGun"},
    {"id":"LaneGround"},
    {"id":"BendGround"},
    {"id":"CrestWest"},
    {"id":"CrestEast"},
    {"id":"VillageGun"},
    {"id":"VillageRifles"},
    {"id":"SearchYard"},
    {"id":"SearchNeighbor"},
    {"id":"GateGuard"},
    {"id":"KitchenGuard"},
    {"id":"TempleGun"},
    {"id":"MortarTeam"},
  ],
  triggers: [
    {"id":"Arrival_03a"},
    {"id":"Arrival_03b"},
    {"id":"Arrival_03c"},
    {"id":"Arrival_03f"},
    {"id":"Arrival_03h"},
    {"id":"Arrival_06a"},
    {"id":"Arrival_06b"},
    {"id":"Arrival_06d"},
    {"id":"Arrival_06f"},
    {"id":"Arrival_06h"},
    {"id":"Arrival_08a"},
    {"id":"Arrival_08f"},
    {"id":"Arrival_09b"},
    {"id":"Arrival_09c"},
    {"id":"Arrival_09f"},
    {"id":"Arrival_09h"},
    {"id":"Arrival_09i"},
    {"id":"Arrival_09j"},
    {"id":"Arrival_10a"},
    {"id":"Arrival_10d"},
    {"id":"Arrival_10i"},
    {"id":"Arrival_10j"},
    {"id":"Trigger_Fork"},
    {"id":"Trigger_Corner"},
    {"id":"Trigger_Rim"},
    {"id":"Trigger_TrafficFlank"},
    {"id":"Trigger_TankEscort"},
    {"id":"Trigger_TankReinforce"},
    {"id":"Trigger_YardTransfer"},
    {"id":"Trigger_GengHouse"},
    {"id":"Trigger_EastStreet"},
    {"id":"Trigger_NorthYard"},
    {"id":"Trigger_RearPursuit"},
    {"id":"Trigger_GroundWest"},
    {"id":"Trigger_GroundEast"},
    {"id":"Trigger_DragGround"},
    {"id":"Trigger_FieldGround"},
    {"id":"Trigger_CampWestGun"},
    {"id":"Trigger_CampEastGun"},
    {"id":"Trigger_LaneGround"},
    {"id":"Trigger_BendGround"},
    {"id":"Trigger_CrestWest"},
    {"id":"Trigger_CrestEast"},
    {"id":"Trigger_VillageGun"},
    {"id":"Trigger_VillageRifles"},
    {"id":"Trigger_SearchYard"},
    {"id":"Trigger_SearchNeighbor"},
    {"id":"Trigger_GateGuard"},
    {"id":"Trigger_KitchenGuard"},
    {"id":"Trigger_TempleGun"},
    {"id":"Trigger_MortarTeam"},
  ],
};

// Previous pursuit defaults for field-wise upgrades of saved drafts.
export const FLOW_PREVIOUS_PURSUIT = {
  "groups": [
    {
      "id": "Rim",
      "label": "③ 北坡下沟第一波",
      "beat": "03g",
      "endBeat": "03g",
      "triggerId": "Trigger_Rim",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          20,
          33
        ],
        "size": [
          2.4,
          3
        ]
      },
      "route": [
        [
          20,
          33
        ],
        [
          17,
          36
        ],
        [
          14.5,
          40
        ],
        [
          12,
          44
        ],
        [
          21.9,
          67.1
        ],
        [
          25,
          72
        ]
      ],
      "count": 3,
      "interval": 1.8,
      "maxAlive": 3,
      "lifetime": 26.4,
      "speed": 2.3,
      "grenadeInterval": 0,
      "behavior": "advance",
      "note": "标记 1 北坡第一波三人，沿交通沟压到岔口"
    },
    {
      "id": "TrafficFlank",
      "label": "西坡增援（到2再触发）",
      "beat": "03h",
      "endBeat": "04a",
      "triggerId": "Trigger_TrafficFlank",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          5,
          74
        ],
        "size": [
          2.4,
          3
        ]
      },
      "route": [
        [
          5,
          74
        ],
        [
          14,
          77
        ],
        [
          20,
          76.8
        ],
        [
          26,
          76.6
        ],
        [
          28,
          81
        ],
        [
          30,
          86
        ],
        [
          32.5,
          101
        ],
        [
          34,
          117
        ]
      ],
      "reinforceAfterClear": true,
      "count": 6,
      "interval": 2,
      "maxAlive": 3,
      "lifetime": 30,
      "speed": 2.4,
      "grenadeInterval": 10,
      "behavior": "advance",
      "note": "玩家到标记 2 后从西坡下沟三人，首批全部倒下再补三人，沿交通沟追向坡顶"
    },
    {
      "id": "RearPursuit",
      "label": "③ 北坡下沟第二波",
      "beat": "03g",
      "endBeat": "03h",
      "triggerId": "Trigger_RearPursuit",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          20,
          33
        ],
        "size": [
          3,
          3
        ]
      },
      "route": [
        [
          20,
          33
        ],
        [
          17,
          36
        ],
        [
          14.5,
          40
        ],
        [
          12,
          44
        ],
        [
          21.9,
          67.1
        ],
        [
          26,
          76.6
        ],
        [
          30,
          86
        ],
        [
          32.5,
          101
        ],
        [
          34,
          117
        ]
      ],
      "count": 3,
      "interval": 2.5,
      "maxAlive": 3,
      "lifetime": 54,
      "speed": 2.2,
      "behavior": "bounds",
      "note": "关卡调度布设",
      "grenadeInterval": 11
    }
  ],
  "triggers": [
    {
      "id": "Trigger_Rim",
      "label": "③ 北坡下沟第一波",
      "beat": "03g",
      "endBeat": "03g",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          23.5,
          67.2
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Trigger_TrafficFlank",
      "label": "西坡增援（到2再触发）",
      "beat": "03h",
      "endBeat": "04a",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          30,
          86
        ],
        "size": [
          4,
          4
        ]
      }
    },
    {
      "id": "Trigger_RearPursuit",
      "label": "③ 北坡下沟第二波",
      "beat": "03g",
      "endBeat": "03h",
      "mode": "time",
      "delay": 34,
      "area": {
        "shape": "rect",
        "center": [
          23.5,
          67.2
        ],
        "size": [
          6,
          6
        ]
      }
    }
  ]
};
