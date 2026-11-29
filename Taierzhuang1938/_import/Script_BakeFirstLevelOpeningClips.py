# Batch BlenderMCP baker for Level 1 Opening & Japanese Interrogation skeletal animations.
#
# Run via BlenderMCP (headless batch, zero lingering Blender processes):
#   node scripts/Script_BlenderMcp.mjs start --batch Taierzhuang1938/_import/Script_BakeFirstLevelOpeningClips.py --task BakeFirstLevelOpeningClips
#
# Design contract (drop-in replacement for video-to-skeleton exports):
#   - Every clip uses the canonical 65-bone Mixamo X Bot armature ("Armature", no "mixamorig:" prefix,
#     30 fps, Y-up glTF GLB, exact same node hierarchy & track layout as Animation_Mixamo_*.glb and
#     Animation_Claude_*.glb).
#   - Runtime GLBs are written to Taierzhuang1938/Animation/Mixamo/Animation_Opening_<Name>.glb.
#   - Editable Blender source scenes (.blend) are saved outside the git repository at:
#       C:\Users\Bentl\OneDrive\AI\Models\Blender\Taierzhuang1938\FirstLevelOpening\Opening_<Name>.blend
#   - Later, replacing any clip with a GVHMR / SOMA / MotionWorkbench video-to-skeleton retargeted GLB
#     only requires overwriting Animation_Opening_<Name>.glb with the same filename (and updating
#     duration in Data_MixamoLibrary.json if desired).

import bpy
import json
import math
import os
from mathutils import Matrix, Quaternion, Vector

PREFIX = "mixamorig:"
FPS = 30
HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.normpath(os.path.join(HERE, ".."))
RAW_DIR = os.path.join(HERE, "Mixamo", "Raw")
OUT_GLB_DIR = os.path.join(PROJECT_DIR, "Animation", "Mixamo")
def _resolve_blend_dir():
    for root in (
        r"C:\Users\Bentl\OneDrive\AI\Models\Blender",
        os.path.join(os.path.expanduser("~"), "OneDrive", "AI", "Models", "Blender"),
    ):
        probe = os.path.dirname(os.path.dirname(os.path.dirname(root)))
        if os.path.isdir(probe):
            try:
                target = os.path.join(root, "Taierzhuang1938", "FirstLevelOpening")
                os.makedirs(target, exist_ok=True)
                return target
            except OSError:
                pass
    target = os.path.join(HERE, "Mixamo", "Authored", "FirstLevelOpening")
    os.makedirs(target, exist_ok=True)
    return target

OUT_BLEND_DIR = _resolve_blend_dir()
REPORT_PATH = os.path.normpath(os.path.join(PROJECT_DIR, "..", "tmp", "FirstLevelOpeningClipsBakeReport.json"))
AUTHOR = "Antigravity BlenderMCP"


def clamp01(x):
    return 0.0 if x <= 0.0 else (1.0 if x >= 1.0 else x)


def smooth(x):
    t = clamp01(x)
    return t * t * (3.0 - 2.0 * t)


def pulse(t, t0, t1, t2, t3):
    """Smooth trapezoid envelope: 0 -> 1 on [t0,t1], hold 1 on [t1,t2], 1 -> 0 on [t2,t3]."""
    if t <= t0 or t >= t3:
        return 0.0
    if t < t1:
        return smooth((t - t0) / max(t1 - t0, 1e-6))
    if t <= t2:
        return 1.0
    return 1.0 - smooth((t - t2) / max(t3 - t2, 1e-6))


def ramp(t, t0, t1):
    """Smooth step from 0 to 1 over [t0, t1]."""
    if t <= t0:
        return 0.0
    if t >= t1:
        return 1.0
    return smooth((t - t0) / max(t1 - t0, 1e-6))


def load_base_fbx(stem, total_frames):
    """Load a raw Mixamo FBX clip, strip mixamorig: prefix, remove meshes, set frame range."""
    fbx_path = os.path.join(RAW_DIR, f"Animation_Mixamo_{stem}.fbx")
    if not os.path.exists(fbx_path):
        raise FileNotFoundError(f"Missing raw Mixamo FBX: {fbx_path}")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(
        filepath=fbx_path,
        automatic_bone_orientation=False,
        ignore_leaf_bones=False,
    )
    arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    for bone in arm.data.bones:
        if bone.name.startswith(PREFIX):
            bone.name = bone.name[len(PREFIX):]
    arm.name = "Armature"
    for obj in list(bpy.data.objects):
        if obj.type == "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    src_start, src_end = arm.animation_data.action.frame_range
    src_len = max(1, int(round(src_end - src_start)))
    scene.frame_start = 1
    scene.frame_end = int(total_frames)
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return arm, int(round(src_start)), src_len


def sample_base_pose_series(arm, src_start, src_len, total_frames, loop_base=True):
    """Sample all pose bone local locations/rotations from the base FBX over 1..total_frames."""
    scene = bpy.context.scene
    bone_names = [pb.name for pb in arm.pose.bones]
    series = []
    for f in range(1, total_frames + 1):
        if loop_base:
            sf = src_start + ((f - 1) % max(1, src_len))
        else:
            # Stretch or clamp cleanly across source range
            u = (f - 1) / max(1, total_frames - 1)
            sf = src_start + int(round(u * src_len))
            sf = min(src_start + src_len, max(src_start, sf))
        scene.frame_set(sf)
        frame_data = {}
        for name in bone_names:
            pb = arm.pose.bones[name]
            frame_data[name] = (pb.location.copy(), pb.rotation_quaternion.copy())
        series.append(frame_data)
    return bone_names, series


def build_character_axes(arm):
    """Measure character world Right, Forward, Up axes in Blender Z-up space from rest skeleton."""
    bones = arm.data.bones
    p_l = arm.matrix_world @ bones["LeftArm"].head_local
    p_r = arm.matrix_world @ bones["RightArm"].head_local
    p_hips = arm.matrix_world @ bones["Hips"].head_local
    p_head = arm.matrix_world @ bones["Head"].head_local
    up = (p_head - p_hips)
    up.x = 0.0
    up.y = 0.0
    up = Vector((0.0, 0.0, 1.0)) if up.length < 1e-4 else up.normalized()
    right = (p_r - p_l)
    right.z = 0.0
    right.normalize()
    # right x up points forward if right=+X, up=+Z -> (0,-1,0) = -Y, which is Mixamo forward in Blender!
    fwd = right.cross(up).normalized()
    return right, fwd, up


def world_delta_to_bone_local(arm, bone_name, axis_world, angle_deg):
    """Convert a desired world-space axis-angle delta into pose-bone local quaternion delta."""
    if abs(angle_deg) < 1e-4:
        return Quaternion((1.0, 0.0, 0.0, 0.0))
    bone = arm.data.bones[bone_name]
    bone_world_rot = (arm.matrix_world.to_3x3() @ bone.matrix_local.to_3x3()).normalized()
    local_axis = bone_world_rot.inverted() @ axis_world
    if local_axis.length < 1e-6:
        return Quaternion((1.0, 0.0, 0.0, 0.0))
    local_axis.normalize()
    return Quaternion(local_axis, math.radians(angle_deg))


