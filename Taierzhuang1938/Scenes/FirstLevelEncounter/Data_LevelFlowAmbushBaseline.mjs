export const FLOW_PREVIOUS_AMBUSH = {"revision":"2026-11-13-pit-retreat-1","groups":[{"id":"TankEscort","label":"头车护卫","beat":"03h","endBeat":"06e","triggerId":"Trigger_TankEscort","enabled":true,"side":"enemy","target":"player","area":{"shape":"rect","center":[113,72],"size":[7,34]},"route":[[113,72],[110,114],[108,150],[106,182],[103,212],[101,240],[101,269]],"count":5,"interval":2.2,"maxAlive":5,"lifetime":400,"speed":1.7,"grenadeInterval":12,"behavior":"escort","note":"头车四至五人，演示取五人","tankId":"tank1","spawnOffsets":[[-1.6,-2],[-1.9,-5.5],[-1.6,-9],[-1.9,-12.5],[-1.6,-16]],"memberPlans":[{"delay":0,"route":[[108.4,112],[106.4,148],[104.4,180],[101.4,210],[99.4,238],[99.4,267]]},{"delay":0.6,"route":[[108.1,108.5],[106.1,144.5],[104.1,176.5],[101.1,206.5],[99.1,234.5],[99.1,263.5]]},{"delay":1.2,"route":[[108.4,105],[106.4,141],[104.4,173],[101.4,203],[99.4,231],[99.4,260]]},{"delay":1.8,"route":[[108.1,101.5],[106.1,137.5],[104.1,169.5],[101.1,199.5],[99.1,227.5],[99.1,256.5]]},{"delay":2.4,"route":[[108.4,98],[106.4,134],[104.4,166],[101.4,196],[99.4,224],[99.4,253]]}]},{"id":"TankRearScreen","label":"后车行军护卫","beat":"03h","endBeat":"06f","triggerId":"Trigger_TankEscort","enabled":true,"side":"enemy","target":"player","area":{"shape":"rect","center":[116,56],"size":[7,27]},"route":[[116,56],[112,98],[110,134],[108,166],[105,196],[103,218],[101,249]],"count":4,"interval":2,"maxAlive":4,"lifetime":470,"speed":1.7,"behavior":"escort","note":"关卡调度布设","tankId":"tank2","grenadeInterval":14,"spawnOffsets":[[2.2,-2],[2.7,-5.5],[2.2,-9],[2.7,-12.5]],"memberPlans":[{"delay":0.4,"route":[[114.2,96],[112.2,132],[110.2,164],[107.2,194],[105.2,216],[103.2,247]]},{"delay":1,"route":[[114.7,92.5],[112.7,128.5],[110.7,160.5],[107.7,190.5],[105.7,212.5],[103.7,243.5]]},{"delay":1.6,"route":[[114.2,89],[112.2,125],[110.2,157],[107.2,187],[105.2,209],[103.2,240]]},{"delay":2.2,"route":[[114.7,85.5],[112.7,121.5],[110.7,153.5],[107.7,183.5],[105.7,205.5],[103.7,236.5]]}]},{"id":"LaneGround","label":"凹路西坎阻击","beat":"03a","endBeat":"06h","triggerId":"Trigger_LaneGround","enabled":true,"side":"friend","target":"enemy","area":{"shape":"rect","center":[72,190],"size":[3,3]},"route":[[72,190]],"count":3,"interval":2,"maxAlive":3,"lifetime":800,"speed":2.2,"behavior":"guard","note":"关卡调度布设","weapon":"rifle"},{"id":"BendGround","label":"弯口接应","beat":"03a","endBeat":"06h","triggerId":"Trigger_BendGround","enabled":true,"side":"friend","target":"enemy","area":{"shape":"rect","center":[80,279],"size":[3,3]},"route":[[80,279]],"count":2,"interval":2,"maxAlive":2,"lifetime":800,"speed":2.2,"behavior":"guard","note":"关卡调度布设","weapon":"machineGun"}],"triggers":[{"id":"Trigger_TankEscort","label":"头车护卫","beat":"03h","endBeat":"06e","mode":"area","delay":0,"area":{"shape":"rect","center":[32.5,101],"size":[8,8]}},{"id":"Trigger_LaneGround","label":"凹路西坎阻击","beat":"03a","endBeat":"06h","mode":"time","delay":0,"area":{"shape":"rect","center":[61,64.6],"size":[6,6]}},{"id":"Trigger_BendGround","label":"弯口接应","beat":"03a","endBeat":"06h","mode":"time","delay":0,"area":{"shape":"rect","center":[61,64.6],"size":[6,6]}}]};
export const FLOW_PREVIOUS_FRONT_DEFENSE = {"revision":"2026-11-14-bend-ambush-1","groups":[{"id":"Rim","label":"③ 追着幺娃来的日军","beat":"03d","endBeat":"03g","triggerId":"Trigger_Rim","enabled":true,"side":"enemy","target":"player","area":{"shape":"rect","center":[-8,-20],"size":[2.4,3]},"route":[[-8,-20],[2,-20],[2,-10],[0,-7],[0,11],[13,21],[17,36],[14.5,40],[12,44],[16,53],[21.9,67.1]],"standoffMetres":16,"count":3,"interval":2,"maxAlive":3,"lifetime":82,"speed":1.7,"grenadeInterval":0,"behavior":"advance","note":"从机枪坑北侧土墙后跟进，经北坡进入交通沟，在北沟沙包处停步压制，保持十六米交战距离"},{"id":"TrafficFlank","label":"西坡土墙后追兵","beat":"03h","endBeat":"04a","triggerId":"Trigger_TrafficFlank","enabled":true,"side":"enemy","target":"player","area":{"shape":"rect","center":[-2,70],"size":[3,5]},"route":[[-2,70],[8,68],[14,68],[14,77],[20,76.8],[26,76.6],[28,81],[30,86],[32.5,101],[34,117]],"reinforceAfterClear":true,"standoffMetres":16,"count":6,"interval":2,"maxAlive":3,"lifetime":30,"speed":3.4,"grenadeInterval":10,"behavior":"advance","note":"玩家到标记 2 后，西坡两批各三人从土墙后绕行进入，逐段追击并保持十六米射击距离"},{"id":"RearPursuit","label":"③ 北坡下沟第二波","beat":"03g","endBeat":"03h","triggerId":"Trigger_RearPursuit","enabled":true,"side":"enemy","target":"player","area":{"shape":"rect","center":[20,33],"size":[3,3]},"route":[[20,33],[17,36],[14.5,40],[12,44],[21.9,67.1],[26,76.6],[30,86],[32.5,101],[34,117]],"count":3,"interval":2.5,"maxAlive":3,"lifetime":54,"speed":2.2,"behavior":"bounds","note":"关卡调度布设","standoffMetres":16,"grenadeInterval":11}]};

