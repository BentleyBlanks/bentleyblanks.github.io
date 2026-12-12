import { FLARE_NIGHT_PROFILES, FLARE_PHOTOMETRY } from "./Data_Tuning_FlareEffects.mjs";

export function FlareSceneScaleFor(profile){
  return FLARE_NIGHT_PROFILES.includes(profile)?FLARE_PHOTOMETRY.nightScale:FLARE_PHOTOMETRY.dayScale;
}