def compose_world_rot(arm, bone_name, axes, pitch=0.0, yaw=0.0, roll=0.0):
    """Compose pitch (around character Right: + = lean forward/nod down), yaw (around Up: + = turn left),
    roll (around Forward: + = tilt right) into a bone-local delta quaternion."""
    right, fwd, up = axes
    q = Quaternion((1.0, 0.0, 0.0, 0.0))
    if abs(yaw) > 1e-4:
        q = q @ world_delta_to_bone_local(arm, bone_name, up, yaw)
    if abs(pitch) > 1e-4:
        q = q @ world_delta_to_bone_local(arm, bone_name, right, pitch)
    if abs(roll) > 1e-4:
        q = q @ world_delta_to_bone_local(arm, bone_name, fwd, roll)
    return q


def world_offset_to_hips_local(arm, offset_world):
    """Convert a world-space Hips displacement (metres) into Hips pose-bone local translation."""
    bone = arm.data.bones["Hips"]
    m_world = (arm.matrix_world @ bone.matrix_local).to_3x3()
    return m_world.inverted() @ offset_world


def apply_and_export(spec):
    name = spec["name"]
    stem = f"Animation_Opening_{name}"
    total_frames = int(round(spec["duration"] * FPS))
    arm, src_start, src_len = load_base_fbx(spec["base"], total_frames)
    axes = build_character_axes(arm)
    right, fwd, up = axes
    bone_names, series = sample_base_pose_series(
        arm, src_start, src_len, total_frames, loop_base=spec.get("loop_base", True)
    )

    # Create a brand-new clean Action so every frame 1..total_frames has crisp sampled keys
    new_action = bpy.data.actions.new(name=stem)
    arm.animation_data.action = new_action
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = total_frames

    pose_fn = spec["pose"]
    for idx in range(total_frames):
        frame = idx + 1
        t = idx / float(FPS)
        u = idx / float(max(1, total_frames - 1))
        base_frame = series[idx]
        deltas, hips_shift_world = pose_fn(t, u, spec["duration"])

        for bname in bone_names:
            pb = arm.pose.bones[bname]
            loc, rot = base_frame[bname]
            if bname == "Hips" and hips_shift_world is not None:
                shift_w = (
                    right * hips_shift_world[0]
                    + fwd * hips_shift_world[1]
                    + up * hips_shift_world[2]
                )
                pb.location = loc + world_offset_to_hips_local(arm, shift_w)
            else:
                pb.location = loc
            if bname in deltas:
                p, y, r = deltas[bname]
                dq = compose_world_rot(arm, bname, axes, pitch=p, yaw=y, roll=r)
                pb.rotation_quaternion = (rot @ dq).normalized()
            else:
                pb.rotation_quaternion = rot
            pb.keyframe_insert("location", frame=frame)
            pb.keyframe_insert("rotation_quaternion", frame=frame)
            pb.scale = (1.0, 1.0, 1.0)
            pb.keyframe_insert("scale", frame=frame)

    # Save editable .blend outside git repo
    os.makedirs(OUT_BLEND_DIR, exist_ok=True)
    blend_path = os.path.join(OUT_BLEND_DIR, f"Opening_{name}.blend")
    meta = {
        "author": AUTHOR,
        "basedOn": f"Animation_Mixamo_{spec['base']}",
        "label": spec["label"],
        "category": spec["category"],
        "hold": spec["hold"],
        "loop": spec["loop"],
        "duration": round(spec["duration"], 3),
        "note": spec["note"],
        "replaceableBy": "video-to-skeleton retargeted XBot GLB",
        "script": "Taierzhuang1938/_import/Script_BakeFirstLevelOpeningClips.py",
        "blend": blend_path,
    }
    scene["tz_authored"] = json.dumps(meta, ensure_ascii=False)
    bpy.ops.wm.save_as_mainfile(filepath=blend_path, compress=True)

    # Export clean standalone XBot GLB (exact same flags as Script_MixamoAuthorKit.py)
    os.makedirs(OUT_GLB_DIR, exist_ok=True)
    glb_path = os.path.join(OUT_GLB_DIR, f"{stem}.glb")
    bpy.ops.object.select_all(action="DESELECT")
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=glb_path,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="ACTIVE_ACTIONS",
        export_force_sampling=True,
        export_skins=True,
        export_yup=True,
        export_apply=False,
        export_extras=True,
    )
    size_kb = os.path.getsize(glb_path) / 1024.0
    print(f"[OpeningBake] wrote {stem}.glb ({total_frames}f / {spec['duration']:.2f}s, {size_kb:.1f} KB)")
    return {
        "id": f"Opening{name}",
        "file": f"{stem}.glb",
        "blend": blend_path,
        "frames": total_frames,
        "duration": round((total_frames - 1) / float(FPS), 3),
        "targetDuration": spec["duration"],
        "sizeBytes": os.path.getsize(glb_path),
        "label": spec["label"],
        "category": spec["category"],
        "hold": spec["hold"],
        "loop": spec["loop"],
        "note": spec["note"],
        "base": f"Animation_Mixamo_{spec['base']}",
    }


# ---------------------------------------------------------------------------
# Procedural-keyframed performance curves on top of grounded Mixamo base clips.
# Convention in pose_fn(t, u, dur):
#   deltas[bone] = (pitch_deg, yaw_deg, roll_deg) in character world frame:
#     pitch + = forward/down nod or forward lean;  pitch - = tilt back/look up
#     yaw   + = turn left;                         yaw   - = turn right
#     roll  + = tilt right;                        roll  - = tilt left
#   hips_shift_world = (right_m, forward_m, up_m) or None


def pose_yaowa_count_shells(t, u, dur):
    # Nervous crouch listening to shells above, counting on right fingers (3 beats)
    c1 = pulse(t, 0.3, 0.7, 1.0, 1.3)
    c2 = pulse(t, 1.4, 1.8, 2.1, 2.4)
    c3 = pulse(t, 2.5, 2.9, 3.3, 3.7)
    flinch = pulse(t, 2.2, 2.35, 2.45, 2.8)
    lift = pulse(t, 0.15, 0.5, 3.4, 3.9)
    count_bob = 14.0 * (c1 + c2 + c3)
    return {
        "Spine": (8.0 + 10.0 * flinch, 4.0 * math.sin(u * math.tau), 0.0),
        "Spine1": (6.0 + 12.0 * flinch, 0.0, 0.0),
        "Neck": (-8.0 + 14.0 * flinch, -10.0 + 8.0 * c2, 0.0),
        "Head": (-14.0 + 18.0 * flinch + 6.0 * c1, -12.0 + 12.0 * c3, -5.0 * c1),
        "RightArm": (-38.0 * lift - count_bob * 0.4, 18.0 * lift, -15.0 * lift),
        "RightForeArm": (-45.0 * lift - count_bob, 10.0 * lift, 0.0),
        "RightHand": (-15.0 * c1 - 20.0 * c2 - 25.0 * c3, 0.0, 12.0 * lift),
        "LeftArm": (-12.0 * flinch, 0.0, 8.0 * flinch),
    }, (0.0, 0.0, -0.04 * flinch)