export const FLOW_PREVIOUS_TANK_APPROACH = {
  "groups": [
    {
      "id": "TankEscort",
      "label": "头车护卫",
      "beat": "06a",
      "endBeat": "06e",
      "triggerId": "Trigger_TankEscort",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          105,
          187
        ],
        "size": [
          7,
          34
        ]
      },
      "route": [
        [
          105,
          187
        ],
        [
          103,
          212
        ],
        [
          101,
          240
        ],
        [
          101,
          269
        ]
      ],
      "count": 5,
      "interval": 2.2,
      "maxAlive": 5,
      "lifetime": 182,
      "speed": 2.2,
      "grenadeInterval": 12,
      "behavior": "escort",
      "note": "步兵阻击后才随两辆战车追入，头车护卫五人",
      "tankId": "tank1",
      "spawnOffsets": [
        [
          -1.6,
          -2
        ],
        [
          -1.9,
          -5.5
        ],
        [
          -1.6,
          -9
        ],
        [
          -1.9,
          -12.5
        ],
        [
          -1.6,
          -16
        ]
      ],
      "memberPlans": [
        {
          "delay": 0,
          "route": [
            [
              101.4,
              210
            ],
            [
              99.4,
              238
            ],
            [
              99.4,
              267
            ]
          ]
        },
        {
          "delay": 0.6,
          "route": [
            [
              101.1,
              206.5
            ],
            [
              99.1,
              234.5
            ],
            [
              99.1,
              263.5
            ]
          ]
        },
        {
          "delay": 1.2,
          "route": [
            [
              101.4,
              203
            ],
            [
              99.4,
              231
            ],
            [
              99.4,
              260
            ]
          ]
        },
        {
          "delay": 1.8,
          "route": [
            [
              101.1,
              199.5
            ],
            [
              99.1,
              227.5
            ],
            [
              99.1,
              256.5
            ]
          ]
        },
        {
          "delay": 2.4,
          "route": [
            [
              101.4,
              196
            ],
            [
              99.4,
              224
            ],
            [
              99.4,
              253
            ]
          ]
        }
      ]
    },
    {
      "id": "TankRearScreen",
      "label": "后车行军护卫",
      "beat": "06a",
      "endBeat": "06f",
      "triggerId": "Trigger_TankEscort",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          107,
          170
        ],
        "size": [
          7,
          27
        ]
      },
      "route": [
        [
          107,
          170
        ],
        [
          105,
          196
        ],
        [
          103,
          218
        ],
        [
          101,
          249
        ]
      ],
      "count": 4,
      "interval": 2,
      "maxAlive": 4,
      "lifetime": 260,
      "speed": 2.2,
      "behavior": "escort",
      "note": "关卡调度布设",
      "tankId": "tank2",
      "grenadeInterval": 14,
      "spawnOffsets": [
        [
          2.2,
          -2
        ],
        [
          2.7,
          -5.5
        ],
        [
          2.2,
          -9
        ],
        [
          2.7,
          -12.5
        ]
      ],
      "memberPlans": [
        {
          "delay": 0.4,
          "route": [
            [
              107.2,
              194
            ],
            [
              105.2,
              216
            ],
            [
              103.2,
              247
            ]
          ]
        },
        {
          "delay": 1,
          "route": [
            [
              107.7,
              190.5
            ],
            [
              105.7,
              212.5
            ],
            [
              103.7,
              243.5
            ]
          ]
        },
        {
          "delay": 1.6,
          "route": [
            [
              107.2,
              187
            ],
            [
              105.2,
              209
            ],
            [
              103.2,
              240
            ]
          ]
        },
        {
          "delay": 2.2,
          "route": [
            [
              107.7,
              183.5
            ],
            [
              105.7,
              205.5
            ],
            [
              103.7,
              236.5
            ]
          ]
        }
      ]
    }
  ],
  "triggers": [
    {
      "id": "Trigger_TankEscort",
      "label": "头车护卫",
      "beat": "06a",
      "endBeat": "06e",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          86,
          225
        ],
        "size": [
          8,
          8
        ]
      }
    }
  ]
};

export const FLOW_PREVIOUS_STREET_DEFENSE = {
  "revision": "2026-11-14-double-tank-destruction-1",
  "groups": [
    {
      "id": "EastStreet",
      "label": "东街援兵",
      "beat": "10b",
      "endBeat": "10e",
      "triggerId": "Trigger_EastStreet",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          232,
          465
        ],
        "size": [
          2.4,
          3
        ]
      },
      "route": [
        [
          232,
          465
        ],
        [
          207,
          458
        ],
        [
          178,
          461
        ],
        [
          166,
          461
        ],
        [
          147,
          461
        ],
        [
          133,
          465
        ]
      ],
      "count": 15,
      "interval": 10,
      "maxAlive": 5,
      "lifetime": 44,
      "speed": 2.5,
      "grenadeInterval": 0,
      "behavior": "bounds",
      "note": "提议每 30 秒补三人；同时前排最多五人；12 副担架过完、哨响即停"
    },
    {
      "id": "NorthYard",
      "label": "北院包抄",
      "beat": "10d",
      "endBeat": "10d",
      "triggerId": "Trigger_NorthYard",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          166,
          449
        ],
        "size": [
          2.4,
          3
        ]
      },
      "route": [
        [
          166,
          449
        ],
        [
          146,
          449
        ],
        [
          128,
          450
        ],
        [
          123,
          457
        ]
      ],
      "count": 3,
      "interval": 2.5,
      "maxAlive": 3,
      "lifetime": 34,
      "speed": 2.5,
      "grenadeInterval": 0,
      "behavior": "advance",
      "note": "一次三人，先有砸门声，再从西北破门"
    },
    {
      "id": "TempleGun",
      "label": "土地庙机枪",
      "beat": "10c",
      "endBeat": "10e",
      "triggerId": "Trigger_TempleGun",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          181,
          480
        ],
        "size": [
          3,
          3
        ]
      },
      "route": [
        [
          181,
          480
        ]
      ],
      "count": 2,
      "interval": 2,
      "maxAlive": 2,
      "lifetime": 140,
      "speed": 2.2,
      "behavior": "suppress",
      "note": "关卡调度布设"
    },
    {
      "id": "MortarTeam",
      "label": "场院掷弹筒",
      "beat": "10c",
      "endBeat": "10e",
      "triggerId": "Trigger_MortarTeam",
      "enabled": true,
      "side": "enemy",
      "target": "none",
      "area": {
        "shape": "rect",
        "center": [
          199,
          449
        ],
        "size": [
          3,
          3
        ]
      },
      "route": [
        [
          199,
          449
        ]
      ],
      "count": 2,
      "interval": 2,
      "maxAlive": 2,
      "lifetime": 140,
      "speed": 2.2,
      "behavior": "guard",
      "note": "关卡调度布设"
    }
  ],
  "triggers": [
    {
      "id": "Trigger_EastStreet",
      "label": "东街援兵",
      "beat": "10b",
      "endBeat": "10e",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          114,
          465
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Trigger_NorthYard",
      "label": "北院包抄",
      "beat": "10d",
      "endBeat": "10d",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          112,
          467
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Trigger_TempleGun",
      "label": "土地庙机枪",
      "beat": "10c",
      "endBeat": "10e",
      "mode": "time",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          114,
          465
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Trigger_MortarTeam",
      "label": "场院掷弹筒",
      "beat": "10c",
      "endBeat": "10e",
      "mode": "time",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          114,
          465
        ],
        "size": [
          6,
          6
        ]
      }
    }
  ]
};

