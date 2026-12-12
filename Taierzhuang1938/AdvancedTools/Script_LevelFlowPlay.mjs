import {EncounterCanPlay,EncounterCutsceneAt,EncounterFirstPlayable} from "../Script_EncounterPlayPlan.mjs";
import {ENCOUNTER_DEFAULT_VARIANT_ID} from "../Data_EncounterVariants.mjs";
import {ENCOUNTER_PLAY_STARTUP} from "../Data_Tuning_EncounterPlayStartup.mjs";
import {ReadCastLibrary} from "./Script_EncounterCastLibrary.mjs";

function SetProperty(element,name,value){if(element[name]!==value)element[name]=value;}
function SetAttribute(element,name,value){if(element.getAttribute(name)!==value)element.setAttribute(name,value);}

// One dormant host per editor: Stop clears simulation, retaining loaded assets.
export class LevelFlowPlay {
  constructor({snapshot,restore,pause,toast,onState,showSource,onStart,onStop,previewDebug,getVariant}) {
    Object.assign(this,{snapshot,restore,pause,toast,onState,showSource,onStart,onStop,previewDebug,getVariant});
    this.active=false;this.paused=false;this.state=null;this.cursorTime=0;this.generation=0;
    this.button=document.getElementById("playGame");this.pauseButton=document.getElementById("pauseGame");this.stopButton=document.getElementById("stopGame");
    this.menu=document.getElementById("playGameStart");this.layout=document.getElementById("viewportLayout");
    this.debugButtons=[...document.querySelectorAll(".lfDebugTools [data-debug-tool]")];
    for(const button of this.debugButtons)button.onclick=()=>this.OpenDebugTool(button);
    this.button.onclick=()=>this.active?(this.state?.failed?this.Retry():this.Pause(false)):this.Start(this.menu.value);
    this.pauseButton.onclick=()=>this.Pause(!this.paused);this.stopButton.onclick=()=>this.Stop();
    this.releaseButton=document.getElementById("releasePlayCache");
    this.releaseButton.onclick=()=>{if(!this.active){this.DropHost();this.UpdateControls();}};
    const activity=()=>{if(!this.active&&this.frame)this.ScheduleRelease();};
    for(const event of ["pointerdown","keydown","input","wheel","visibilitychange"])
      document.addEventListener(event,activity,{capture:true,passive:true});
    document.addEventListener("freeze",()=>{if(!this.active){this.DropHost();this.UpdateControls();}});
    this.menu.onchange=()=>this.UpdateControls();
    // Keyboard events do not cross iframe boundaries. Keep an escape route
    // when a toolbar/sidebar control owns focus while the game is running.
    document.addEventListener("keydown",event=>{
      if(!this.active||!this.state?.ready||this.launching)return;
      if(event.code==="AltLeft"||event.code==="AltRight"){event.preventDefault();return;}
      if(event.repeat)return;
      if(event.code==="KeyR"&&this.state.failed){event.preventDefault();this.Retry();}
      if(event.key==="Escape"){event.preventDefault();this.Pause(!this.paused);}
    });
    document.addEventListener("keyup",event=>{
      if(!this.active||!this.state?.ready||this.launching)return;
      if(event.code!=="AltLeft"&&event.code!=="AltRight")return;
      event.preventDefault();
      if(!document.hasFocus()||this.paused||this.state.failed||(this.state.opening&&this.state.openingState?.mode!=="interactive"))return;
      if(document.activeElement?.matches?.("input, textarea"))return;
      if(document.activeElement&&document.activeElement!==this.frame)document.activeElement.blur?.();
      this.RefocusGame();
      this.frame?.contentWindow?.postMessage({type:"encounter-play-alt-release",token:this.token},location.origin);
    });
    window.addEventListener("message",e=>{
      if(!this.active||e.source!==this.frame?.contentWindow||e.origin!==location.origin||e.data?.token!==this.token)return;
      if(e.data.type==="encounter-play-ready")this.StartHost();
      if(e.data.type==="encounter-play-state"){this.state=e.data.state;this.paused=!!this.state.paused;this.onState?.(this.state);this.UpdateControls();}
      if(e.data.type==="encounter-play-warning"&&e.data.message)this.toast(e.data.message,true);
      if(e.data.type==="encounter-play-error")this.LoadError(e.data.message);
      if(e.data.type==="encounter-play-stop")this.Stop();
    });
    window.addEventListener("pagehide",()=>this.DropHost(),{once:true});this.UpdateControls();
  }
  ActiveVariant(){return this.getVariant?.()||null;}
  SetCursorTime(time){this.cursorTime=time;this.UpdateControls();}
  UpdateControls() {
    const variant=this.ActiveVariant();
    const hasOpening=!variant?.spec?.skipOpening;
    this.menu.querySelector('[value="opening"]').hidden=!hasOpening;
    if(!hasOpening&&this.menu.value==="opening")this.menu.value="beginning";
    this.menu.querySelector('[value="beginning"]').textContent=hasOpening?"从首个战斗段开始":"从关卡开头开始";
    const cutscene=this.menu.value==="opening"&&hasOpening
      ?{kind:"opening",segmentId:"01-1",handoffTime:EncounterFirstPlayable(variant||undefined)?.start||0}
      :this.menu.value==="current"?EncounterCutsceneAt(this.cursorTime,variant||undefined):null;
    const allowed=this.menu.value==="beginning"||!!cutscene||EncounterCanPlay(this.cursorTime,variant||undefined);
    SetProperty(this.button,"disabled",this.active?!this.paused&&!this.state?.failed:!allowed);
    SetProperty(this.button,"title",!allowed&&!this.active?"该镜头段暂不支持 Play":this.state?.failed?"从检查点重新开始":this.paused?"继续 Play":!this.active&&cutscene?"预览开场过场并衔接实玩":"播放");
    SetAttribute(this.button,"aria-label",this.state?.failed?"重新开始 Play":"Play");
    SetAttribute(this.button,"aria-pressed",String(this.active&&!this.paused));
    SetProperty(this.pauseButton,"disabled",!this.active||!this.state?.ready||this.launching);
    SetAttribute(this.pauseButton,"aria-pressed",String(this.paused));SetProperty(this.pauseButton,"title",this.paused?"继续":"暂停");
    SetProperty(this.stopButton,"disabled",!this.active);SetProperty(this.menu,"disabled",this.active);
    SetProperty(this.releaseButton,"hidden",this.active||!this.frame);
    const canDebug=!this.active||!!this.DebugEditor();
    for(const button of this.debugButtons){
      const label=button.getAttribute("aria-label");
      const disabled=!canDebug,labelText=`${label} · ${!this.active?"编辑器预览":disabled?"等待 Play 就绪":"当前 Play"}`;
      if(button.disabled!==disabled) button.disabled=disabled;
      if(button.title!==labelText) button.title=labelText;
    }
  }
  DebugEditor(){return this.active&&this.state?.ready&&!this.launching?this.frame?.contentWindow.Tengxian?.editor:null;}
  OpenDebugTool(button){
    if(!this.active){return this.previewDebug.Open(button.dataset.debugTool);}
    const editor=this.DebugEditor();if(!editor)return;
    const id=button.dataset.debugTool,overlay=editor.overlays.get(id);
    if(overlay?.win&&!overlay.win.closed){overlay.win.focus();return;}
    if(overlay)editor.CloseOverlay(id);
    editor.overlayError="";
    if(!editor.ToggleOverlay(id))this.toast(editor.overlayError||`${button.getAttribute("aria-label")} 打不开。`,true);
  }
  CloseDebugTools(){
    const editor=this.frame?.contentWindow.Tengxian?.editor;
    for(const button of this.debugButtons)editor?.CloseOverlay(button.dataset.debugTool);
  }
  async SceneStamp() {
    const variant=this.ActiveVariant();
    const paths=variant?.spec?.stampPaths||["Scenes/FirstLevelEncounter/Scene_FirstLevelEncounter.json","Scenes/FirstLevelEncounter/Scene_FirstLevelEncounter.height.bin",
      "Scenes/FirstLevelEncounter/Scene_FirstLevelEncounter.trench.bin","Scenes/FirstLevelEncounter/Environment_FirstLevelEncounter.json",
      "Environment/EnvPreset_FirstLevelEncounter.json","Environment/EnvPreset_FirstLevelEncounterDusk.json",
      "Scenes/FirstLevelEncounter/Data_Play.mjs","Scenes/FirstLevelEncounter/Data_LevelFlow.mjs",
      "Scenes/FirstLevelEncounter/Data_LevelFlowBeishahe.mjs","Scenes/FirstLevelEncounter/Script_LevelFlowBeishahe.mjs"];
    const castPromise=ReadCastLibrary().then(library=>JSON.stringify(library?.data.models||null)).catch(()=>"null");
    // Fast path: LocalPreview returns stat (size + mtimeNs) for every path in <1 ms instead of downloading & hashing ~14 MB.
    try {
      const res=await fetch(`/__encounter/stamp?paths=${encodeURIComponent(paths.join(","))}`,{cache:"no-store"});
      if(res.ok) {
        const data=await res.json();
        if(data?.ok&&data.stamps&&paths.every(p=>typeof data.stamps[p]==="string"&&data.stamps[p].length>0)) {
          const castStamp=await castPromise;
          return `${variant?.id||ENCOUNTER_DEFAULT_VARIANT_ID}:${paths.map(p=>data.stamps[p]).join(":")}:${castStamp}`;
        }
      }
    } catch { /* Fall back to HTTP HEAD / GET hashing on plain static servers. */ }
    const hashes=paths.map(async rel=>{
      const url=new URL("../"+rel,import.meta.url);
      const head=await fetch(url,{method:"HEAD",cache:"no-cache"}).catch(()=>null);
      if(head?.ok) {
        const tag=head.headers.get("etag")||head.headers.get("last-modified");
        const len=head.headers.get("content-length")||"";
        if(tag) return `${tag}:${len}`;
      }
      const response=await fetch(url,{cache:"no-cache"});
      if(!response.ok)throw new Error("场景读取失败："+response.status);
      const hash=await crypto.subtle.digest("SHA-256",await response.arrayBuffer());
      return [...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,"0")).join("");
    });
    hashes.push(castPromise);
    return `${variant?.id||ENCOUNTER_DEFAULT_VARIANT_ID}:${(await Promise.all(hashes)).join(":")}`;
  }
  Start(mode="current") {
    if(this.active)return false;
    const variant=this.ActiveVariant();
    this.saved=this.snapshot();
    if(mode==="opening"&&variant?.spec?.skipOpening)mode="beginning";
    const cutscene=mode==="opening"
      ?{kind:"opening",segmentId:"01-1",handoffTime:EncounterFirstPlayable(variant||undefined).start}
      :mode==="current"?EncounterCutsceneAt(this.saved.time,variant||undefined):null;
    const time=mode==="beginning"?EncounterFirstPlayable(variant||undefined).start:cutscene?cutscene.handoffTime:this.saved.time;
    if(!cutscene&&!EncounterCanPlay(time,variant||undefined)){this.saved=null;this.toast("该镜头动画段暂不支持 Play，请选择开场过场或战斗关键帧。");return false;}
    clearTimeout(this.cacheTimer);this.pause();this.token=crypto.randomUUID();this.state=null;this.paused=false;this.launching=true;
    const payload={
      token:this.token,
      variantId:variant?.id||ENCOUNTER_DEFAULT_VARIANT_ID,
      time,
      document:this.saved.document,
      ...(cutscene?{opening:true,openingSegment:cutscene.segmentId}:{}),
    };
    try{sessionStorage.setItem("tengxian1938_encounter_play_session_v1",JSON.stringify(payload));}
    catch(error){this.toast("Play 开局数据保存失败："+error.message,true);this.saved=null;return false;}
    this.previewDebug.CloseAll();
    this.active=true;this.startedAt=performance.now();this.startTime=time;this.lastLoadStep="";const generation=++this.generation;
    this.ArmLoadTimeout(generation);
    for(const option of this.layout.options)option.hidden=option.disabled=Number(option.value)>2;
    this.layout.value="1";document.body.classList.add("lfPlayingGame");
    document.querySelector("#chatPane").inert=true;document.querySelector("#flowTimeline").inert=true;
    if(this.onStart)this.onStart({variant:variant||null,document:this.saved.document,time});
    else this.showSource?.();
    this.UpdateControls();
    this.ShowLoading("正在校验场景与人物资源…");
    this.Launch(payload,generation).catch(error=>{
      if(!this.active||generation!==this.generation)return;
      this.LoadError(error.message);
    });
    return true;
  }
  ClearDeadlines() {
    clearTimeout(this.deadline);clearTimeout(this.maxDeadline);this.deadline=0;this.maxDeadline=0;
  }
  ArmLoadTimeout(generation) {
    this.ClearDeadlines();
    const stallMs=ENCOUNTER_PLAY_STARTUP.maxLoadMs;
    const totalMs=ENCOUNTER_PLAY_STARTUP.maxTotalLoadMs??stallMs*3;
    this.deadline=setTimeout(()=>this.LoadTimeout(generation),stallMs);
    this.maxDeadline=setTimeout(()=>this.LoadTimeout(generation),totalMs);
  }
  TouchLoadProgress(step) {
    if(!this.active||!step||step===this.lastLoadStep)return;
    this.lastLoadStep=step;
    if(!this.deadline)return;
    const generation=this.generation;
    clearTimeout(this.deadline);
    this.deadline=setTimeout(()=>this.LoadTimeout(generation),ENCOUNTER_PLAY_STARTUP.maxLoadMs);
  }
  LoadTimeout(generation) {
    if(!this.active||generation!==this.generation)return;
    const step=this.lastLoadStep||this.loading?.textContent?.trim()||"";
    this.Stop();
    this.toast(step?`Play 加载超时（停在：${step}），已停止；可以重新尝试。`:"Play 加载超时，已停止；可以重新尝试。",true);
  }
  ShowLoading(text) {
    if(!this.host){
      this.host=document.createElement("div");this.host.className="lfPlayHost";
      this.loading=document.createElement("div");this.loading.className="lfPlayLoading";
      this.host.append(this.loading);document.querySelector(".lfViewport").append(this.host);
    }
    this.host.className="lfPlayHost";this.host.hidden=false;
    this.loading.hidden=false;this.loading.textContent=text;
    this.TouchLoadProgress(text);
  }
  async Launch(payload,generation) {
    const stamp=await this.SceneStamp();
    if(!this.active||generation!==this.generation)return;
    const api=this.frame?.contentWindow.Tengxian?.Debug.EncounterPlay;
    if(api?.State().initialized&&!api.State().error&&!this.frame.contentWindow.Tengxian.renderer.getContext().isContextLost()&&stamp===this.cachedStamp) {
      this.ShowLoading("正在重置试玩…");
      await api.Begin(payload);
      if(!this.active||generation!==this.generation)return;
      this.launching=false;this.StartHost();return;
    }
    if(this.frame)this.DropHost();
    this.cachedStamp=stamp;
    this.ShowLoading("正在载入战斗场景…");
    const variantQuery=payload.variantId?`&variant=${encodeURIComponent(payload.variantId)}`:"";
    this.frame=document.createElement("iframe");this.frame.title="Encounter Play";this.frame.allow="autoplay; fullscreen";this.frame.src=`../index.html?encounterPlay=1${variantQuery}`;
    const frame=this.frame;
    frame.addEventListener("load",()=>{
      if(this.frame!==frame)return;
      frame.contentDocument.addEventListener("webglcontextlost",()=>{
        if(!this.active&&this.frame===frame){this.DropHost();this.UpdateControls();}
      },true);
    },{once:true});
    this.host.insertBefore(this.frame,this.loading);
    this.launching=false;this.timer=setInterval(()=>this.StartHost(),100);
  }
  StartHost() {
    if(!this.active||this.launching||!this.frame)return;
    const win=this.frame.contentWindow,game=win?.Tengxian,api=game?.Debug?.EncounterPlay;
    const step=win?.document?.getElementById("bootStep")?.textContent;
    if(step){this.loading.textContent=step;this.TouchLoadProgress(step);}
    if(step?.startsWith("启动失败")){this.LoadError(step);return;}
    if(api?.State().error){this.LoadError(api.State().error.split("\n")[0]);return;}
    if(!api?.State().ready)return;
    const button=win.document.getElementById("bootStart"),boot=win.document.getElementById("boot");
    if(!boot?.classList.contains("gone")&&button&&!button.disabled&&button.getClientRects().length)button.click();
    if(game.state.running) {
      clearInterval(this.timer);this.ClearDeadlines();this.loading.hidden=true;this.state=api.State();this.loadMs=performance.now()-this.startedAt;
      this.onState?.(this.state);this.UpdateControls();this.frame.focus();
    }
  }
  Pause(on) {
    if(!this.active||!this.state?.ready)return false;
    this.paused=this.frame.contentWindow.Tengxian.Debug.EncounterPlay.Pause(on);
    this.state=this.frame.contentWindow.Tengxian.Debug.EncounterPlay.State();this.onState?.(this.state);this.UpdateControls();
    if(!this.paused)this.frame.focus();
    return this.paused;
  }
  Retry() {
    if(!this.active||!this.state?.failed||!this.state.ready)return false;
    const api=this.frame.contentWindow.Tengxian.Debug.EncounterPlay;
    if(!api.Retry())return false;
    this.state=api.State();this.paused=!!this.state.paused;
    this.onState?.(this.state);this.UpdateControls();this.frame.focus();
    return true;
  }
  LoadError(message){
    clearInterval(this.timer);this.ClearDeadlines();this.launching=false;
    this.state={ready:false,error:message,paused:false,timelineTime:this.startTime,hints:{title:"Play 加载失败",task:message,hint:"停止后可以重试"}};
    if(this.loading)this.loading.textContent=message;
    this.onState?.(this.state);this.UpdateControls();
  }
  SetLayout(count) {
    if(!this.active)return false;
    count=count===2?2:1;this.layout.value=String(count);
    this.frame?.contentWindow.postMessage({type:"encounter-play-layout",token:this.token,count},location.origin);
    if(!this.paused&&this.state?.ready)this.frame?.focus();
    return true;
  }
  RefocusGame() {
    if(this.active&&!this.paused&&this.state?.ready)this.frame?.focus();
  }
  Stop() {
    if(!this.active)return;
    this.active=false;this.paused=false;this.launching=false;this.generation++;clearInterval(this.timer);this.ClearDeadlines();
    this.CloseDebugTools();
    const game=this.frame?.contentWindow.Tengxian,api=game?.Debug.EncounterPlay;
    if(game?.state.ready&&api?.State().initialized&&!api.State().starting&&!api.State().error){api.Suspend();this.host.hidden=true;this.host.className="lfPlayCache";this.ScheduleRelease();}
    else this.DropHost();
    sessionStorage.removeItem("tengxian1938_encounter_play_session_v1");
    for(const option of this.layout.options)option.hidden=option.disabled=false;
    document.body.classList.remove("lfPlayingGame");
    document.querySelector("#chatPane").inert=false;document.querySelector("#flowTimeline").inert=false;
    this.onStop?.();
    this.restore(this.saved);this.layout.value=String(this.saved.viewports.count);this.saved=null;this.state=null;this.UpdateControls();this.button.focus();
  }
  ScheduleRelease(){
    clearTimeout(this.cacheTimer);
    const idle=document.hidden?ENCOUNTER_PLAY_STARTUP.idleCacheMs:ENCOUNTER_PLAY_STARTUP.editorIdleCacheMs;
    this.cacheTimer=setTimeout(()=>{if(!this.active){this.DropHost();this.UpdateControls();}},idle);
  }
  DropHost(){
    clearTimeout(this.cacheTimer);
    this.CloseDebugTools();
    try{this.frame?.contentWindow.Tengxian?.Debug?.EncounterPlay?.Dispose?.();}catch{}
    if(this.frame)this.frame.src="about:blank";this.host?.remove();this.frame=null;this.host=null;this.loading=null;
  }
  Inspect(){return {active:this.active,paused:this.paused,state:this.state,savedTime:this.saved?.time??null,loadMs:this.loadMs??null,cached:!!this.frame};}
}