def pose_he_nap_grumble(t, u, dur):
    # Slouching against wall napping, irritably waving right hand at Yaowa
    slouch = 1.0 - 0.35 * pulse(t, 1.2, 1.7, 3.0, 3.7)
    wave = pulse(t, 1.1, 1.45, 2.8, 3.4)
    flick = math.sin(max(0.0, t - 1.3) * 8.0) * wave
    return {
        "Spine": (-12.0 * slouch, -8.0 * wave, 4.0 * slouch),
        "Spine1": (-10.0 * slouch, -10.0 * wave, 0.0),
        "Head": (18.0 * slouch - 24.0 * wave, -24.0 * wave, 6.0 * slouch),
        "RightShoulder": (0.0, -10.0 * wave, -8.0 * wave),
        "RightArm": (-52.0 * wave, -16.0 * wave + 18.0 * flick, -22.0 * wave),
        "RightForeArm": (-42.0 * wave + 22.0 * flick, 0.0, 0.0),
        "RightHand": (-10.0 * wave, 0.0, 28.0 * flick),
    }, None


def pose_donggua_nudge_pack(t, u, dur):
    # Push Shunzi's shoulder, glance anxiously at doorway (Luo), jerk chin & point down at pack
    nudge = pulse(t, 0.15, 0.45, 0.75, 1.1)
    glance = pulse(t, 0.95, 1.25, 1.65, 2.0)
    chin = pulse(t, 1.9, 2.25, 2.9, 3.35)
    return {
        "Spine": (10.0 * nudge + 14.0 * chin, 12.0 * nudge - 18.0 * glance + 8.0 * chin, 0.0),
        "Spine1": (8.0 * chin, 10.0 * nudge - 20.0 * glance + 6.0 * chin, 0.0),
        "Neck": (6.0 * chin, -24.0 * glance + 10.0 * chin, 0.0),
        "Head": (14.0 * chin - 6.0 * glance, -32.0 * glance + 16.0 * chin, -8.0 * chin),
        "RightArm": (-56.0 * nudge - 35.0 * chin, 24.0 * nudge - 10.0 * chin, -12.0 * nudge),
        "RightForeArm": (-28.0 * nudge - 22.0 * chin, 0.0, 0.0),
        "LeftArm": (-18.0 * chin, -12.0 * chin, 10.0 * chin),
    }, (0.0, 0.08 * nudge + 0.06 * chin, 0.0)


def pose_liu_toss_clips(t, u, dur):
    # Reach into ammo box, toss 3 stripper clips forward, slap box lid shut
    grab = pulse(t, 0.15, 0.5, 0.85, 1.15)
    toss = pulse(t, 1.05, 1.35, 1.65, 2.05)
    shut = pulse(t, 2.25, 2.55, 2.85, 3.35)
    return {
        "Spine": (18.0 * grab + 10.0 * toss + 20.0 * shut, -12.0 * grab + 14.0 * toss, 0.0),
        "Spine1": (14.0 * grab + 14.0 * shut, -8.0 * grab + 10.0 * toss, 0.0),
        "Head": (18.0 * grab - 8.0 * toss + 16.0 * shut, 10.0 * toss, 0.0),
        "RightArm": (-25.0 * grab - 68.0 * toss - 42.0 * shut, 15.0 * toss, -12.0 * toss),
        "RightForeArm": (-45.0 * grab - 15.0 * toss - 35.0 * shut, 0.0, 0.0),
        "LeftArm": (-28.0 * grab - 38.0 * shut, -10.0 * shut, 12.0 * shut),
        "LeftForeArm": (-40.0 * grab - 35.0 * shut, 0.0, 0.0),
    }, (0.0, 0.06 * toss, -0.05 * grab - 0.05 * shut)


def pose_runner_breach_report(t, u, dur):
    # Panting forward lean, bracing on doorway timber, jabbing arm urgently back toward east breach
    lean = pulse(t, 0.05, 0.4, 2.7, 3.15)
    point1 = pulse(t, 0.45, 0.8, 1.45, 1.85)
    point2 = pulse(t, 1.9, 2.2, 2.7, 3.05)
    pant = math.sin(t * 9.0) * 3.5 * lean
    return {
        "Spine": (18.0 * lean + pant, -14.0 * point1 + 10.0 * point2, 0.0),
        "Spine1": (12.0 * lean, -10.0 * point1 + 8.0 * point2, 0.0),
        "Head": (-10.0 * lean, -16.0 * point1 + 14.0 * point2, 0.0),
        "RightArm": (-62.0 * point1 - 48.0 * point2, -32.0 * point1 + 12.0 * point2, -18.0 * point1),
        "RightForeArm": (-20.0 * point1 - 28.0 * point2, 0.0, 0.0),
        "LeftArm": (-48.0 * lean, 16.0 * lean, 14.0 * lean),
        "LeftForeArm": (-36.0 * lean, 0.0, 0.0),
    }, (0.0, 0.08 * lean, -0.06 * lean)


def pose_luo_command_retreat(t, u, dur):
    # Peer out doorway, decisive sweeping arm wave ordering squad out, glance back shouting at Shunzi/Donggua
    peer = pulse(t, 0.1, 0.45, 0.9, 1.3)
    wave = pulse(t, 0.95, 1.3, 2.1, 2.5)
    beckon_back = pulse(t, 2.35, 2.65, 3.1, 3.35)
    sweep = math.sin(max(0.0, t - 1.0) * 5.2) * wave
    return {
        "Spine": (10.0 * peer + 6.0 * wave, 14.0 * peer - 28.0 * beckon_back, 0.0),
        "Spine1": (8.0 * peer, 10.0 * peer - 24.0 * beckon_back, 0.0),
        "Head": (-6.0 * peer, 18.0 * peer - 36.0 * beckon_back, 0.0),
        "LeftShoulder": (0.0, 12.0 * wave, 10.0 * wave),
        "LeftArm": (-82.0 * wave - 55.0 * beckon_back, 28.0 * sweep - 22.0 * beckon_back, 22.0 * wave),
        "LeftForeArm": (-32.0 * wave - 40.0 * beckon_back, 0.0, 0.0),
    }, (0.0, 0.06 * peer, 0.0)


def pose_donggua_whisper(t, u, dur):
    # Alone in dugout: grab Shunzi's forearm, shoot nervous glance at doorway, lean close ear-to-ear whispering
    lean = pulse(t, 0.15, 0.6, 4.35, 4.9)
    door_check = pulse(t, 1.5, 1.85, 2.3, 2.7)
    emph = pulse(t, 2.9, 3.25, 3.9, 4.35)
    nod = math.sin(t * 5.5) * 4.0 * lean
    return {
        "Spine": (20.0 * lean + 6.0 * emph, 12.0 * lean - 22.0 * door_check, -6.0 * lean),
        "Spine1": (16.0 * lean, 10.0 * lean - 20.0 * door_check, -5.0 * lean),
        "Neck": (6.0 * lean, -24.0 * door_check + 10.0 * emph, 0.0),
        "Head": (8.0 * lean + nod, -36.0 * door_check + 16.0 * emph, -8.0 * lean),
        "RightArm": (-48.0 * lean - 12.0 * emph, 26.0 * lean, -10.0 * lean),
        "RightForeArm": (-42.0 * lean, 0.0, 0.0),
        "LeftArm": (-30.0 * emph, -12.0 * emph, 8.0 * emph),
        "LeftForeArm": (-45.0 * emph, 0.0, 0.0),
    }, (0.0, 0.12 * lean, -0.03 * lean)