// Previous camp stopping positions, used only to upgrade untouched draft routes.
export const FLOW_PREVIOUS_CAMP_COVER = {
  revision:"2026-11-15-temple-stealth-3",
  groups:[
    {
      id:"GroundWest",
      area:{"shape":"rect","center":[96,108],"size":[10,22]},
      route:[[96,108],[95,156],[95,192],[96,218],[95,251]],
      spawnOffsets:[[-4.5,-0.5],[-3.3,-3.5],[-4.5,-5.5],[-3.3,-10]],
      memberPlans:[
        {"delay":0,"route":[[90.5,119.5],[90.5,155.5],[90.5,191.5],[91.5,217.5],[91.5,232],[90.5,250.5]]},
        {"delay":0.8,"route":[[91.7,116.5],[91.7,152.5],[91.7,188.5],[92.7,214.5],[92.7,229],[91.7,247.5]]},
        {"delay":0,"route":[[90.5,114.5],[90.5,150.5],[90.5,186.5],[91.5,212.5],[90.5,226],[90.5,245.5]]},
        {"delay":0.8,"route":[[91.7,110],[91.7,146],[91.7,178],[92.3,208],[92.3,227],[97,241]]},
      ],
    },
    {
      id:"GroundEast",
      area:{"shape":"rect","center":[125,109],"size":[10,22]},
      route:[[125,109],[123,160],[118,189],[118,222],[118,253]],
      spawnOffsets:[[4.5,-0.5],[3.3,-3.5],[4.5,-7],[3.3,-10]],
      memberPlans:[
        {"delay":0.5,"route":[[129.5,119.5],[127.5,159.5],[127.5,175.5],[122.5,188.5],[122.5,221.5],[122.5,252.5]]},
        {"delay":1.3,"route":[[128.3,116.5],[126.3,156.5],[126.3,172.5],[121.3,185.5],[121.3,218.5],[121.3,249.5]]},
        {"delay":0.5,"route":[[129.5,113],[127.5,153],[127.5,169],[122.5,182],[122.5,215],[122.5,246]]},
        {"delay":1.3,"route":[[128.3,110],[126.3,150],[126.3,166],[121.3,179],[121.3,212],[121.3,243]]},
      ],
    },
  ],
};

// Camp flank stopping positions before the 2026-11-17 roadside cover scatter,
// used only to upgrade untouched draft routes.
export const FLOW_PREVIOUS_CAMP_ALIGNED = {
  revision:"2026-11-16-camp-cover-1",
  groups:[
    {
      id:"GroundWest",
      area:{"shape":"rect","center":[96,108],"size":[10,22]},
      route:[[96,108],[95,156],[95,192],[96,218],[95,251]],
      spawnOffsets:[[-4.5,-0.5],[-3.3,-3.5],[-4.5,-5.5],[-3.3,-10]],
      memberPlans:[
        {"delay":0,"route":[[89.8,119.5],[90.5,155.5],[90.5,191.5],[91.5,217.5],[91.5,232],[90.5,250.5]]},
        {"delay":0.8,"route":[[89.8,117.9],[91.7,152.5],[91.7,188.5],[92.7,214.5],[92.7,229],[91.7,247.5]]},
        {"delay":0,"route":[[89.8,116.3],[90.5,150.5],[90.5,186.5],[91.5,212.5],[90.5,226],[90.5,245.5]]},
        {"delay":0.8,"route":[[89.8,114.7],[91.7,146],[91.7,178],[92.3,208],[92.3,227],[97,241]]},
      ],
    },
    {
      id:"GroundEast",
      area:{"shape":"rect","center":[125,109],"size":[10,22]},
      route:[[125,109],[123,160],[118,189],[118,222],[118,253]],
      spawnOffsets:[[4.5,-0.5],[3.3,-3.5],[4.5,-7],[3.3,-10]],
      memberPlans:[
        {"delay":0.5,"route":[[128.6,119.5],[127.5,159.5],[127.5,175.5],[122.5,188.5],[122.5,221.5],[122.5,252.5]]},
        {"delay":1.3,"route":[[128.6,117.9],[126.3,156.5],[126.3,172.5],[121.3,185.5],[121.3,218.5],[121.3,249.5]]},
        {"delay":0.5,"route":[[128.6,116.3],[127.5,153],[127.5,169],[122.5,182],[122.5,215],[122.5,246]]},
        {"delay":1.3,"route":[[128.6,114.7],[126.3,150],[126.3,166],[121.3,179],[121.3,212],[121.3,243]]},
      ],
    },
  ],
};

