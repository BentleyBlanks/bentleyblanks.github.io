// 「北沙河单村合并版」分叉段（08–13）绝对时间采样与场面演出（纯函数，零 DOM、零 three）。
// 任意正向/反向拖动时间轴均可确定性还原同一帧人物、桥面、肉盾老乡、燃烟遮盲战车、前领带路与合围状态。

import {
  MERGED_SIGNALS, MERGED_SURFACES, MERGED_DIALOGUE, MERGED_TANK3_KEYS, MERGED_TANK4_KEYS, MERGED_TRACKS,
} from "./Data_LevelFlowMerged.mjs";
import { Clamp, Distance, Lerp, SampleBeatRoute, SampleRoute } from "../FirstLevelEncounter/Script_LevelFlowGeometry.mjs";
import { ResolveScriptedSquadConfig, SampleDeterministicGaze } from "../../Script_FirstLevelSquadSpline.mjs";
import { HashString } from "../../Script_ProceduralGaze.mjs";

const villageEscortCfg = ResolveScriptedSquadConfig("VillageEscortCore");
const ditchEvacueeCfg = ResolveScriptedSquadConfig("WalkingWounded");
const MERGED_TANK3_ROUTE = MERGED_TANK3_KEYS.map(([, , x, z]) => [x, z]);
const MERGED_TANK4_ROUTE = MERGED_TANK4_KEYS.map(([, , x, z]) => [x, z]);

function Actor(id, name, side, kind, p, pose = "stand", extra = {}) {
  return { id, name, side, kind, p: [...p], pose, ...extra };
}

function Track(keys, time, timeline) {
  const points = keys.map(([id, fraction, x, z]) => {
    const beat = timeline.find((entry) => entry.id === id);
    return [beat.start + beat.duration * fraction, x, z];
  });
  if (time <= points[0][0]) return points[0].slice(1);
  for (let index = 1; index < points.length; index++) {
    if (time > points[index][0]) continue;
    const a = points[index - 1], b = points[index];
    const fraction = Clamp((time - a[0]) / Math.max(0.001, b[0] - a[0]), 0, 1);
    return [Lerp(a[1], b[1], fraction), Lerp(a[2], b[2], fraction)];
  }
  return points.at(-1).slice(1);
}

function PlayerAt(time, timeline) {
  const beat = timeline.find((entry) => time < entry.end) ?? timeline.at(-1);
  return SampleBeatRoute(beat, Clamp((time - beat.start) / beat.duration, 0, 1));
}

function BehindPlayer(beat, progress, metres, timeline) {
  let remaining = metres;
  const beatIndex = timeline.indexOf(beat);
  for (let index = beatIndex; index >= 0; index--) {
    const route = timeline[index].p;
    const length = route.slice(1).reduce((total, point, slot) => total + Distance(route[slot], point), 0);
    const travelled = length * (index === beatIndex ? progress : 1);
    if (length > 0 && travelled >= remaining) return SampleRoute(route, (travelled - remaining) / length);
    remaining -= travelled;
    if (timeline[index].id === "11c") return [...route[0]];
  }
  return [...beat.p[0]];
}

function SelectNearestTarget(shooter, candidates, maxRange, filter = null) {
  let best = null;
  let bestDist = maxRange;
  for (const enemy of candidates) {
    if (filter && !filter(enemy)) continue;
    const d = Distance(shooter.p, enemy.p);
    if (d < bestDist) {
      bestDist = d;
      best = enemy;
    }
  }
  return best;
}

const CART_MAIN_STREET = [
  [104, 486], [114, 520], [140, 560], [146, 564], [163, 586],
  [172, 600], [174, 638], [172, 680], [146, 687], [121, 693], [122.3, 719],
];

// 脑洞 1：被日军刺刀顶背、强迫扛门板走在垫沟组最前头的两批本村老乡路线（复用 MergedBoards 由远及近零穿墙通道，走在押送兵正前方）
const SHIELD_CIV_ROUTES = [
  [[96.2, 363.5], [96.8, 386], [97.5, 410], [103.0, 432.5], [108.4, 432.9], [104.2, 434.2], [106.2, 455.5], [100.4, 457.2], [100.4, 466.2]],
  [[95.4, 363.5], [94.8, 386], [91.5, 410], [90.8, 432.5], [93.8, 432.9], [97.4, 434.2], [93.2, 455.5], [98.2, 457.2], [98.2, 466.2]],
];

// 妮儿方案B路线（0 穿墙）：08c 随驴车行至中街口 [140,560] 后半路拐回自家灶屋拿干粮，
// 撞见东翼侧包日军沿中街压来，急撤西巷口 [84,561]，09a 末段顺西巷摸到关帝庙南檐下与出庙顺子恰好碰头
const NIER_CART_SPLIT_RATIO = 83.15 / 293.57;
const NIER_HOME_IN = [
  [140, 560], [131.6, 560], [131.6, 562.8], [131.6, 565.0], [127.5, 565.0], [127.5, 566.2], [127.5, 568.2],
];
const NIER_FLEE_WEST = [
  [127.5, 568.2], [127.5, 566.2], [127.5, 565.0], [131.6, 565.0], [131.6, 562.8], [131.6, 560],
  [118, 558], [104, 559], [84, 561],
];
const NIER_WEST_LANE_UP = [
  [84, 561], [81.5, 558], [81.5, 538],
];
const NIER_TEMPLE_EAVES_CREEP = [
  [81.5, 538], [80.3, 529.6],
];

// 空袭单向冲进田嫂避难洞路线（沿东墙根转入南院门，0 穿墙）
const SHELTER_DASH = [
  [122.3, 719], [121, 722.5], [121, 744], [108, 744], [108, 739.6], [100, 739.6],
];