def pose_donggua_dive_blast(t, u, dur):
    # Beckon Shunzi, snap head up at incoming shell shriek, dive flat covering head
    beckon = pulse(t, 0.05, 0.25, 0.65, 0.9)
    shriek = pulse(t, 0.85, 1.05, 1.25, 1.45)
    dive = ramp(t, 1.2, 2.0)
    return {
        "Hips": (68.0 * dive, 0.0, 0.0),
        "Spine": (-12.0 * shriek + 24.0 * dive, -22.0 * beckon, 0.0),
        "Spine1": (-10.0 * shriek + 18.0 * dive, -16.0 * beckon, 0.0),
        "Head": (-34.0 * shriek + 25.0 * dive, -28.0 * beckon, 0.0),
        "RightArm": (-72.0 * beckon - 95.0 * dive, -20.0 * beckon, -24.0 * dive),
        "RightForeArm": (-38.0 * beckon - 75.0 * dive, 0.0, 0.0),
        "LeftArm": (-88.0 * dive, 14.0 * dive, 26.0 * dive),
        "LeftForeArm": (-78.0 * dive, 0.0, 0.0),
        "LeftUpLeg": (-38.0 * dive, 0.0, 0.0),
        "RightUpLeg": (-32.0 * dive, 0.0, 0.0),
    }, (0.0, 0.45 * dive, -0.58 * dive)


def pose_wounded_nra_bayoneted(t, u, dur):
    # Crawling desperately in mud, pinned & stabbed at t=1.2s, violent arch/spasm, collapses limp
    struggle = pulse(t, 0.0, 0.25, 1.05, 1.25)
    stab_arch = pulse(t, 1.18, 1.38, 1.75, 2.25)
    dead = ramp(t, 2.05, 2.95)
    writhe = math.sin(t * 14.0) * 10.0 * stab_arch
    return {
        "Spine": (-18.0 * struggle - 26.0 * stab_arch + 12.0 * dead, writhe, 0.0),
        "Spine1": (-16.0 * struggle - 22.0 * stab_arch + 10.0 * dead, -writhe, 0.0),
        "Head": (-28.0 * struggle - 32.0 * stab_arch + 24.0 * dead, 22.0 * dead + writhe, 18.0 * dead),
        "RightArm": (-45.0 * struggle - 65.0 * stab_arch + 10.0 * dead, 20.0 * stab_arch, -32.0 * dead),
        "LeftArm": (-52.0 * struggle - 58.0 * stab_arch + 12.0 * dead, -18.0 * stab_arch, 30.0 * dead),
        "RightForeArm": (-42.0 * stab_arch, 0.0, 0.0),
        "LeftForeArm": (-46.0 * stab_arch, 0.0, 0.0),
    }, (0.0, 0.06 * struggle, -0.10 * dead)


def pose_ija_yi_kill_wounded(t, u, dur):
    # Cold step forward, pin back with left foot, brutal downward bayonet thrust, withdraw & flick blood
    step_in = pulse(t, 0.1, 0.55, 2.3, 2.9)
    thrust = pulse(t, 0.85, 1.15, 1.55, 2.0)
    flick = pulse(t, 2.2, 2.45, 2.75, 3.15)
    flick_osc = math.sin(max(0.0, t - 2.2) * 12.0) * flick
    return {
        "Spine": (26.0 * step_in + 22.0 * thrust, -14.0 * thrust + 14.0 * flick_osc, 0.0),
        "Spine1": (20.0 * step_in + 16.0 * thrust, -10.0 * thrust, 0.0),
        "Head": (32.0 * step_in + 16.0 * thrust, 8.0 * flick_osc, 0.0),
        "RightArm": (32.0 * thrust - 24.0 * flick, 18.0 * thrust + 20.0 * flick_osc, -12.0 * thrust),
        "RightForeArm": (-18.0 * step_in + 24.0 * thrust - 28.0 * flick, 0.0, 0.0),
        "LeftArm": (28.0 * thrust - 20.0 * flick, -14.0 * thrust + 16.0 * flick_osc, 10.0 * thrust),
        "LeftForeArm": (-15.0 * step_in + 22.0 * thrust, 0.0, 0.0),
        "LeftUpLeg": (-22.0 * step_in, 0.0, 0.0),
        "LeftLeg": (28.0 * step_in, 0.0, 0.0),
    }, (0.0, 0.18 * step_in + 0.12 * thrust, -0.06 * thrust)


def pose_officer_order_interrogate(t, u, dur):
    # Cold upright Japanese officer gazing toward rear trench, curt right-hand wave ordering interpreter
    order = pulse(t, 0.55, 0.95, 2.45, 3.15)
    chin_turn = pulse(t, 0.4, 0.8, 2.6, 3.2)
    return {
        "Spine": (-4.0, -6.0 * chin_turn, 0.0),
        "Spine1": (-4.0, -8.0 * chin_turn, 0.0),
        "Head": (-6.0, -18.0 * chin_turn, 0.0),
        "RightShoulder": (0.0, -8.0 * order, -8.0 * order),
        "RightArm": (-62.0 * order, -14.0 * order, -18.0 * order),
        "RightForeArm": (-24.0 * order, 0.0, 0.0),
        "RightHand": (-14.0 * order, 0.0, 10.0 * order),
        "LeftArm": (8.0, 12.0, 10.0),
        "LeftForeArm": (-35.0, 0.0, 0.0),
    }, None