// Previous 05A-06G infantry-tank defaults before the 2026-11-27 combined-arms tactics revision,
// used only to upgrade untouched browser drafts while preserving user edits.
export const FLOW_PREVIOUS_INFANTRY_TANK = {
  revisions: ["2026-11-17-beishahe-story-1", "2026-11-26-merged-boards-clear-1"],
  groups: [
    {
      id: "GroundWest",
      area: { shape: "rect", center: [96, 108], size: [10, 22] },
      route: [[96, 108], [95, 156], [95, 192], [96, 218], [95, 251]],
      spawnOffsets: [[-4.5, -0.5], [-3.3, -3.5], [-4.5, -5.5], [-3.3, -10]],
      memberPlans: [
        { delay: 0, route: [[104.4, 116.7], [106.4, 117.4], [92.1, 154.5], [92.1, 190.5], [92.3, 216.5], [92.3, 231], [92.1, 249.5]] },
        { delay: 0.8, route: [[92.8, 118.6], [95.3, 119], [89.6, 157.5], [89.6, 193.5], [89.8, 219.5], [90.6, 234], [89.6, 252.5]] },
        { delay: 0, route: [[100.4, 105], [103, 105.6], [91.9, 150.5], [91.9, 186.5], [92.1, 212.5], [92.1, 226], [97, 241]] },
        { delay: 0.8, route: [[96.6, 111.6], [98.8, 112.8], [90.5, 146], [90.5, 178], [90.5, 208], [90.5, 227], [90.5, 245.5]] },
      ],
      note: "关卡调度布设",
    },
    {
      id: "GroundEast",
      area: { shape: "rect", center: [125, 109], size: [10, 22] },
      route: [[125, 109], [123, 160], [118, 189], [118, 222], [118, 253]],
      spawnOffsets: [[4.5, -0.5], [3.3, -3.5], [4.5, -7], [3.3, -10]],
      memberPlans: [
        { delay: 0.5, route: [[131.4, 114], [133.6, 114.3], [127.7, 159.5], [127.7, 175.5], [122.7, 188.5], [122.7, 221.5], [122.7, 252.5]] },
        { delay: 1.3, route: [[121.4, 115.6], [123.8, 115.9], [126.1, 156.5], [126.1, 172.5], [121.3, 185.5], [121.3, 218.5], [121.3, 249.5]] },
        { delay: 0.5, route: [[135.2, 109.6], [138.6, 110], [128.5, 153], [128.5, 169], [123.4, 182], [123.4, 215], [123.4, 246]] },
        { delay: 1.3, route: [[125.4, 103], [128, 103.6], [126.9, 150], [126.9, 166], [122, 179], [122, 212], [122, 243]] },
      ],
      note: "关卡调度布设",
    },
    {
      id: "TankEscort",
      area: { shape: "rect", center: [137, 53], size: [7, 34] },
      route: [[137, 53], [132, 62], [138, 84], [113, 104], [110, 118], [108, 154], [106, 186], [103, 212], [101, 240], [101, 269]],
      spawnOffsets: [[-1.6, -2], [-1.9, -5.5], [-1.6, -9], [-1.9, -12.5], [-1.6, -16]],
      memberPlans: [
        { delay: 0, route: [[130.4, 62], [136.4, 84], [111.4, 104], [108.4, 118], [106.4, 154], [104.4, 186], [101.4, 210], [99.4, 238], [99.4, 267]] },
        { delay: 0, route: [[130.1, 62], [136.1, 84], [111.1, 104], [108.1, 118], [106.1, 154], [104.1, 186], [101.1, 206.5], [99.1, 234.5], [99.1, 263.5]] },
        { delay: 0, route: [[130.4, 62], [136.4, 84], [111.4, 104], [108.4, 118], [106.4, 154], [104.4, 186], [101.4, 203], [99.4, 231], [99.4, 260]] },
        { delay: 0, route: [[130.1, 62], [136.1, 84], [111.1, 104], [108.1, 118], [106.1, 154], [104.1, 186], [101.1, 199.5], [99.1, 227.5], [99.1, 256.5]] },
        { delay: 0, route: [[130.4, 62], [136.4, 84], [111.4, 104], [108.4, 118], [106.4, 154], [104.4, 186], [101.4, 196], [99.4, 224], [99.4, 253]] },
      ],
      note: "05A 在北侧土垄后随车出发，绕垄上车道，05C 车声靠近，06A 连续追入",
    },
    {
      id: "TankRearScreen",
      area: { shape: "rect", center: [152, 26], size: [7, 27] },
      route: [[152, 26], [142, 44], [132, 62], [138, 84], [113, 104], [110, 118], [108, 154], [106, 186], [105, 196], [103, 218], [101, 249]],
      spawnOffsets: [[2.2, -2], [2.7, -5.5], [2.2, -9], [2.7, -12.5]],
      memberPlans: [
        { delay: 0, route: [[144.2, 44], [134.2, 62], [140.2, 84], [115.2, 104], [112.2, 118], [110.2, 154], [108.2, 186], [107.2, 194], [105.2, 216], [103.2, 247]] },
        { delay: 0, route: [[144.7, 44], [134.7, 62], [140.7, 84], [115.7, 104], [112.7, 118], [110.7, 154], [108.7, 186], [107.7, 190.5], [105.7, 212.5], [103.7, 243.5]] },
        { delay: 0, route: [[144.2, 44], [134.2, 62], [140.2, 84], [115.2, 104], [112.2, 118], [110.2, 154], [108.2, 186], [107.2, 187], [105.2, 209], [103.2, 240]] },
        { delay: 0, route: [[144.7, 44], [134.7, 62], [140.7, 84], [115.7, 104], [112.7, 118], [110.7, 154], [108.7, 186], [105.7, 205.5], [103.7, 236.5]] },
      ],
      note: "05A 在北侧土垄后随车出发，绕垄上车道，05C 车声靠近，06A 连续追入",
    },
    {
      id: "TankReinforce",
      area: { shape: "rect", center: [103, 222], size: [7, 34] },
      route: [[103, 222], [101, 238], [101, 253], [101, 269]],
      behavior: "escort",
      interval: 3,
      speed: 1.8,
      spawnOffsets: [[2.2, -2], [2.7, -5.5], [2.2, -9], [2.7, -12.5], [2.2, -16]],
      memberPlans: [
        { delay: 0, route: [[103.2, 236], [103.2, 251], [103.2, 267]] },
        { delay: 0.6, route: [[103.7, 232.5], [103.7, 247.5], [103.7, 263.5]] },
        { delay: 1.2, route: [[103.2, 229], [103.2, 244], [103.2, 260]] },
        { delay: 1.8, route: [[103.7, 225.5], [103.7, 240.5], [103.7, 256.5]] },
        { delay: 2.4, route: [[103.2, 222], [103.2, 237], [103.2, 253]] },
      ],
      note: "第一捆后增援一拨五人，清完才放第二捆",
    },
  ],
};

