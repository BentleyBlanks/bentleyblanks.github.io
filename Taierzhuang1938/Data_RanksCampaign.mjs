// Shared labels/animation keys for the six Return to Ranks entries.
export const RANKS_UI = {
  enter:"进入",loading:"准备中",title:"归队　·　滕县保卫战",
  voiceVersions:{
    "0105.LastTwoRun.01":"a7e976ae","0107.PitOrder.04":"5a8eec7c",
    "0107.NorthRim.04":"59fd694e","0107.LitterHit.01":"55dea6d7",
    "0610.GullyEmptyAsk.01":"32fab367","0610.LuoDriveOn.01":"6416ea15",
    "1218.AidWater.01":"f21a50d4","1218.DoorSill.02":"ff505b32",
  },
  // Dialogue clips have different room tone and projection. Keep the quiet
  // speech below the shouted calls while leaving headroom on the voice bus.
  voiceTrimDb:{"0107.PitOrder.04":-2,"0107.LitterHit.01":-1,"1218.DoorSill.02":6,"1218.AidWater.01":17},
  schema:"tengxian-ranks/1",home:"关卡目录",next:"继续",credits:"回到目录",source:"张宣武《台儿庄会战的前奏》",
  page:"页",player:"顺子", civilian:"乡亲", hold:"按住 F", wait:"等一下",crouch:"按 C 蹲下",
  loads:{
    sack:["ammoCrate","粮袋","marketRiceSack01",.63],
    salt:["ammoCrate","盐包","marketRiceSack01",.64],
    partner:["wounded","冬瓜",null,0],water:["medBox","水","dugoutAidWickerBasket",.38],
    cloth:["medBox","布卷","wardBandageRoll",.26],board:["stretcher","门板",null,0],
  },
  names:{player:"顺子",partner:"冬瓜",clerk:"电话兵",porter:"搬运兵",old:"老乡",villager:"乡亲",young:"乡亲",local:"乡亲",other:"乡亲",runner:"川军士兵",helper:"接应兵",help:"川军士兵",passenger:"伤员"},
  casts:{player:"shunzi",partner:"comrade",clerk:"liuwencai",porter:"heyoutian",old:"geng",villager:"tiansao",young:"nier",runner:"yaowa",help:"luo",helper:"luo",local:"geng",other:"shunzi",passenger:"heyoutian"},
  preload:["VilNraCarryOnBack","VilRideOnBack","PvCrouchGripLitter","PvKneelDig","DuckBlast","PvLegHitKneelClutch","CareMedicBandage","PvStandPointL","WoundedSupineIdle","VilPanicRun","PvSitRestRifle","PvSitOfferArm","PvStandBeckonL"],
};