def pose_interpreter_interrogate_slap(t, u, dur):
    # 0.0-0.9s obsequious bow to officer -> 1.0-2.8s lunge down grabbing Donggua's collar shouting
    # -> 3.0-3.7s recoil & wipe spit off face -> 3.8-4.4s enraged backhand slap -> 4.6-5.5s groveling bow back to officer
    bow1 = pulse(t, 0.05, 0.35, 0.65, 0.95)
    grab = pulse(t, 1.0, 1.35, 2.65, 3.0)
    wipe = pulse(t, 3.05, 3.3, 3.65, 3.9)
    slap_wind = pulse(t, 3.85, 4.02, 4.08, 4.22)
    slap_hit = pulse(t, 4.12, 4.25, 4.42, 4.7)
    bow2 = pulse(t, 4.75, 5.05, 5.35, 5.55)
    shake_collar = math.sin(max(0.0, t - 1.3) * 11.0) * 8.0 * grab
    return {
        "Spine": (28.0 * bow1 + 26.0 * grab - 10.0 * wipe + 14.0 * slap_hit + 26.0 * bow2,
                  -22.0 * bow1 + 10.0 * grab - 26.0 * slap_wind + 34.0 * slap_hit - 32.0 * bow2, 0.0),
        "Spine1": (20.0 * bow1 + 18.0 * grab + 10.0 * slap_hit + 18.0 * bow2,
                   -12.0 * bow1 - 20.0 * slap_wind + 28.0 * slap_hit - 22.0 * bow2, 0.0),
        "Head": (18.0 * bow1 + 12.0 * grab - 18.0 * wipe + 16.0 * bow2,
                 -16.0 * bow1 + shake_collar * 0.5 + 16.0 * slap_hit - 24.0 * bow2, -10.0 * wipe),
        "RightArm": (-58.0 * grab - 92.0 * wipe - 65.0 * slap_wind - 74.0 * slap_hit,
                     14.0 * grab + 28.0 * wipe - 52.0 * slap_wind + 48.0 * slap_hit,
                     -16.0 * slap_wind - 28.0 * slap_hit),
        "RightForeArm": (-38.0 * grab - 96.0 * wipe - 48.0 * slap_wind - 18.0 * slap_hit, 0.0, 0.0),
        "LeftArm": (-56.0 * grab, -12.0 * grab, 10.0 * grab),
        "LeftForeArm": (-42.0 * grab + shake_collar, 0.0, 0.0),
    }, (0.0, 0.16 * grab + 0.12 * slap_hit - 0.08 * wipe, -0.14 * grab - 0.06 * bow1)


def pose_donggua_spit_defiant(t, u, dur):
    # Kneeling captive: glare up fiercely -> thrust head forward spitting blood at t=2.7s ->
    # head violently snapped right on slap at t=4.25s -> stubbornly wrenches head back glaring
    glare = pulse(t, 0.2, 0.6, 2.4, 2.7)
    spit_back = pulse(t, 2.25, 2.55, 2.65, 2.8)
    spit_fwd = pulse(t, 2.72, 2.9, 3.2, 3.6)
    slapped = pulse(t, 4.2, 4.35, 4.75, 5.2)
    defy_back = ramp(t, 5.0, 5.45)
    return {
        "Spine": (-10.0 * glare - 14.0 * spit_back + 22.0 * spit_fwd - 8.0 * slapped,
                  -28.0 * slapped + 10.0 * defy_back, 16.0 * slapped),
        "Spine1": (-8.0 * glare + 16.0 * spit_fwd, -24.0 * slapped + 8.0 * defy_back, 14.0 * slapped),
        "Neck": (-10.0 * spit_back + 14.0 * spit_fwd, -34.0 * slapped + 10.0 * defy_back, 12.0 * slapped),
        "Head": (-20.0 * glare - 22.0 * spit_back + 26.0 * spit_fwd - 10.0 * defy_back,
                 -52.0 * slapped + 14.0 * defy_back, 22.0 * slapped),
        "RightArm": (22.0, -14.0, 12.0),
        "LeftArm": (22.0, 14.0, -12.0),
        "RightForeArm": (-52.0, 0.0, 0.0),
        "LeftForeArm": (-52.0, 0.0, 0.0),
    }, (0.0, 0.14 * spit_fwd - 0.08 * slapped, 0.0)


def pose_officer_slap_recruit(t, u, dur):
    # Violent backhand slap knocking recruit's helmet askew (t=0.7s) -> grab recruit's collar face-to-face
    # shouting "not human, pigs!" (1.3-3.4s) -> shove recruit forward & point sharply at Donggua (3.5-4.7s)
    wind = pulse(t, 0.15, 0.45, 0.55, 0.72)
    slap = pulse(t, 0.62, 0.78, 1.0, 1.25)
    collar = pulse(t, 1.25, 1.55, 3.25, 3.6)
    shove = pulse(t, 3.5, 3.78, 4.1, 4.55)
    rant = math.sin(max(0.0, t - 1.5) * 10.0) * 6.0 * collar
    return {
        "Spine": (8.0 * slap + 18.0 * collar + 22.0 * shove,
                  -30.0 * wind + 38.0 * slap + 12.0 * collar + 16.0 * shove, 0.0),
        "Spine1": (8.0 * slap + 14.0 * collar + 16.0 * shove,
                   -24.0 * wind + 32.0 * slap + rant * 0.6, 0.0),
        "Head": (-6.0 * collar + rant, -16.0 * wind + 24.0 * slap + rant, 0.0),
        "RightArm": (-76.0 * wind - 82.0 * slap - 72.0 * collar - 86.0 * shove,
                     -58.0 * wind + 56.0 * slap + 18.0 * collar - 10.0 * shove,
                     -24.0 * wind - 22.0 * slap),
        "RightForeArm": (-52.0 * wind - 12.0 * slap - 36.0 * collar - 10.0 * shove, 0.0, 0.0),
        "LeftArm": (-64.0 * collar - 62.0 * shove, -22.0 * collar, 14.0 * collar),
        "LeftForeArm": (-42.0 * collar - 14.0 * shove, 0.0, 0.0),
    }, (0.0, 0.14 * slap + 0.18 * collar + 0.24 * shove, 0.0)


def pose_recruit_tremble(t, u, dur):
    # Trembling holding rifle -> reeling left/back from violent slap (t=0.75s) ->
    # cowering during tirade -> snapping rigid desperate salute/scream "Hai!!" (3.6-4.7s)
    tremble_amp = (1.0 - ramp(t, 3.6, 4.1))
    shiver = math.sin(t * 28.0) * 4.5 * tremble_amp
    slapped = pulse(t, 0.72, 0.9, 1.45, 2.0)
    cower = pulse(t, 1.5, 1.9, 3.35, 3.7)
    snap = ramp(t, 3.65, 4.1)
    return {
        "Spine": (10.0 * cower - 10.0 * snap, 26.0 * slapped + shiver * 0.4, -14.0 * slapped),
        "Spine1": (12.0 * cower - 8.0 * snap, 20.0 * slapped - shiver * 0.4, -12.0 * slapped),
        "Head": (14.0 * cower - 12.0 * snap, 48.0 * slapped + shiver, -24.0 * slapped),
        "RightArm": (-18.0 * snap + shiver, shiver * 0.8, 0.0),
        "LeftArm": (-22.0 * snap - shiver, -shiver * 0.8, 0.0),
        "RightForeArm": (-18.0 * cower - 14.0 * snap + shiver * 1.2, 0.0, 0.0),
        "LeftForeArm": (-18.0 * cower - 14.0 * snap - shiver * 1.2, 0.0, 0.0),
    }, (0.0, -0.14 * slapped + 0.10 * snap, -0.06 * cower)