// Camp flank scattered roadside boxes before the 2026-11-27 concealed-origin
// tactical revision, used only to upgrade untouched draft fields.
export const FLOW_PREVIOUS_CAMP_SCATTER = {
  revision:"2026-11-17-beishahe-story-1",
  groups:[
    {
      id:"GroundWest",
      area:{"shape":"rect","center":[96,108],"size":[10,22]},
      route:[[96,108],[95,156],[95,192],[96,218],[95,251]],
      spawnOffsets:[[-4.5,-0.5],[-3.3,-3.5],[-4.5,-5.5],[-3.3,-10]],
      holdUntil:{"beat":"05a","fraction":0.8},
      interval:4,
      speed:2.8,
      note:"关卡调度布设",
      memberPlans:[
        {"delay":0,"route":[[104.4,116.7],[106.4,117.4],[92.1,154.5],[92.1,190.5],[92.3,216.5],[92.3,231],[92.1,249.5]]},
        {"delay":0.8,"route":[[92.8,118.6],[95.3,119],[89.6,157.5],[89.6,193.5],[89.8,219.5],[90.6,234],[89.6,252.5]]},
        {"delay":0,"route":[[100.4,105],[103,105.6],[91.9,150.5],[91.9,186.5],[92.1,212.5],[92.1,226],[97,241]]},
        {"delay":0.8,"route":[[96.6,111.6],[98.8,112.8],[90.5,146],[90.5,178],[90.5,208],[90.5,227],[90.5,245.5]]},
      ],
    },
    {
      id:"GroundEast",
      area:{"shape":"rect","center":[125,109],"size":[10,22]},
      route:[[125,109],[123,160],[118,189],[118,222],[118,253]],
      spawnOffsets:[[4.5,-0.5],[3.3,-3.5],[4.5,-7],[3.3,-10]],
      holdUntil:{"beat":"05a","fraction":0.8},
      interval:5,
      speed:2.6,
      note:"关卡调度布设",
      memberPlans:[
        {"delay":0.5,"route":[[131.4,114],[133.6,114.3],[127.7,159.5],[127.7,175.5],[122.7,188.5],[122.7,221.5],[122.7,252.5]]},
        {"delay":1.3,"route":[[121.4,115.6],[123.8,115.9],[126.1,156.5],[126.1,172.5],[121.3,185.5],[121.3,218.5],[121.3,249.5]]},
        {"delay":0.5,"route":[[135.2,109.6],[138.6,110],[128.5,153],[128.5,169],[123.4,182],[123.4,215],[123.4,246]]},
        {"delay":1.3,"route":[[125.4,103],[128,103.6],[126.9,150],[126.9,166],[122,179],[122,212],[122,243]]},
      ],
    },
  ],
  triggers:[
    {"id":"Trigger_GroundWest","beat":"03h","mode":"time","delay":0},
    {"id":"Trigger_GroundEast","beat":"03h","mode":"time","delay":0},
  ],
};

// Previous 2026-11-27-infantry-tank-tactics-1 GroundWest/GroundEast defaults before
// the concealed-origin & natural-cover revision, used to upgrade untouched drafts cleanly.
export const FLOW_PREVIOUS_CAMP_COMBINED = {
  revision:"2026-11-27-infantry-tank-tactics-1",
  groups:[
    {
      id:"GroundWest",
      area:{"shape":"rect","center":[96,108],"size":[10,22]},
      route:[[96,108],[95,156],[95,192],[96,218],[95,251]],
      spawnOffsets:[[-4.5,-0.5],[-3.3,-3.5],[-4.5,-5.5],[-3.3,-10]],
      holdUntil:{"beat":"05a","fraction":0.8},
      interval:4,
      speed:2.8,
      weapon:"machineGun",
      fireCycle:{"seconds":8,"active":5,"offset":0},
      note:"西翼先导步兵（含十一年式轻机枪基准火力），05A 后段先于战车沿西侧掩体两两交互跃进，清扫凹路西沿",
      memberPlans:[
        {"delay":0,"route":[[104.4,116.7],[106.4,117.4],[92.0,156.4],[92.0,192.0],[92.2,217.6],[92.2,231.0],[92.0,250.8]]},
        {"delay":0.8,"route":[[92.8,118.6],[95.3,119],[89.6,157.4],[89.6,193.0],[89.8,219.0],[90.6,234.0],[89.8,252.2]]},
        {"delay":0,"route":[[100.4,105],[103,105.6],[91.8,151.8],[91.8,187.4],[92.1,213.2],[92.0,226.0],[96.8,243.5]]},
        {"delay":0.8,"route":[[96.6,111.6],[98.8,112.8],[89.8,147.0],[89.8,181.0],[90.0,210.0],[90.5,227.0],[90.5,245.5]]},
      ],
    },
    {
      id:"GroundEast",
      area:{"shape":"rect","center":[125,109],"size":[10,22]},
      route:[[125,109],[123,160],[118,189],[118,222],[118,253]],
      spawnOffsets:[[4.5,-0.5],[3.3,-3.5],[4.5,-7],[3.3,-10]],
      holdUntil:{"beat":"05a","fraction":0.8},
      interval:5,
      speed:2.6,
      weapon:"machineGun",
      fireCycle:{"seconds":8,"active":5,"offset":1.5},
      note:"东翼先导步兵（含十一年式轻机枪基准火力），05A 后段先于战车沿东侧土埂残墙交互跃进，交叉压制凹路",
      memberPlans:[
        {"delay":0.5,"route":[[131.4,114],[133.6,114.3],[119.6,160.0],[119.4,168.0],[114.8,189.6],[114.8,222.6],[116.5,252.6]]},
        {"delay":1.3,"route":[[121.4,115.6],[123.8,115.9],[126.4,160.0],[126.4,168.0],[121.2,189.6],[121.2,222.6],[119.8,252.6]]},
        {"delay":0.5,"route":[[135.2,109.6],[138.6,110],[119.6,155.5],[119.4,165.0],[114.8,185.2],[114.8,218.2],[116.2,248.5]]},
        {"delay":1.3,"route":[[125.4,103],[128,103.6],[126.4,155.5],[126.4,165.0],[121.2,185.2],[121.2,218.2],[119.8,248.5]]},
      ],
    },
  ],
  triggers:[
    {"id":"Trigger_GroundWest","beat":"03h","mode":"time","delay":0},
    {"id":"Trigger_GroundEast","beat":"03h","mode":"time","delay":0},
  ],
};