export function MergedSignals(time, timeline) {
  const signals = ["Stage0105Done", "DugoutCollapsed", "L1TrunkLoaded", "CartDeparted", "L1TrunkTossed", "L1SunkenRoadBlocked"];
  for (const signal of MERGED_SIGNALS) {
    const beat = timeline.find((entry) => entry.id === signal.beat);
    if (beat && time >= beat.start + beat.duration * signal.fraction) signals.push(signal.id);
  }
  return signals;
}

export function MergedSurfaceAt(point, signals = []) {
  const Inside = (bounds) => point[0] >= bounds[0] && point[0] <= bounds[1] && point[1] >= bounds[2] && point[1] <= bounds[3];
  const surface = MERGED_SURFACES.find((entry) => Inside(entry.bounds)
    && !(signals.includes(entry.hideOn) && Inside(entry.brokenBounds || entry.bounds)));
  return surface?.y ?? null;
}

export function MergedActors(beat, time, player, progress, timeline) {
  const Beat = (id) => timeline.find((entry) => entry.id === id);
  const At = (id, fraction = 0) => Beat(id).start + Beat(id).duration * fraction;
  const Follow = (delay) => PlayerAt(Math.max(At("08a"), time - delay), timeline);
  const Lead = (aheadS, maxTime = beat.end - 0.05) => PlayerAt(Math.min(maxTime, time + aheadS), timeline);

  const is08a = beat.id === "08a";
  const is08b = beat.id === "08b";
  const is08c = beat.id === "08c";
  const is08d = beat.id === "08d";
  const is08e = beat.id === "08e";
  const is09a = beat.id === "09a";
  const is09b = beat.id === "09b";
  const is09c = beat.id === "09c";
  const is09d = beat.id === "09d";
  const is10a = beat.id === "10a";
  const is10b = beat.id === "10b";
  const isRearguard = !!beat.rearguard;
  const isAirRaid = !!beat.airRaid;
  const is11a = beat.id === "11a";
  const is11b = beat.id === "11b";
  const is11c = beat.id === "11c";
  const is12b = beat.id === "12b";
  const is13a = beat.id === "13a";
  const is13b = beat.id === "13b";
  const is13c = beat.id === "13c";
  const is13e = beat.id === "13e";
  const isStealthBeat = is09a || is09b || is09c;

  const t08b = At("08b");
  const t08c = At("08c");
  const t08d = At("08d");
  const t08e = At("08e");
  const t09a = At("09a");
  const t09b = At("09b");
  const t10a = At("10a");
  const t10b = At("10b");
  const rearguardBeat = timeline.find((entry) => entry.rearguard);
  const airRaidBeat = timeline.find((entry) => entry.airRaid);
  const tRearguard = rearguardBeat ? rearguardBeat.start : (airRaidBeat ? airRaidBeat.start : At("11a"));
  const tAirRaid = airRaidBeat ? airRaidBeat.start : At("11a");
  const t11a = At("11a");
  const t11c = At("11c");
  const t13aEnd = At("13a", 1);
  const t13b = At("13b");
  const t13cEnd = At("13c", 1);
  const t13d60 = At("13d", 0.6);
  const t13e = At("13e");

  const playerPose = is09c && progress >= 0.45 && progress <= 0.62 ? "melee" : beat.cover ? "kneel" : beat.pose;
  const actors = [Actor("player", "顺子", "player", "person", player, playerPose, { lookAt: beat.lookAt })];

  // 老耿驴车：08a 抵沟口 → 08b 妮儿牵过板桥 → 08c 前 62% 沿主街抢先抵达西南救护所 → 10d 空袭焚毁
  const cartEnd = At("08c", 0.62);
  let cart = [122.3, 719];
  let nextCart = cart;
  if (is08a) {
    const ct = Math.min(time + 1.5, At("08a", 1));
    cart = PlayerAt(ct, timeline);
    nextCart = PlayerAt(Math.min(ct + 0.1, At("08a", 1)), timeline);
  } else if (is08b) {
    const bridgeT = Clamp((progress - 0.35) / 0.65, 0, 1);
    cart = SampleRoute([[99, 468], [99, 471], [99, 476], [104, 486]], bridgeT);
    nextCart = SampleRoute([[99, 468], [99, 471], [99, 476], [104, 486]], Clamp(bridgeT + 0.02, 0, 1));
  } else if (time < cartEnd) {
    const streetT = Clamp((time - t08c) / (cartEnd - t08c), 0, 1);
    cart = SampleRoute(CART_MAIN_STREET, streetT);
    nextCart = SampleRoute(CART_MAIN_STREET, Clamp(streetT + 0.02, 0, 1));
  }
  const heading = Distance(cart, nextCart) > 0.01 ? Math.atan2(nextCart[0] - cart[0], -(nextCart[1] - cart[1])) : Math.PI;
  const burned = airRaidBeat ? time >= airRaidBeat.start + airRaidBeat.duration * 0.25 : false;
  if (!burned) {
    actors.push(Actor("cart", "老耿的车", "civilian", "cart", cart, "stand", { heading }));
    const donkey = is08b && progress < 0.35 ? [99, 468]
      : [cart[0] + Math.sin(heading) * 2.1, cart[1] - Math.cos(heading) * 2.1];
    actors.push(Actor("donkey", "黑子", "civilian", "donkey", donkey, is08b && progress < 0.35 ? "stand" : "walk", { heading }));
  }

  // 冬瓜
  let winter = cart, winterExtra = { parentId: "cart", elevation: 1.05, heading };
  if (time >= cartEnd && time < At("10b", 0.65)) {
    winter = Track(MERGED_TRACKS.winter, time, timeline);
    winterExtra = {};
  }
  if (time >= tAirRaid && time < t11c) {
    winter = isAirRaid ? SampleRoute(SHELTER_DASH, Clamp((progress - 0.2) / 0.8, 0, 1)) : [100, 739.6];
    winterExtra = {};
  }
  if (time >= t11c) {
    const stopped = is12b && progress < 0.55;
    const carryP = is12b ? (stopped ? 0 : (progress - 0.55) / 0.45) : progress;
    winter = BehindPlayer(beat, carryP, 1.5, timeline);
    const front = stopped ? beat.p[0] : player, rear = BehindPlayer(beat, carryP, 2.9, timeline);
    const carryHeading = Math.atan2(front[0] - rear[0], -(front[1] - rear[1]));
    winterExtra = {
      carried: !stopped,
      elevation: stopped ? 0 : 0.75,
      heading: carryHeading,
      status: stopped ? "浅路沟内暂放担架" : "顺子与文财抬行",
    };
    if (time >= t13aEnd && time < t13e) {
      winter = [-90, 881];
      winterExtra = { status: "南岸河堤后，盖着老耿的棉袄" };
    }
  }
  actors.push(Actor("winter", "冬瓜", "friend", "quilt", winter, "wounded", winterExtra));

  // 罗班长、何有田、幺娃：08e 随玩家经中央交通壕抵丁字路口遇伏分兵，随后压上打麦场北口正面吸火
  const carrying = time >= t11c && (beat.pose === "carry" || is13e || (is12b && progress >= 0.55));
  const leader = time < t08b ? Follow(2.8) : is13e ? Follow(3) : Track(MERGED_TRACKS.leader, time, timeline);
  const leaderNext = time < t08b ? Follow(2.7) : Track(MERGED_TRACKS.leader, time + 0.08, timeline);
  const leaderMoving = time >= t08b && Distance(leader, leaderNext) > 0.01;
  const pinningMainStreet = isStealthBeat || (is09d && progress < 0.62) || (is08e && progress >= 0.75);
  const rearguardHolding = is10b || isRearguard || isAirRaid || is11c || beat.stage === "12" || (is11a && progress < 0.35);
  const ditchHolding = is08c || (is08d && progress < 0.72);
  const leaderCovering = ditchHolding || pinningMainStreet || rearguardHolding;

  for (const [index, id, name] of [[0, "luo", "罗班长"], [1, "he", "何有田"], [2, "yao", "幺娃"]]) {
    let p;
    if (time < t08b) {
      p = Follow(2.6 + index * 0.9);
    } else if (is13e) {
      p = Follow(3 + index * 0.7);
    } else if (ditchHolding) {
      p = [113 + index * 2.2, 478];
    } else if (is08e && progress < 0.75) {
      // 全班跟罗班长沿中央交通壕撤入丁字路口（领跑在玩家前方 1.2–2.6s）
      p = Lead(Math.max(0.4, 2.4 - index * 0.7), t09a - 0.1);
    } else if (is08e) {
      // 丁字路口沙包掩体展开
      p = [[109.2, 515.0], [111.0, 516.2], [107.6, 515.8]][index];
    } else if (pinningMainStreet && !leaderMoving) {
      p = [[133.5, 549.5], [135.2, 548.2], [131.8, 547.5]][index];
    } else if (is11b) {
      p = [[103.5, 741.0], [104.8, 741.5], [102.2, 740.2]][index];
    } else if (leaderMoving) {
      p = Track(MERGED_TRACKS.leader, Math.max(t08b, time - index * 0.65), timeline);
    } else if (rearguardHolding && beat.stage === "10") {
      p = [[121, 693], [122.4, 692.2], [119.8, 693.5]][index];
    } else if (rearguardHolding && (is11c || beat.stage === "12")) {
      p = [[121, 755], [122.2, 754], [119.8, 756]][index];
    } else if (time >= t13cEnd && !is13e) {
      p = [[-87, 878], [-85.5, 878.5], [-84, 879]][index];
    } else {
      p = Track(MERGED_TRACKS.leader, Math.max(t08b, time - index * 0.65), timeline);
    }

    const firing = ditchHolding || pinningMainStreet || rearguardHolding || is13a || is13b;
    const stuck = id === "yao" && is13c && progress >= 0.25 && progress < 0.55;
    const status = stuck ? "脚卡枕木缝，班长回身死拽"
      : ditchHolding ? (id === "yao" ? "捷克式压制沟北基准火力" : "沟口指挥控弹阻击")
      : is08e ? "带队钻中央交通壕抵丁字路口，正面顶住主街枪眼"
      : pinningMainStreet ? (id === "yao" ? "捷克式正面死咬老耿家机枪" : id === "he" ? "主街掷手榴弹吸引并震撼敌阵" : "正面牵制掩护顺子西翼绕后")
      : rearguardHolding ? "死守街口断后，挡住村内追兵"
      : is13a ? "摆脱村内追兵，全速奔向铁桥北坎"
      : is13b || is13c ? "借顺子掩护抢渡四孔钢梁桥"
      : "随队行动";
    const mh = leaderMoving ? Math.atan2(leaderNext[0] - leader[0], -(leaderNext[1] - leader[1])) : undefined;
    const g = !firing && !stuck && villageEscortCfg ? SampleDeterministicGaze({
      seed: HashString(`VillageEscortCore:${id}`),
      time,
      tuning: villageEscortCfg.tuning,
      role: index === 0 ? "leader" : id === "yao" ? "mgGunner" : "rifleman",
      moving: leaderMoving || time < t08b || is13e,
      firing: false,
      pose: "walk",
    }) : null;
    actors.push(Actor(id, name, "friend", "person", p, stuck ? "down" : firing ? "shoot" : "walk", {
      heavy: id === "yao",
      firing,
      leadGuide: is08e && index === 0 && progress < 0.75,
      coveringEvacuation: leaderCovering,
      status,
      ...(g ? { ...(mh !== undefined ? { marchHeading: mh } : {}), gazeYaw: g.gazeYaw, gazePitch: g.gazePitch, gazeKind: g.gazeKind, splineProfile: villageEscortCfg.profile } : {}),
    }));
  }

  // 刘文财：08e 末–09c 与 10a 全面改为「真·前领带路人（Lead）」走在玩家前方 3–5m，拐角与红门牌坊处回身招手
  const liuLeading = is09a || is09b || is09c || is10a || (is08e && progress >= 0.72);
  let liu;
  if (carrying || (is12b && progress < 0.55)) {
    liu = BehindPlayer(beat, is12b ? (progress < 0.55 ? 0 : (progress - 0.55) / 0.45) : progress, 2.9, timeline);
  } else if (is11a || is11b) {
    liu = [101, 740.4];
  } else if (time >= t13b && time < t13e) {
    liu = [-88.5, 878];
  } else if (is08e && progress >= 0.72) {
    // 08e 末抢先溜进北街西段墙角招手指向红门关帝庙
    const lt = Clamp((progress - 0.72) / 0.28, 0, 1);
    liu = SampleRoute([[107.0, 514.2], [99.0, 515.6], [94.5, 516.2]], lt);
  } else if (is09a) {
    liu = Lead(3.8, beat.end - 0.05);
  } else if (is09b) {
    liu = Lead(2.2, beat.end - 0.05);
  } else if (is09c) {
    liu = Lead(3.2, beat.end - 0.05);
  } else if (is10a) {
    liu = Lead(3.0, beat.end - 0.05);
  } else if (isRearguard) {
    liu = progress < 0.08
      ? SampleRoute([[121, 722.5], [121, 706], [119.5, 697.5]], progress / 0.08)
      : progress <= 0.90
        ? [119.5, 697.5]
        : SampleRoute([[119.5, 697.5], [121, 706], [121, 722.5]], (progress - 0.90) / 0.10);
  } else {
    liu = Follow(0.95);
  }
  actors.push(Actor("liu", "刘文财", "friend", "person", liu,
    carrying ? "carry" : isRearguard ? "kneel" : beat.cover ? "shoot" : isStealthBeat || is08e ? "crouch" : "walk",
    {
      firing: beat.cover === true || is09d || isRearguard,
      leadGuide: liuLeading,
      status: isRearguard ? "卡住北口土坎接过八九式掷弹筒待命校射" : liuLeading ? "走在前方领路，转角与门洞回身招手" : undefined,
    }));

  // 老耿
  let gengP;
  if (is08a) gengP = PlayerAt(Math.min(time + 0.8, At("08a", 1)), timeline);
  else if (is08b) {
    const t = Clamp((progress - 0.35) / 0.65, 0, 1);
    gengP = SampleRoute([[99, 468], [99, 471], [99, 476], [104, 486]], Clamp(t - 0.08, 0, 1));
  } else if (time < cartEnd) {
    const t = Clamp((time - t08c) / (cartEnd - t08c), 0, 1);
    gengP = SampleRoute(CART_MAIN_STREET, Clamp(t - 0.02, 0, 1));
  } else if (time < t10b) {
    gengP = [104, 716];
  } else if (is10b) {
    gengP = [121.2, 721];
  } else if (isRearguard) {
    gengP = progress < 0.08
      ? SampleRoute([[121.2, 721], [120.5, 704.0]], progress / 0.08)
      : progress <= 0.90
        ? [120.5, 704.0]
        : SampleRoute([[120.5, 704.0], [121.2, 721]], (progress - 0.90) / 0.10);
  } else if (isAirRaid) {
    gengP = SampleRoute(SHELTER_DASH, Clamp(progress / 0.82, 0, 1));
  } else if (time < t11c) {
    gengP = [99.2, 740.5];
  } else {
    gengP = time >= t13aEnd && !is13e ? [-93, 886] : Follow(3.2);
  }
  actors.push(Actor("geng", "老耿", "civilian", "person", gengP,
    (beat.stage === "11" && !is11c) || (time >= t13aEnd && !is13e) ? "kneel" : isRearguard ? "crouch" : "walk"));

  // 妮儿（方案B）：08c 拐进老耿家灶屋拿干粮遇东翼鬼子撤西巷 → 09a 末摸到关帝庙南檐下 → 09b 捂嘴与咬手 → 09c 随行进邻院钻洞开便门
  const nierSplitTime = t08c + (cartEnd - t08c) * NIER_CART_SPLIT_RATIO;
  const nierKitchenArrive = t08c + 20;
  const nierFleeStart = t08c + 29;
  const nierWestArrive = t08c + 52;
  const nierCreepStart = t09a + 18;
  const nierBendArrive = t09a + 27.5;
  const nierMeetTime = t09a + 32.5;
  const nierFollowHandover = t09b + 4.5;
  let nierP;
  let nierPoseOverride = null;
  let nierStatus;
  if (is08a) nierP = PlayerAt(Math.min(time + 2.0, At("08a", 1)), timeline);
  else if (is08b) {
    const t = Clamp((progress - 0.35) / 0.65, 0, 1);
    nierP = SampleRoute([[99, 468], [99, 471], [99, 476], [104, 486]], Clamp(t + 0.08, 0, 1));
  } else if (time < nierSplitTime) {
    const t = Clamp((time - t08c) / Math.max(0.1, cartEnd - t08c), 0, NIER_CART_SPLIT_RATIO);
    nierP = SampleRoute(CART_MAIN_STREET, t);
  } else if (time < nierKitchenArrive) {
    nierP = SampleRoute(NIER_HOME_IN, Clamp((time - nierSplitTime) / (nierKitchenArrive - nierSplitTime), 0, 1));
    nierStatus = "半路拐回中街自家灶屋拿干粮";
  } else if (time < nierFleeStart) {
    nierP = [127.5, 568.2];
    nierPoseOverride = "kneel";
    nierStatus = "在灶屋收拾干粮包袱";
  } else if (time < nierWestArrive) {
    nierP = SampleRoute(NIER_FLEE_WEST, Clamp((time - nierFleeStart) / (nierWestArrive - nierFleeStart), 0, 1));
    nierStatus = "见东翼鬼子冲进中街，急撤往西巷躲避";
  } else if (time < nierCreepStart) {
    nierP = [84, 561];
    nierPoseOverride = "crouch";
    nierStatus = "被封街机枪堵在西巷口，贴墙躲避";
  } else if (time < nierBendArrive) {
    nierP = SampleRoute(NIER_WEST_LANE_UP, Clamp((time - nierCreepStart) / (nierBendArrive - nierCreepStart), 0, 1));
    nierPoseOverride = "crouch";
    nierStatus = "沿西巷摸向熟悉的关帝庙，寻隙回家";
  } else if (time < nierMeetTime) {
    nierP = SampleRoute(NIER_TEMPLE_EAVES_CREEP, Clamp((time - nierBendArrive) / (nierMeetTime - nierBendArrive), 0, 1));
    nierPoseOverride = "crouch";
    nierStatus = "贴关帝庙南檐摸近，寻隙回中街";
  } else if (time < nierFollowHandover) {
    nierP = [80.3, 529.6];
    nierPoseOverride = "crouch";
    nierStatus = "庙南檐下撞见出庙的顺子，被一把捂住嘴";
  } else if (is09b) {
    nierP = SampleRoute([[80.3, 529.6], [81.2, 535.2]], Clamp((time - (t09b + 16.0)) / 10, 0, 1));
    nierStatus = progress > 0.68
      ? "听不见喊话，误以为顺子拦着不让回家，狠咬手背"
      : "拐回家拿干粮撞见东翼鬼子，被堵在西巷";
  } else if (is09c) {
    nierP = progress < 0.85
      ? SampleRoute([[81.2, 535.2], [81.5, 561.0], [104.0, 559.0], [118.0, 558.0], [119.1, 562.8], [122.5, 564.8], [124.2, 564.8]], Clamp(progress / 0.85, 0, 1))
      : SampleRoute([[124.2, 564.8], [125.6, 564.8]], Clamp((progress - 0.85) / 0.15, 0, 1));
    if (progress >= 0.85) nierStatus = "主动钻狗洞进老耿家后院拔开夹壁便门";
  } else if (time < t10a) {
    nierP = Follow(1.4);
    if (is09d && progress >= 0.5) nierStatus = "灶屋清敌后抢回干粮包袱";
  } else if (is10a) {
    nierP = Follow(2.2);
  } else if (is10b || isRearguard) {
    nierP = [120.5, 722];
  } else if (isAirRaid) {
    nierP = SampleRoute(SHELTER_DASH, Clamp(progress / 0.72, 0, 1));
  } else if (time < t11c) {
    nierP = [100.6, 740.5];
  } else {
    nierP = time >= t13aEnd && !is13e ? [-91, 886] : Follow(4.5);
  }
  actors.push(Actor("nier", "妮儿", "civilian", "child", nierP,
    nierPoseOverride || (is09b || is09c ? "crouch"
      : (beat.stage === "11" && !is11c) || (time >= t13aEnd && !is13e) ? "kneel" : "walk"),
    { status: nierStatus }));

  // 脑洞 1：08c 被日军刺刀顶背、强迫扛门板走在垫沟组前头当肉盾的两名本村老乡
  if (is08c) {
    for (let idx = 0; idx < SHIELD_CIV_ROUTES.length; idx++) {
      const start = t08c + idx * 0.5;
      if (time < start) continue;
      const frac = Clamp((time - start) / 42.0, 0, 1);
      const p = SampleRoute(SHIELD_CIV_ROUTES[idx], frac);
      const freed = progress >= 0.82;
      actors.push(Actor(
        `shieldCiv${idx}`,
        `被逼扛门板的老乡 ${idx + 1}`,
        "civilian",
        "person",
        p,
        freed ? "crouch" : "carry",
        {
          heading: Math.PI,
          shieldOf: `MergedBoards_${idx}`,
          carryBoard: !freed,
          status: freed ? "押送鬼子被打掉后伏低躲避" : "被日军刺刀顶背强迫扛门板垫沟当肉盾",
        },
      ));
    }
  }

  // 08e 丁字路口当面被老耿家机枪扫倒在零掩体主街的两名二营散兵（视觉宣告主街是死亡直道）
  if (time >= t08e && time < t10a) {
    const scoutsDown = !is08e || progress >= 0.34;
    const s1 = is08e && !scoutsDown ? SampleRoute([[112, 521], [116, 528]], Clamp(progress / 0.34, 0, 1)) : [116, 528];
    const s2 = is08e && !scoutsDown ? SampleRoute([[115, 525], [120, 535]], Clamp(progress / 0.34, 0, 1)) : [120, 535];
    actors.push(
      Actor("bn2_mainScout1", "主街倒地散兵甲", "friend", "person", s1, scoutsDown ? "dead" : "run",
        { status: scoutsDown ? "强冲零掩体主街被老耿家机枪扫倒" : "冲向主街南段" }),
      Actor("bn2_mainScout2", "主街倒地散兵乙", "friend", "person", s2, scoutsDown ? "dead" : "run",
        { status: scoutsDown ? "强冲零掩体主街被老耿家机枪扫倒" : "冲向主街南段" }),
    );
  }

  // 救护所与田嫂、二丫
  if (time >= cartEnd) {
    let tian = is10a ? [113, 719.6]
      : (is10b || isRearguard) ? [109, 743.5]
      : isAirRaid ? SampleRoute([[109, 743.5], [108, 739.6], [101, 739.6]], Clamp(progress / 0.7, 0, 1))
      : [101, 739.6];
    if (time >= t11c) tian = time >= t13aEnd && !is13e ? [-94, 886] : Follow(5.5);
    actors.push(Actor("tian", "田嫂", "civilian", "person", tian,
      (beat.stage === "11" && !is11c) || (time >= t13aEnd && !is13e) ? "kneel" : "stand"));

    let girl = [114, 744];
    if (isAirRaid && progress >= 0.45) girl = [player[0], player[1]];
    if (time >= t11a) girl = [100.7, 740.1];
    if (time >= t11c) girl = tian;
    const eryaShelteringSouth = time >= t13aEnd && !is13e;
    actors.push(Actor("erya", "二丫", "civilian", "child", girl,
      eryaShelteringSouth ? "kneel" : time >= t11c ? "carry" : "kneel",
      { elevation: !eryaShelteringSouth && time >= t11c ? 0.8 : 0 }));

    const medicDead = airRaidBeat ? time >= airRaidBeat.start + airRaidBeat.duration * 0.35 : false;
    const medic = is10a ? [102, 715] : [105, 720];
    if (time < t11c) {
      actors.push(Actor("medic", "军医", "friend", "person", medic, medicDead ? "dead" : "kneel",
        { status: medicDead ? "扑回救护所挡伤号时被日机回马枪扫倒" : "抢救腹部重伤员" }));
      actors.push(Actor("orderly", "后送卫生兵", "friend", "person", [104, 717], "kneel"));
    }
    if (time >= t10a && time < tRearguard) {
      actors.push(Actor("batman", "营部勤务兵", "friend", "person", [123.5, 722.5], is10b ? "melee" : "stand"));
    }
    if (time < t11c) {
      for (let index = 0; index < 12; index++) {
        const p = [93.3 + (index % 4) * 3.3, 708.5 + Math.floor(index / 4) * 3.1];
        actors.push(Actor(`aidPatient${index}`, `救护所伤号 ${index + 1}`, "friend", "quilt", p,
          index === 11 && medicDead ? "dead" : "wounded"));
      }
    }
  }

  // 七二七团二营环形守备兵力与扛门板本村汉子
  if (time < t10a || is11b) {
    actors.push(Actor("sentry", "二营哨兵", "friend", "person", [101.8, 475.6], "stand"));
    actors.push(Actor("battalion", "二营连长", "friend", "person", is11b ? [105.5, 742] : [104, 478], "stand"));
    if (time < t09a) {
      actors.push(Actor("militiaHelper", "扛门板的本村汉子", "civilian", "person",
        is08d ? [100.2, 476.2] : [108, 480], is08d ? "carry" : "walk",
        { status: "主动协助二营拆门板守沟口" }));
    }
  }
  if (time < t11c) {
    const eastBreached = time >= At("08c", 0.45);
    const northUnderFire = is08c || is08d;
    actors.push(
      Actor("bn2_mgWest", "二营西翼机枪组", "friend", "person", [36.0, 482.5], northUnderFire ? "shoot" : "kneel", { heavy: true, status: "沿防战车壕西段交叉侧射" }),
      Actor("bn2_west1", "二营北西壕兵", "friend", "person", [64.0, 485.4], northUnderFire ? "shoot" : "kneel"),
      Actor("bn2_westFlank", "二营西翼守兵", "friend", "person", [40.5, 526.0], "kneel", { status: "守西翼折回战壕防铁路侧包" }),
      Actor("bn2_mgEast", "二营东翼机枪组", "friend", "person", [183.5, 474.2], northUnderFire ? "shoot" : "kneel", { heavy: true, status: "沿防战车壕东段交叉侧射" }),
      Actor("bn2_east1", "二营北东壕兵", "friend", "person", [142.0, 478.2], northUnderFire ? "shoot" : "kneel"),
      Actor("bn2_towerObs", "二营炮楼警戒哨", "friend", "person", [217.5, 496.5], "kneel", { status: "东北角炮楼监视麦田" }),
      Actor("bn2_eastFlank1", "二营东翼守兵", "friend", "person", [223.8, 526.0], eastBreached ? "shoot" : "kneel", { status: "守东翼折回战壕" }),
      Actor("bn2_eastFlankFallen", "二营东翼中街哨", "friend", "person", [221.8, 565.5], eastBreached ? "dead" : "kneel",
        { status: eastBreached ? "遭日军东翼侧包尖兵突破阵亡" : "守中街东口未合拢缺口" }),
      Actor("bn2_reserve1", "二营村心预备班长", "friend", "person", [156.0, 522.0], "kneel", { status: "二线预备队待命堵口" }),
      Actor("bn2_reserve2", "二营村心预备兵", "friend", "person", [166.0, 594.0], "kneel"),
      Actor("bn2_seGuard", "二营东南桥头警戒", "friend", "person", [212.0, 718.0], "kneel", { status: "监视已炸断的官道桥" }),
    );
  }

  // 过板桥的老乡与散兵
  if (is08c || is08d) {
    const evacRoute = [[102.5, 434], [101, 452], [99, 466], [99, 476], [103.5, 486]];
    for (let index = 0; index < 5; index++) {
      const start = t08c + index * 4.0;
      const frac = Clamp((time - start) / 22, 0, 1);
      const p = SampleRoute(evacRoute, frac);
      const pNext = SampleRoute(evacRoute, Clamp(frac + 0.02, 0, 1));
      const mh = Distance(p, pNext) > 0.005 ? Math.atan2(pNext[0] - p[0], -(pNext[1] - p[1])) : Math.PI;
      const g = ditchEvacueeCfg ? SampleDeterministicGaze({
        seed: HashString(`DitchEvacuee:${index}`), time, tuning: ditchEvacueeCfg.tuning, role: "rifleman", moving: frac > 0 && frac < 1, firing: false, pose: "run",
      }) : null;
      actors.push(Actor(`ditchEvacuee${index}`, `过板桥的老乡与散兵 ${index + 1}`, index % 2 ? "friend" : "civilian", "person", p, "run",
        g ? { marchHeading: mh, gazeYaw: g.gazeYaw, gazePitch: g.gazePitch, gazeKind: g.gazeKind, splineProfile: ditchEvacueeCfg.profile } : {}));
    }
  }

  // 九四式轻装甲车：08a 起在凹路弯道深处（地形全遮挡，距板桥 ~180 m）由远及近轰鸣追击，
  // 08c 抵沟北受阻 → 08d 撤桥燃杂木浓烟遮盲（smokeBlinded: true）→ 08e 倒车退离沟沿至 z=456
  if (time >= At(MERGED_TANK3_KEYS[0][0], MERGED_TANK3_KEYS[0][1]) && time < t10a) {
    const tank = Track(MERGED_TANK3_KEYS, time, timeline);
    const ahead = Track(MERGED_TANK3_KEYS, time + 0.2, timeline);
    const moving = Distance(tank, ahead) > 0.01;
    const smokeBlinded = time >= At("08d", 0.72);
    const heading = moving && !smokeBlinded ? Math.atan2(ahead[0] - tank[0], -(ahead[1] - tank[1])) : Math.PI;
    const turret = moving && !smokeBlinded ? heading : Math.atan2(108 - tank[0], -(478 - tank[1]));
    actors.push(Actor("tank3", "九四式 · 沟北受阻车", "enemy", "tank", tank, "stand", {
      surface: "ground",
      heading,
      turret,
      smokeBlinded,
      route: MERGED_TANK3_ROUTE,
      status: smokeBlinded
        ? "被沟南燃起的枣树枝浓烟遮盲，倒车退离沟沿"
        : moving ? (tank[1] < 368 ? "沿凹路轰鸣追近" : "离开官道碾过铁丝网") : "被防战车壕挡在沟北交叉扫射",
    }));
  }

  // 10c 突破入村的九四式轻装甲车（tank4）：自东主街实墙后驶入南中街逼近救护所北口；点燃柴草火障后烟盲倒车受阻
  if (isRearguard) {
    const tank4 = Track(MERGED_TANK4_KEYS, time, timeline);
    const ahead4 = Track(MERGED_TANK4_KEYS, time + 0.25, timeline);
    const moving4 = Distance(tank4, ahead4) > 0.01;
    const smokeBlinded4 = progress >= 0.52;
    const heading4 = moving4 && !smokeBlinded4
      ? Math.atan2(ahead4[0] - tank4[0], -(ahead4[1] - tank4[1]))
      : -Math.PI * 0.5;
    const turret4 = Math.atan2(121 - tank4[0], -(693 - tank4[1]));
    actors.push(Actor("tank4", "九四式 · 南中街突破车", "enemy", "tank", tank4, "stand", {
      surface: "ground",
      heading: heading4,
      turret: turret4,
      smokeBlinded: smokeBlinded4,
      route: MERGED_TANK4_ROUTE,
      status: smokeBlinded4
        ? "被救护所北口火障浓烟熏盲，倒车退离街口"
        : "碾进南中街逼近救护所北口，步枪子弹跳弹",
    }));
  }

  if (beat.stage === "13") {
    actors.push(
      Actor("officer", "三营军官", "friend", "person", [-88, 880], "kneel"),
      Actor("engineer", "工兵", "friend", "person", [-83, 875], time < t13d60 ? "kneel" : "run"),
      Actor("bn3_mgEast", "三营东翼机枪组", "friend", "person", [-69.2, 878.0], is13c ? "shoot" : "kneel", { heavy: true, status: "南岸东翼交叉火力掩护铁桥" }),
      Actor("bn3_rifle1", "三营桥头守兵", "friend", "person", [-74.5, 879.0], "kneel"),
      Actor("bn3_rifle2", "三营南坡收容哨", "friend", "person", [-59.5, 886.0], "kneel"),
    );
  }
  return actors;
}

