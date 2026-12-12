/**
 * 一根烟柱的 backdrop 参数（交给 VfxSystem.SmokeSource 的 options.backdrop）。
 * random 依次抽两次：种子、寿命抖动（调用方的随机序列靠这个顺序保持稳定）。
 * tier 为 "middle" 时高与冠宽放大 1.5 倍。
 */
export function PlumeProfile(style, scale, random, tier = "near") {
  const size = tier === "middle" ? 1.5 : 1;
  return Object.freeze({type:style.type,frame:style.frame,seed:Math.floor(random()*0xffffffff),
    height:style.height*scale*size,baseWidth:style.base*scale,crownWidth:style.width*scale*size,
    aspect:style.aspect,opacity:style.opacity,life:style.life*(.85+random()*.3),spread:scale*.65,
    driftX:-(style.frame===3?3.5:2.4)*scale,driftZ:-.5*scale,nearFade:2.4});
}