// Previous 2026-11-27-camp-tactics-1 Stage 1 baseline before the Lunan plain micro-terrain & S-curve anti-tank redesign.
export const FLOW_PREVIOUS_STAGE1_REDESIGN = {
  "revision": "2026-11-27-camp-tactics-1",
  "groups": [
    {
      "id": "TankEscort",
      "label": "头车护卫",
      "beat": "05a",
      "endBeat": "06e",
      "triggerId": "Trigger_TankEscort",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          137,
          53
        ],
        "size": [
          10,
          22
        ]
      },
      "route": [
        [
          137,
          53
        ],
        [
          132,
          62
        ],
        [
          138,
          84
        ],
        [
          113,
          104
        ],
        [
          110,
          118
        ],
        [
          108,
          154
        ],
        [
          106,
          186
        ],
        [
          103,
          212
        ],
        [
          101,
          240
        ],
        [
          101,
          269
        ]
      ],
      "count": 5,
      "interval": 0,
      "maxAlive": 5,
      "lifetime": 272,
      "speed": 2.2,
      "grenadeInterval": 12,
      "behavior": "escort",
      "note": "05A 在北侧土垄后随头车隐蔽出发，双翼梯次护卫、接战前静默警戒，06A 起交替短停伴随推进",
      "tankId": "tank1",
      "engageOn": "06a",
      "fireCycle": {
        "seconds": 7.5,
        "active": 4.5,
        "offset": 0.5
      },
      "spawnOffsets": [
        [
          -1.6,
          -3.5
        ],
        [
          2.1,
          -4.5
        ],
        [
          -2.5,
          -8
        ],
        [
          3.5,
          -9.5
        ],
        [
          -0.8,
          -13.5
        ]
      ],
      "memberPlans": [
        {
          "delay": 0,
          "route": [
            [
              130.4,
              62
            ],
            [
              136.4,
              84
            ],
            [
              111.4,
              104
            ],
            [
              108.4,
              118
            ],
            [
              106.4,
              154
            ],
            [
              104.4,
              186
            ],
            [
              101.4,
              208.5
            ],
            [
              99.4,
              236.5
            ],
            [
              99.4,
              265.5
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              134.1,
              62
            ],
            [
              140.1,
              84
            ],
            [
              115.1,
              104
            ],
            [
              112.1,
              118
            ],
            [
              110.1,
              154
            ],
            [
              108.1,
              186
            ],
            [
              105.1,
              207.5
            ],
            [
              103.1,
              235.5
            ],
            [
              103.1,
              264.5
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              129.5,
              62
            ],
            [
              135.5,
              84
            ],
            [
              110.5,
              104
            ],
            [
              107.5,
              118
            ],
            [
              105.5,
              154
            ],
            [
              103.5,
              186
            ],
            [
              100.5,
              204
            ],
            [
              98.5,
              232
            ],
            [
              98.5,
              261
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              135.5,
              62
            ],
            [
              141.5,
              84
            ],
            [
              116.5,
              104
            ],
            [
              113.5,
              118
            ],
            [
              111.5,
              154
            ],
            [
              109.5,
              186
            ],
            [
              106.5,
              202.5
            ],
            [
              104.5,
              230.5
            ],
            [
              104.5,
              259.5
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              131.2,
              62
            ],
            [
              137.2,
              84
            ],
            [
              112.2,
              104
            ],
            [
              109.2,
              118
            ],
            [
              107.2,
              154
            ],
            [
              105.2,
              186
            ],
            [
              102.2,
              198.5
            ],
            [
              100.2,
              226.5
            ],
            [
              100.2,
              255.5
            ]
          ]
        }
      ]
    },
    {
      "id": "TankReinforce",
      "label": "第二车护卫",
      "beat": "06g",
      "endBeat": "06g",
      "triggerId": "Trigger_TankReinforce",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          112,
          217
        ],
        "size": [
          18,
          12
        ]
      },
      "route": [
        [
          112,
          217
        ],
        [
          101,
          238
        ],
        [
          101,
          253
        ],
        [
          101,
          269
        ]
      ],
      "count": 5,
      "interval": 0,
      "maxAlive": 5,
      "lifetime": 58,
      "speed": 1.8,
      "grenadeInterval": 10,
      "behavior": "bounds",
      "note": "头车焚毁后由后车步兵掩护反击：东翼轻机枪组定点压制，三人分路借残骸与东侧土埂交替跃进摸进",
      "tankId": "tank2",
      "coverWaitSeconds": 2.5,
      "weapon": "machineGun",
      "fireCycle": {
        "seconds": 7.5,
        "active": 4.5,
        "offset": 0.5
      },
      "spawnOffsets": [
        [
          2.5,
          2
        ],
        [
          9.5,
          1
        ],
        [
          -5,
          -1
        ],
        [
          -1,
          0.5
        ],
        [
          -7,
          -4.5
        ]
      ],
      "memberPlans": [
        {
          "delay": 0,
          "route": [
            [
              113.5,
              236
            ],
            [
              113.2,
              253.5
            ]
          ]
        },
        {
          "delay": 0.6,
          "route": [
            [
              122.2,
              236
            ],
            [
              122.4,
              252
            ]
          ]
        },
        {
          "delay": 1.2,
          "route": [
            [
              105.5,
              236
            ],
            [
              104.5,
              254
            ],
            [
              104.2,
              267
            ]
          ]
        },
        {
          "delay": 1.8,
          "route": [
            [
              107.8,
              234
            ],
            [
              106.5,
              252
            ],
            [
              105.5,
              261
            ]
          ]
        },
        {
          "delay": 2.4,
          "route": [
            [
              104.2,
              230
            ],
            [
              99.2,
              248
            ],
            [
              97.8,
              266
            ]
          ]
        }
      ]
    },
    {
      "id": "TankRearScreen",
      "label": "后车行军护卫",
      "beat": "05a",
      "endBeat": "06f",
      "triggerId": "Trigger_TankEscort",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          152,
          26
        ],
        "size": [
          10,
          18
        ]
      },
      "route": [
        [
          152,
          26
        ],
        [
          142,
          44
        ],
        [
          132,
          62
        ],
        [
          138,
          84
        ],
        [
          113,
          104
        ],
        [
          110,
          118
        ],
        [
          108,
          154
        ],
        [
          106,
          186
        ],
        [
          105,
          196
        ],
        [
          103,
          218
        ],
        [
          101,
          249
        ]
      ],
      "count": 4,
      "interval": 0,
      "maxAlive": 4,
      "lifetime": 350,
      "speed": 2.2,
      "behavior": "escort",
      "note": "05A 随二号车在纵深后方跟进（含轻机枪基准火力），双翼散开掩护侧后，06A 起与头车交替短停推进",
      "tankId": "tank2",
      "grenadeInterval": 14,
      "weapon": "machineGun",
      "engageOn": "06a",
      "fireCycle": {
        "seconds": 8.5,
        "active": 5,
        "offset": 1.5
      },
      "spawnOffsets": [
        [
          2.2,
          -3.5
        ],
        [
          4,
          -6.5
        ],
        [
          -2.2,
          -5.5
        ],
        [
          0.8,
          -11
        ]
      ],
      "memberPlans": [
        {
          "delay": 0,
          "route": [
            [
              144.2,
              44
            ],
            [
              134.2,
              62
            ],
            [
              140.2,
              84
            ],
            [
              115.2,
              104
            ],
            [
              112.2,
              118
            ],
            [
              110.2,
              154
            ],
            [
              108.2,
              186
            ],
            [
              107.2,
              192.5
            ],
            [
              105.2,
              214.5
            ],
            [
              103.2,
              245.5
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              146,
              44
            ],
            [
              136,
              62
            ],
            [
              142,
              84
            ],
            [
              117,
              104
            ],
            [
              114,
              118
            ],
            [
              112,
              154
            ],
            [
              110,
              186
            ],
            [
              109,
              189.5
            ],
            [
              107,
              211.5
            ],
            [
              105,
              242.5
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              139.8,
              44
            ],
            [
              129.8,
              62
            ],
            [
              135.8,
              84
            ],
            [
              110.8,
              104
            ],
            [
              107.8,
              118
            ],
            [
              105.8,
              154
            ],
            [
              103.8,
              186
            ],
            [
              102.8,
              190.5
            ],
            [
              100.8,
              212.5
            ],
            [
              98.8,
              243.5
            ]
          ]
        },
        {
          "delay": 0,
          "route": [
            [
              142.8,
              44
            ],
            [
              132.8,
              62
            ],
            [
              138.8,
              84
            ],
            [
              113.8,
              104
            ],
            [
              110.8,
              118
            ],
            [
              108.8,
              154
            ],
            [
              106.8,
              186
            ],
            [
              103.8,
              207
            ],
            [
              101.8,
              238
            ]
          ]
        }
      ]
    },
    {
      "id": "GroundWest",
      "label": "西翼掩体跃进",
      "beat": "03h",
      "endBeat": "06f",
      "triggerId": "Trigger_GroundWest",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          110,
          70
        ],
        "size": [
          10,
          10
        ]
      },
      "route": [
        [
          110,
          70
        ],
        [
          96,
          75.5
        ],
        [
          95,
          93
        ],
        [
          95,
          112
        ],
        [
          92,
          135
        ],
        [
          91,
          155
        ],
        [
          91,
          191
        ],
        [
          91,
          217
        ],
        [
          91,
          250
        ]
      ],
      "count": 4,
      "interval": 4,
      "maxAlive": 4,
      "lifetime": 470,
      "speed": 2.9,
      "behavior": "bounds",
      "note": "从北侧土垄后沿东北来路隐蔽展开，绕土垄西端经北坡田埂分进合击：十一年式轻机枪正副射手共守中坡田埂建立基准火力，尖兵与外翼侧击手分探路沿与弹坑坎，05A 后段先于战车越坡两两交互跃进清扫凹路西沿",
      "grenadeInterval": 13,
      "coverWaitSeconds": 4,
      "weapon": "machineGun",
      "fireCycle": {
        "seconds": 8,
        "active": 5,
        "offset": 0
      },
      "firingArea": {
        "shape": "rect",
        "center": [
          96,
          174
        ],
        "size": [
          64,
          184
        ]
      },
      "spawnOffsets": [
        [
          -3.2,
          2.6
        ],
        [
          -0.4,
          2.2
        ],
        [
          1.4,
          -1.6
        ],
        [
          -2.2,
          -1.2
        ]
      ],
      "holdUntil": {
        "beat": "05a",
        "fraction": 0.8,
        "waypoint": 3
      },
      "memberPlans": [
        {
          "delay": 0,
          "route": [
            [
              95.6,
              75.6
            ],
            [
              94,
              92.8
            ],
            [
              93.5,
              106.2
            ],
            [
              89.2,
              104.1
            ],
            [
              88.8,
              134
            ],
            [
              89.6,
              157.4
            ],
            [
              89.6,
              193
            ],
            [
              89.8,
              219
            ],
            [
              90.6,
              234
            ],
            [
              89.8,
              252.2
            ]
          ]
        },
        {
          "delay": 0.7,
          "route": [
            [
              97.8,
              76.2
            ],
            [
              102,
              93.6
            ],
            [
              96.8,
              107.9
            ],
            [
              99.5,
              109.5
            ],
            [
              94.8,
              135
            ],
            [
              92,
              156.4
            ],
            [
              92,
              192
            ],
            [
              92.2,
              217.6
            ],
            [
              92.2,
              231
            ],
            [
              92,
              250.8
            ]
          ]
        },
        {
          "delay": 0.4,
          "route": [
            [
              95.6,
              76
            ],
            [
              104.8,
              96.4
            ],
            [
              104.5,
              115.9
            ],
            [
              106.2,
              119.3
            ],
            [
              99.6,
              136.5
            ],
            [
              91.8,
              151.8
            ],
            [
              91.8,
              187.4
            ],
            [
              92.1,
              213.2
            ],
            [
              92,
              226
            ],
            [
              96.8,
              243.5
            ]
          ]
        },
        {
          "delay": 1.1,
          "route": [
            [
              92,
              75.2
            ],
            [
              85.2,
              95.6
            ],
            [
              80.5,
              112
            ],
            [
              76.7,
              111.1
            ],
            [
              79.8,
              136.5
            ],
            [
              89.8,
              147
            ],
            [
              89.8,
              181
            ],
            [
              90,
              210
            ],
            [
              90.5,
              227
            ],
            [
              90.5,
              245.5
            ]
          ]
        }
      ]
    },
    {
      "id": "GroundEast",
      "label": "东翼掩体跃进",
      "beat": "03h",
      "endBeat": "06g",
      "triggerId": "Trigger_GroundEast",
      "enabled": true,
      "side": "enemy",
      "target": "player",
      "area": {
        "shape": "rect",
        "center": [
          131,
          68
        ],
        "size": [
          10,
          10
        ]
      },
      "route": [
        [
          131,
          68
        ],
        [
          136,
          75.5
        ],
        [
          134,
          94
        ],
        [
          128,
          113
        ],
        [
          127,
          136
        ],
        [
          123,
          158
        ],
        [
          118,
          188
        ],
        [
          118,
          220
        ],
        [
          118,
          251
        ]
      ],
      "count": 4,
      "interval": 4.2,
      "maxAlive": 4,
      "lifetime": 540,
      "speed": 2.8,
      "behavior": "bounds",
      "note": "沿东北驿道自北侧土垄后隐蔽接敌，绕垄东端穿李家林展开：十一年式轻机枪正副射手占住林南天然坟包高地压制，翼侧包抄对沿东南地坎试探东壕，05A 后段先于战车越坡沿东侧土埂残墙交互跃进",
      "grenadeInterval": 14,
      "coverWaitSeconds": 4,
      "weapon": "machineGun",
      "fireCycle": {
        "seconds": 8,
        "active": 5,
        "offset": 1.5
      },
      "firingArea": {
        "shape": "rect",
        "center": [
          128,
          174
        ],
        "size": [
          56,
          184
        ]
      },
      "spawnOffsets": [
        [
          -1,
          3
        ],
        [
          2.2,
          2.4
        ],
        [
          -1.8,
          -1.2
        ],
        [
          1.8,
          -2
        ]
      ],
      "holdUntil": {
        "beat": "05a",
        "fraction": 0.8,
        "waypoint": 3
      },
      "memberPlans": [
        {
          "delay": 0.3,
          "route": [
            [
              134.4,
              76.2
            ],
            [
              131,
              92.5
            ],
            [
              121.3,
              110
            ],
            [
              117.2,
              106.8
            ],
            [
              117.2,
              135
            ],
            [
              119.6,
              160
            ],
            [
              119.4,
              168
            ],
            [
              114.8,
              189.6
            ],
            [
              114.8,
              222.6
            ],
            [
              116.5,
              252.6
            ]
          ]
        },
        {
          "delay": 1,
          "route": [
            [
              137,
              76.4
            ],
            [
              133.2,
              91.2
            ],
            [
              124,
              112.5
            ],
            [
              126.4,
              114.7
            ],
            [
              125.2,
              136
            ],
            [
              126.4,
              160
            ],
            [
              126.4,
              168
            ],
            [
              121.2,
              189.6
            ],
            [
              121.2,
              222.6
            ],
            [
              119.8,
              252.6
            ]
          ]
        },
        {
          "delay": 0.6,
          "route": [
            [
              135.6,
              73.6
            ],
            [
              134.6,
              97.4
            ],
            [
              132.8,
              114.7
            ],
            [
              128.8,
              113.2
            ],
            [
              129,
              138
            ],
            [
              119.6,
              155.5
            ],
            [
              119.4,
              165
            ],
            [
              114.8,
              185.2
            ],
            [
              114.8,
              218.2
            ],
            [
              116.2,
              248.5
            ]
          ]
        },
        {
          "delay": 1.3,
          "route": [
            [
              138.8,
              74
            ],
            [
              140.5,
              96.2
            ],
            [
              136.2,
              116
            ],
            [
              139.2,
              117.3
            ],
            [
              134.6,
              138.5
            ],
            [
              126.4,
              155.5
            ],
            [
              126.4,
              165
            ],
            [
              121.2,
              185.2
            ],
            [
              121.2,
              218.2
            ],
            [
              119.8,
              248.5
            ]
          ]
        }
      ]
    }
  ],
  "triggers": [
    {
      "id": "Arrival_06a",
      "label": "两辆九四式追上来",
      "beat": "06a",
      "endBeat": "06a",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "circle",
        "center": [
          91.5,
          270
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Arrival_06b",
      "label": "老乡倒下，拖担架进凹口",
      "beat": "06b",
      "endBeat": "06b",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "circle",
        "center": [
          94,
          280
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Arrival_06d",
      "label": "车陷了，皮箱垫进车辙",
      "beat": "06d",
      "endBeat": "06d",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "circle",
        "center": [
          96,
          288
        ],
        "size": [
          8,
          8
        ]
      }
    },
    {
      "id": "Arrival_06f",
      "label": "捡第一捆，追到后轮放下",
      "beat": "06f",
      "endBeat": "06f",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "circle",
        "center": [
          101,
          273
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Arrival_06h",
      "label": "老耿递第二捆，炸毁后车",
      "beat": "06h",
      "endBeat": "06h",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "circle",
        "center": [
          101,
          265
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Trigger_TankEscort",
      "label": "头车护卫",
      "beat": "05a",
      "endBeat": "06e",
      "mode": "area",
      "delay": 0,
      "area": {
        "shape": "rect",
        "center": [
          58.2,
          156.8
        ],
        "size": [
          8,
          8
        ]
      }
    },
    {
      "id": "Trigger_GroundWest",
      "label": "西翼掩体跃进",
      "beat": "03h",
      "endBeat": "06f",
      "mode": "time",
      "delay": 28,
      "area": {
        "shape": "rect",
        "center": [
          25,
          71
        ],
        "size": [
          6,
          6
        ]
      }
    },
    {
      "id": "Trigger_GroundEast",
      "label": "东翼掩体跃进",
      "beat": "03h",
      "endBeat": "06g",
      "mode": "time",
      "delay": 28,
      "area": {
        "shape": "rect",
        "center": [
          25,
          71
        ],
        "size": [
          6,
          6
        ]
      }
    }
  ]
};