export function ApplyMergedSurfaces(actors, time, timeline) {
  const signals = MergedSignals(time, timeline);
  for (const actor of actors) {
    const surface = MergedSurfaceAt(actor.p, signals);
    if (surface !== null) actor.surfaceY = surface;
    if (signals.includes("BridgeBlown") && actor.side === "enemy"
      && actor.p[0] > -82 && actor.p[0] < -78 && actor.p[1] > 828 && actor.p[1] < 850) {
      actor.pose = "dead";
    }
  }
}

export function MergedDialogue(beat, time, actors) {
  const specs = MERGED_DIALOGUE[beat.id] || [];
  const local = time - beat.start;
  return specs
    .filter((entry) => local >= entry.at && local <= entry.at + entry.duration)
    .map((entry) => {
      const speaker = actors.find((a) => a.id === entry.actor);
      if (!speaker || speaker.pose === "dead") return null;
      return { actorId: speaker.id, speaker: speaker.name, text: entry.text, p: [...speaker.p] };
    })
    .filter(Boolean);
}

export function MergedEffects(beat, time, progress, actors, timeline) {
  if (Number(beat.stage) < 8) return [];
  const effects = [];
  const Beat = (id) => timeline.find((entry) => entry.id === id);
  const enemies = actors.filter((actor) => actor.side === "enemy" && actor.pose !== "dead" && actor.kind !== "tank");

  const EmitFriendlyFire = (ids, maxRange, filter = null) => {
    for (const id of ids) {
      const shooter = actors.find((entry) => entry.id === id);
      if (!shooter || shooter.pose === "dead") continue;
      const target = SelectNearestTarget(shooter, enemies, maxRange, filter);
      if (!target) continue;
      effects.push({
        kind: "fire", a: shooter.p, b: target.p, side: shooter.side,
        sourceId: shooter.id, targetId: target.id, heavy: shooter.heavy,
        phase: (time * 3.1 + id.length) % 1,
      });
    }
  };

  const id = beat.id;
  if (id === "08c") {
    EmitFriendlyFire(["player", "liu", "luo", "he", "yao", "bn2_mgWest", "bn2_west1", "bn2_mgEast", "bn2_east1"], 85, (e) => e.p[1] < 475);
    EmitFriendlyFire(["bn2_eastFlank1"], 65, (e) => e.p[0] > 195 && e.p[1] > 540);
  } else if (id === "08e") {
    // 08e 丁字路口遇伏：老耿家窄枪眼持续朝零掩体主街横扫（打倒两名散兵并封死主街）
    effects.push({ kind: "fire", a: [131.6, 573.1], b: [116.0, 528.0], side: "enemy", heavy: true, phase: (time * 5.6) % 1 });
    effects.push({ kind: "fire", a: [141.0, 564.0], b: [118.0, 533.0], side: "enemy", heavy: false, phase: (time * 4.5 + 0.3) % 1 });
    if (progress >= 0.72) EmitFriendlyFire(["luo", "he", "yao"], 65, (e) => ["MergedHouseGun", "MergedMainStFlank"].includes(e.groupId) && e.p[0] < 150);
  } else if (id === "09a" || id === "09b" || id === "09c") {
    EmitFriendlyFire(["luo", "he", "yao"], 42, (e) => ["MergedHouseGun", "MergedMainStFlank"].includes(e.groupId) && e.p[0] < 150);
  } else if (id === "09d") {
    EmitFriendlyFire(["player", "liu"], 28, (e) => e.p[0] >= 124 && e.p[0] <= 150 && e.p[1] >= 560 && e.p[1] <= 579);
    if (progress < 0.75) {
      EmitFriendlyFire(["luo", "he", "yao"], 42, (e) => ["MergedHouseGun", "MergedMainStFlank", "MergedWestSearch"].includes(e.groupId) && e.p[0] < 155);
    }
  } else if (beat.rearguard) {
    EmitFriendlyFire(["player", "liu", "luo", "he", "yao"], 75, (e) => e.p[1] >= 640 && e.p[1] <= 705);
  } else if (id === "12b") {
    EmitFriendlyFire(["player", "liu"], 78, (e) => e.groupId === "MergedRailAmbush");
  } else if (id === "13b" || id === "13c" || id === "13d") {
    EmitFriendlyFire(["player", "liu", "bn3_mgEast", "bn3_rifle1"], 115, (e) => e.p[0] < -55);
  }

  // 九四式在烟盲前扫射沟南战壕；08d 燃起沟南枣树枝后喷出浓烟屏障遮盲战车
  const tank = actors.find((actor) => actor.id === "tank3");
  if ((id === "08c" || id === "08d") && tank && !tank.smokeBlinded) {
    effects.push({ kind: "fire", a: tank.p, b: [108, 478], side: "enemy", heavy: true, phase: (time * 6) % 1 });
  }
  if (tank?.smokeBlinded && (id === "08d" || id === "08e" || id === "09a")) {
    effects.push(
      { kind: "smokeScreen", id: "DitchSmokeW", p: [111.5, 474.6] },
      { kind: "smokeScreen", id: "DitchSmokeE", p: [116.0, 474.6] },
    );
  }
  // 10c 突破车 tank4：驶入南中街后压制北口，火障点起后烟盲停火并在北口留烟幕（延续至空袭段）
  const tank4 = actors.find((actor) => actor.id === "tank4");
  if (beat.rearguard && tank4 && !tank4.smokeBlinded && tank4.p[1] >= 675) {
    effects.push({ kind: "fire", a: tank4.p, b: [121, 693], side: "enemy", heavy: true, phase: (time * 6) % 1 });
  }
  if ((beat.rearguard && tank4?.smokeBlinded) || beat.airRaid) {
    effects.push({ kind: "smokeScreen", id: "RearguardFireW", p: [131.0, 688.5] });
  }

  // 罗班长与何有田在主街投掷手榴弹：09b 调走两路搜兵、09d 正面震撼老耿家窗口
  const EmitLuoGrenade = (beatId, localAt, targetPoint) => {
    const b = Beat(beatId);
    if (!b) return;
    const age = time - (b.start + localAt);
    if (age < 0 || age > 4.2) return;
    const he = actors.find((a) => a.id === "he") || actors.find((a) => a.id === "luo");
    if (!he) return;
    if (age < 2.2) effects.push({ kind: "grenade", a: he.p, b: targetPoint, phase: age / 2.2, side: "friend" });
    else effects.push({ kind: "blast", p: targetPoint, age: age - 2.2, side: "friend" });
  };
  EmitLuoGrenade("09b", 5.5, [132.5, 567.0]);
  EmitLuoGrenade("09b", 7.8, [130.5, 569.0]);
  EmitLuoGrenade("09d", 0.5, [131.6, 571.2]);
  EmitLuoGrenade("09d", 13.5, [132.4, 571.5]);

  // 10d 空袭：先低空兜圈看清白布担架（前 5.2s 无爆点），随后蓄意俯冲打翻驴车 + 回马枪二次收割扫射
  if (beat.airRaid) {
    const local = time - beat.start;
    const target = [108, 722];
    if (local < 5.2) {
      // 第一圈低空侦察掠过，不开火
      effects.push({ kind: "plane", p: [target[0] + 135 - local * 26, target[1] - 4], elevation: 32 });
    } else {
      const cycle = (local - 5.2) % 15;
      for (let index = 0; index < 3; index++) {
        effects.push({ kind: "plane", p: [target[0] + 165 - cycle * 22, target[1] + index * 11], elevation: 38 + index * 6 });
      }
      if (cycle > 3.5 && cycle < 10.5) {
        effects.push({ kind: "blast", p: [target[0] + 22 - (cycle - 3.5) * 6.5, target[1]], age: cycle % 0.55 });
      }
    }
  }
  if (id === "08d" && progress >= 0.85) effects.push({ kind: "blast", p: [257, 778], age: (progress - 0.85) * beat.duration });
  if (id === "13d" && progress >= 0.6) {
    for (const z of [833.5, 844.5]) effects.push({ kind: "blast", p: [-80, z], age: (progress - 0.6) * beat.duration });
  }
  return effects;
}