def pose_recruit_double_stab(t, u, dur):
    # Frantic lunging first stab (hits shoulder at 0.9s) -> recoils on officer bark (1.5-2.2s) ->
    # brutal deep second stab into gut (2.6-3.4s) -> pulls bayonet out & swings point toward player (4.0-5.3s)
    stab1 = pulse(t, 0.3, 0.72, 1.05, 1.5)
    recoil = pulse(t, 1.45, 1.75, 2.15, 2.45)
    stab2 = pulse(t, 2.45, 2.85, 3.35, 3.85)
    turn_player = ramp(t, 4.0, 5.1)
    return {
        "Spine": (24.0 * stab1 - 8.0 * recoil + 34.0 * stab2 + 12.0 * turn_player,
                  -12.0 * stab1 + 14.0 * recoil - 16.0 * stab2 + 34.0 * turn_player, 0.0),
        "Spine1": (18.0 * stab1 + 26.0 * stab2, -10.0 * stab2 + 22.0 * turn_player, 0.0),
        "Head": (12.0 * stab1 - 14.0 * recoil + 20.0 * stab2 - 6.0 * turn_player,
                 18.0 * recoil + 26.0 * turn_player, 0.0),
        "RightArm": (-32.0 * stab1 + 24.0 * recoil - 48.0 * stab2 - 22.0 * turn_player,
                     16.0 * stab1 + 20.0 * stab2, -10.0 * stab2),
        "RightForeArm": (28.0 * stab1 - 40.0 * recoil + 34.0 * stab2 - 14.0 * turn_player, 0.0, 0.0),
        "LeftArm": (-28.0 * stab1 + 18.0 * recoil - 44.0 * stab2 - 20.0 * turn_player,
                    -14.0 * stab2, 10.0 * stab2),
        "LeftForeArm": (26.0 * stab1 - 32.0 * recoil + 32.0 * stab2, 0.0, 0.0),
    }, (0.0, 0.24 * stab1 - 0.10 * recoil + 0.34 * stab2 + 0.14 * turn_player, -0.05 * stab1 - 0.10 * stab2)


def pose_donggua_stabbed_collapse(t, u, dur):
    # First shoulder stab recoil (0.8s) -> defiant yell -> second gut stab (2.9s) ->
    # agonizing curl clutching stomach & collapsing sideways into mud (3.4-5.0s)
    hit1 = pulse(t, 0.72, 0.92, 1.35, 1.85)
    hit2 = pulse(t, 2.8, 3.05, 3.45, 3.9)
    fall = ramp(t, 3.35, 4.75)
    return {
        "Hips": (18.0 * fall, -14.0 * fall, 76.0 * fall),
        "Spine": (-22.0 * hit1 + 38.0 * hit2 + 34.0 * fall, 24.0 * hit1 - 12.0 * hit2, -18.0 * hit1 + 18.0 * fall),
        "Spine1": (-16.0 * hit1 + 32.0 * hit2 + 26.0 * fall, 18.0 * hit1, 14.0 * fall),
        "Head": (-28.0 * hit1 + 24.0 * hit2 + 18.0 * fall, 26.0 * hit1 - 16.0 * fall, 22.0 * fall),
        "RightArm": (-48.0 * hit2 - 52.0 * fall, 42.0 * hit2 + 44.0 * fall, 24.0 * hit2),
        "RightForeArm": (-82.0 * hit2 - 86.0 * fall, 0.0, 0.0),
        "LeftArm": (-36.0 * hit1 - 52.0 * hit2 - 48.0 * fall, -38.0 * hit2 - 40.0 * fall, -20.0 * hit2),
        "LeftForeArm": (-74.0 * hit1 - 84.0 * hit2 - 82.0 * fall, 0.0, 0.0),
        "LeftUpLeg": (-26.0 * fall, 0.0, 14.0 * fall),
        "RightUpLeg": (-32.0 * fall, 0.0, -10.0 * fall),
    }, (0.28 * fall, -0.14 * hit1 + 0.10 * fall, -0.44 * fall)


def pose_ija_yi_find_slap_player(t, u, dur):
    # Look down spotting Shunzi -> bend down hauling Shunzi by collar -> sharp vicious slap
    spot = pulse(t, 0.05, 0.35, 0.85, 1.15)
    haul = pulse(t, 0.95, 1.3, 2.05, 2.45)
    wind = pulse(t, 2.05, 2.25, 2.35, 2.52)
    slap = pulse(t, 2.42, 2.6, 2.85, 3.25)
    return {
        "Spine": (24.0 * spot + 36.0 * haul + 16.0 * slap, -24.0 * wind + 32.0 * slap, 0.0),
        "Spine1": (16.0 * spot + 24.0 * haul + 12.0 * slap, -20.0 * wind + 26.0 * slap, 0.0),
        "Head": (32.0 * spot + 24.0 * haul + 12.0 * slap, 18.0 * slap, 0.0),
        "LeftArm": (-62.0 * haul, -18.0 * haul, 14.0 * haul),
        "LeftForeArm": (-44.0 * haul, 0.0, 0.0),
        "RightArm": (-56.0 * haul - 72.0 * wind - 78.0 * slap,
                     -46.0 * wind + 48.0 * slap, -20.0 * wind - 18.0 * slap),
        "RightForeArm": (-48.0 * wind - 14.0 * slap, 0.0, 0.0),
    }, (0.0, 0.16 * haul + 0.10 * slap, -0.18 * haul)


def pose_officer_wipe_point(t, u, dur):
    # Impatiently wave off interpreter (0.1-0.9s) -> calmly wipe gloved fingers with handkerchief (1.0-2.3s)
    # -> coldly extend arm pointing straight at player ordering one-thrust kill (2.4-3.5s)
    dismiss = pulse(t, 0.1, 0.35, 0.65, 0.95)
    wipe = pulse(t, 0.95, 1.3, 2.15, 2.45)
    point = ramp(t, 2.4, 2.85)
    rub = math.sin(max(0.0, t - 1.1) * 10.0) * 10.0 * wipe
    return {
        "Spine": (-4.0, -14.0 * dismiss + 6.0 * point, 0.0),
        "Head": (8.0 * wipe - 4.0 * point, -22.0 * dismiss + 8.0 * point, 0.0),
        "RightArm": (-54.0 * dismiss - 44.0 * wipe - 78.0 * point,
                     -24.0 * dismiss + 28.0 * wipe - 6.0 * point, -14.0 * dismiss),
        "RightForeArm": (-28.0 * dismiss - 74.0 * wipe + rub - 12.0 * point, 0.0, 0.0),
        "LeftArm": (-42.0 * wipe, -26.0 * wipe, 12.0 * wipe),
        "LeftForeArm": (-72.0 * wipe - rub, 0.0, 0.0),
    }, None


def pose_luo_dadao_slash(t, u, dur):
    # Leap into trench, raise heavy Dadao high overhead with both hands, explosive diagonal cleave down-left
    raise_blade = pulse(t, 0.05, 0.55, 0.8, 1.05)
    cleave = pulse(t, 0.9, 1.25, 1.85, 2.45)
    return {
        "Spine": (-16.0 * raise_blade + 30.0 * cleave, -26.0 * raise_blade + 42.0 * cleave, 0.0),
        "Spine1": (-14.0 * raise_blade + 22.0 * cleave, -20.0 * raise_blade + 34.0 * cleave, 0.0),
        "Head": (-14.0 * raise_blade + 14.0 * cleave, -12.0 * raise_blade + 18.0 * cleave, 0.0),
        "RightArm": (-128.0 * raise_blade - 42.0 * cleave, -26.0 * raise_blade + 44.0 * cleave, -18.0 * raise_blade),
        "RightForeArm": (-42.0 * raise_blade - 14.0 * cleave, 0.0, 0.0),
        "LeftArm": (-118.0 * raise_blade - 36.0 * cleave, -34.0 * raise_blade + 32.0 * cleave, 16.0 * raise_blade),
        "LeftForeArm": (-46.0 * raise_blade - 18.0 * cleave, 0.0, 0.0),
    }, (0.0, 0.28 * cleave, -0.08 * cleave)


def pose_he_lift_beam_toss_dadao(t, u, dur):
    # Rush & crouch grabbing timber beam (0.1-0.9s) -> heave beam off player violently right/up (1.0-1.7s)
    # -> plant/toss Dadao beside player & gesture to get up (1.8-3.1s)
    grab = pulse(t, 0.1, 0.45, 0.85, 1.1)
    heave = pulse(t, 1.0, 1.35, 1.65, 2.05)
    toss = pulse(t, 2.0, 2.35, 2.8, 3.15)
    return {
        "Spine": (42.0 * grab - 14.0 * heave + 20.0 * toss, -36.0 * heave + 16.0 * toss, -12.0 * heave),
        "Spine1": (28.0 * grab - 10.0 * heave + 14.0 * toss, -26.0 * heave + 12.0 * toss, -10.0 * heave),
        "Head": (18.0 * grab - 16.0 * heave + 10.0 * toss, -20.0 * heave + 18.0 * toss, 0.0),
        "RightArm": (-64.0 * grab - 102.0 * heave - 66.0 * toss, 18.0 * grab - 38.0 * heave + 24.0 * toss, -16.0 * heave),
        "RightForeArm": (-42.0 * grab - 38.0 * heave - 22.0 * toss, 0.0, 0.0),
        "LeftArm": (-66.0 * grab - 96.0 * heave - 30.0 * toss, -16.0 * grab - 32.0 * heave, 18.0 * heave),
        "LeftForeArm": (-46.0 * grab - 40.0 * heave, 0.0, 0.0),
    }, (0.0, 0.14 * grab - 0.06 * heave + 0.12 * toss, -0.18 * grab + 0.16 * heave - 0.04 * toss)


def pose_officer_wounded_lunge(t, u, dur):
    # Left arm wounded/clutched across ribs; stumbling lunge forward raising short sword/pistol in right hand
    clutch = 1.0
    stumble = pulse(t, 0.1, 0.5, 1.1, 1.4)
    lunge = ramp(t, 1.05, 2.15)
    slash_down = pulse(t, 1.85, 2.15, 2.4, 2.58)
    return {
        "Spine": (18.0 * stumble + 26.0 * lunge, -18.0 * lunge + 28.0 * slash_down, -10.0 * stumble),
        "Spine1": (14.0 * lunge, -14.0 * lunge + 22.0 * slash_down, -8.0 * clutch),
        "Head": (-14.0 * lunge, 10.0 * slash_down, -8.0 * clutch),
        "LeftArm": (-44.0 * clutch, -38.0 * clutch, 18.0 * clutch),
        "LeftForeArm": (-88.0 * clutch, 0.0, 0.0),
        "RightArm": (-114.0 * lunge + 56.0 * slash_down, -22.0 * lunge + 38.0 * slash_down, -20.0 * lunge),
        "RightForeArm": (-42.0 * lunge + 22.0 * slash_down, 0.0, 0.0),
    }, (0.0, 0.35 * lunge, -0.08 * stumble - 0.06 * lunge)


def pose_officer_chopped_death(t, u, dur):
    # Struck diagonally across chest by Dadao: violent torso twist backward, arms flung wide, crumple into mud
    impact = pulse(t, 0.0, 0.22, 0.55, 0.95)
    collapse = ramp(t, 0.4, 1.85)
    return {
        "Spine": (-26.0 * impact + 14.0 * collapse, 36.0 * impact + 18.0 * collapse, 20.0 * impact),
        "Spine1": (-22.0 * impact, 28.0 * impact, 16.0 * impact),
        "Head": (-34.0 * impact + 16.0 * collapse, 42.0 * impact, 24.0 * impact),
        "RightArm": (-62.0 * impact + 18.0 * collapse, -44.0 * impact, -38.0 * impact),
        "LeftArm": (-54.0 * impact + 16.0 * collapse, 36.0 * impact, 34.0 * impact),
    }, (0.12 * collapse, -0.22 * impact - 0.14 * collapse, -0.10 * collapse)


CLIP_SPECS = [
    {
        "name": "YaowaCountShells", "base": "RifleKneelIdle_V1", "duration": 4.0, "loop": True,
        "category": "手势与说话", "hold": "端枪", "label": "开场·幺娃蹲姿数炮",
        "note": "防炮洞内幺娃蹲姿抬头紧张掰指数炮，炮近时缩肩", "pose": pose_yaowa_count_shells,
    },
    {
        "name": "HeNapGrumble", "base": "SittingIdle_V2", "duration": 4.0, "loop": False,
        "category": "坐", "hold": "空手", "label": "开场·何有田靠墙嫌吵摆手",
        "note": "防炮洞角何有田靠墙打瞌睡，烦躁摆右手冲幺娃糙骂", "pose": pose_he_nap_grumble,
    },
    {
        "name": "DongguaNudgePack", "base": "SittingTalking_V1", "duration": 3.5, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜推肩偷瞥努嘴藏短褂",
        "note": "冬瓜推顺子肩、偷瞄洞口罗班长，朝脚边背包努嘴示意把短褂摁进去", "pose": pose_donggua_nudge_pack,
    },
    {
        "name": "LiuTossClips", "base": "KneelingIdle_V1", "duration": 3.6, "loop": False,
        "category": "搬运与拿取", "hold": "空手", "label": "开场·刘文财甩三夹子弹合箱盖",
        "note": "刘文财蹲弹药箱前抓三夹子弹往前甩给顺子，随即冷脸啪地合箱盖", "pose": pose_liu_toss_clips,
    },
    {
        "name": "RunnerBreachReport", "base": "Yelling_V1", "duration": 3.2, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·传令兵撑洞口指东报破防",
        "note": "传令兵气喘撑住洞口木撑，急指向东头嘶喊东头破了", "pose": pose_runner_breach_report,
    },
    {
        "name": "LuoCommandRetreat", "base": "Waving_V3", "duration": 3.4, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·罗班长挥臂令撤并催促后队",
        "note": "罗班长探看外沟，果断挥臂下令往后沟撤，再回头催促顺子冬瓜跟上", "pose": pose_luo_command_retreat,
    },
    {
        "name": "DongguaWhisper", "base": "SittingTalking_V1", "duration": 5.0, "loop": True,
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜洞内按臂贴耳密谋",
        "note": "全班出洞后只剩两人：冬瓜按住顺子胳膊、瞥洞口、贴耳低声密谋今天就跑但绝不当汉奸", "pose": pose_donggua_whisper,
    },
    {
        "name": "DongguaDiveBlast", "base": "Ducking_V1", "duration": 2.4, "loop": False,
        "loop_base": False, "category": "躲避与掩护", "hold": "端枪", "label": "开场·冬瓜闻炮尖啸吼趴倒扑地",
        "note": "洞口冬瓜招手催顺子，骤听炮弹尖啸抬头嘶吼趴倒并向前扑地", "pose": pose_donggua_dive_blast,
    },
    {
        "name": "WoundedNraBayoneted", "base": "Crawling_V1", "duration": 3.4, "loop": False,
        "loop_base": False, "category": "死亡", "hold": "空手", "label": "开场·无名重伤川军泥中挣扎遭补刀",
        "note": "泥沟无名重伤川军挣扎抬头，遭老兵乙踩背捅刺后剧烈抽搐瘫死", "pose": pose_wounded_nra_bayoneted,
    },
    {
        "name": "IjaYiKillWounded", "base": "BayonetStab_V1", "duration": 3.4, "loop": False,
        "loop_base": False, "category": "刺刀专项", "hold": "端枪", "label": "开场·老兵乙踩背下捅补刀甩血",
        "note": "老兵乙冷血迈步踩住伤兵脊背，双手端三八式朝下猛刺一刀后拔刀甩血", "pose": pose_ija_yi_kill_wounded,
    },
    {
        "name": "OfficerOrderInterrogate", "base": "NeutralIdle_V1", "duration": 3.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·日军少尉冷峻挥手命翻译审问",
        "note": "日军少尉盯后沟火光不回头，冷淡挥右手命翻译拷问机枪位置", "pose": pose_officer_order_interrogate,
    },
    {
        "name": "InterpreterInterrogateSlap", "base": "StandingArguing_V1", "duration": 5.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·汉奸翻译哈腰揪领抹血抽耳光",
        "note": "翻译哈腰应太君后秒变恶犬揪冬瓜衣领，遭啐血抹脸反手抽耳光再哈腰告状", "pose": pose_interpreter_interrogate_slap,
    },
    {
        "name": "DongguaSpitDefiant", "base": "KneelingIdle_V1", "duration": 5.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜跪泥啐血挨抽硬顶瞪眼",
        "note": "冬瓜跪在泥里昂头啐翻译一脸血沫，挨巴掌偏头又死死拧回怒骂", "pose": pose_donggua_spit_defiant,
    },
    {
        "name": "OfficerSlapRecruit", "base": "StandingArguing_V1", "duration": 4.8, "loop": False,
        "category": "近战", "hold": "空手", "label": "开场·日军军官狂抽新兵揪领训斥推刺",
        "note": "日军军官爆抽新兵耳光、揪衣领贴脸痛骂支那人是猪，随后猛推上前喝令刺杀", "pose": pose_officer_slap_recruit,
    },
    {
        "name": "RecruitTremble", "base": "Terrified_V1", "duration": 4.8, "loop": False,
        "category": "受击", "hold": "端枪", "label": "开场·新兵丁端枪发抖挨抽立正嘶吼",
        "note": "新兵丁端刺刀全身直抖，遭耳光偏头缩肩，被训后惊恐立正嘶吼はいっ", "pose": pose_recruit_tremble,
    },
    {
        "name": "RecruitDoubleStab", "base": "BayonetStab_V1", "duration": 5.4, "loop": False,
        "loop_base": False, "category": "刺刀专项", "hold": "端枪", "label": "开场·新兵丁扎偏补腹二连刺再指顺子",
        "note": "新兵丁发疯扑刺第一刀扎偏左肩，听斥后补第二刀入腹，拔刀转向顺子逼近", "pose": pose_recruit_double_stab,
    },
    {
        "name": "DongguaStabbedCollapse", "base": "KneelingIdle_V1", "duration": 5.2, "loop": False,
        "category": "死亡", "hold": "空手", "label": "开场·冬瓜肩腹连挨两刀蜷身栽倒",
        "note": "冬瓜左肩挨刀仰头死骂，再遭捅腹剧烈蜷身捂肚惨嚎栽倒泥水里", "pose": pose_donggua_stabbed_collapse,
    },
    {
        "name": "IjaYiFindSlapPlayer", "base": "NeutralIdle_V1", "duration": 3.4, "loop": False,
        "category": "近战", "hold": "端枪", "label": "开场·老兵乙发现泥下顺子揪领抽脸",
        "note": "老兵乙发现塌木下顺子，弯腰揪起后领反手狠扇一巴掌", "pose": pose_ija_yi_find_slap_player,
    },
    {
        "name": "OfficerWipePoint", "base": "PointingForward_V1", "duration": 3.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·日军军官挥退翻译擦手套冷指顺子",
        "note": "日军军官挥手打断翻译，掏白手帕慢擦手套手指，随即冷冷指顺子令新兵一刀毙命", "pose": pose_officer_wipe_point,
    },
    {
        "name": "LuoDadaoSlash", "base": "GreatSwordSlash_V1", "duration": 2.6, "loop": False,
        "loop_base": False, "category": "近战", "hold": "拿着别的", "label": "开场·罗班长跳沟大刀斜劈老兵乙",
        "note": "罗班长带队跳沟反扑，双手高举川军大刀凌厉斜劈砍翻老兵乙", "pose": pose_luo_dadao_slash,
    },
    {
        "name": "HeLiftBeamTossDadao", "base": "KneelingIdle_V1", "duration": 3.2, "loop": False,
        "category": "搬运与拿取", "hold": "空手", "label": "开场·何有田掀塌木甩大刀喊顺子起身",
        "note": "何有田扑到塌木边双手咬牙掀飞横梁，抓大刀甩插顺子手边泥地并挥手催起身", "pose": pose_he_lift_beam_toss_dadao,
    },
    {
        "name": "OfficerWoundedLunge", "base": "GreatSwordSlash_V1", "duration": 2.6, "loop": False,
        "loop_base": False, "category": "近战", "hold": "拿着别的", "label": "开场·负伤日军军官捂臂踉跄挥刀扑击",
        "note": "负伤日军军官左手捂流血左臂，咬牙踉跄扑向玩家高举军刀下劈", "pose": pose_officer_wounded_lunge,
    },
    {
        "name": "OfficerChoppedDeath", "base": "FallingForwardDeath_V1", "duration": 2.6, "loop": False,
        "loop_base": False, "category": "死亡", "hold": "空手", "label": "开场·日军军官遭大刀劈毙倒泥",
        "note": "日军军官遭顺子迎面大刀劈中胸肩，向后扭转翻倒死在泥水中", "pose": pose_officer_chopped_death,
    },
]


def main():
    results = []
    for spec in CLIP_SPECS:
        results.append(apply_and_export(spec))
    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump({"schema": "tengxian-opening-clips-bake/1", "count": len(results), "clips": results}, f, ensure_ascii=False, indent=2)
    print(f"[OpeningBake] ALL {len(results)} CLIPS BAKED -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
