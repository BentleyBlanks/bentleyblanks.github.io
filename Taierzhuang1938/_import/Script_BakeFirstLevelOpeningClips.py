# Batch BlenderMCP baker for Level 1 Opening & Japanese Interrogation skeletal animations.
#
# Run via BlenderMCP (headless batch, zero lingering Blender processes):
#   node scripts/Script_BlenderMcp.mjs start --batch Taierzhuang1938/_import/Script_BakeFirstLevelOpeningClips.py --task BakeFirstLevelOpeningClips
#
# Upgraded v2 (2026-11-29):
#   - True hierarchical world-space pose-matrix rotation (fixes rest-pose rot @ dq axis scrambling).
#   - Direct world-space upper-arm / forearm aiming helper for crystal-clear acting silhouettes
#     (pointing, waving, nudging, tossing ammo clips, slapping, grabbing collar, lifting beam, slashing).
#   - Grounded kneeling/crouching bases (replaces chair-sitting SittingIdle_V2 / SittingTalking_V1 that
#     sunk characters 40 cm below the bunker floor) + automatic per-frame foot/knee floor clamping
#     so NO character ever sinks into the ground.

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
AUTHOR = "Antigravity BlenderMCP v2"

# Parent-to-child application order so world-space pose-matrix rotations compose cleanly
BONE_ORDER = [
    "Hips",
    "Spine", "Spine1", "Spine2", "Neck", "Head",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand",
    "LeftUpLeg", "LeftLeg", "LeftFoot",
    "RightUpLeg", "RightLeg", "RightFoot",
]

GROUND_BONES = ("LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase", "LeftLeg", "RightLeg")


def clamp01(x):
    return 0.0 if x <= 0.0 else (1.0 if x >= 1.0 else x)


def smooth(x):
    t = clamp01(x)
    return t * t * (3.0 - 2.0 * t)


def pulse(t, t0, t1, t2, t3):
    if t <= t0 or t >= t3:
        return 0.0
    if t < t1:
        return smooth((t - t0) / max(t1 - t0, 1e-6))
    if t <= t2:
        return 1.0
    return 1.0 - smooth((t - t2) / max(t3 - t2, 1e-6))


def ramp(t, t0, t1):
    if t <= t0:
        return 0.0
    if t >= t1:
        return 1.0
    return smooth((t - t0) / max(t1 - t0, 1e-6))


def load_base_fbx(stem, total_frames):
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
    scene = bpy.context.scene
    bone_names = [pb.name for pb in arm.pose.bones]
    series = []
    for f in range(1, total_frames + 1):
        if loop_base:
            sf = src_start + ((f - 1) % max(1, src_len))
        else:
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
    up = Vector((0.0, 0.0, 1.0))
    right = (p_r - p_l)
    right.z = 0.0
    right.normalize()
    fwd = right.cross(up).normalized()
    return right, fwd, up


def world_offset_to_hips_local(arm, offset_world):
    bone = arm.data.bones["Hips"]
    m_world = (arm.matrix_world @ bone.matrix_local).to_3x3()
    return m_world.inverted() @ offset_world


def apply_world_delta_pose_bone(arm, bname, axes, pitch=0.0, yaw=0.0, roll=0.0):
    """Apply a true world-space (pitch, yaw, roll) delta directly to pb.matrix in current pose space."""
    if abs(pitch) < 1e-4 and abs(yaw) < 1e-4 and abs(roll) < 1e-4:
        return
    pb = arm.pose.bones.get(bname)
    if pb is None:
        return
    right, fwd, up = axes
    q_world = Quaternion((1.0, 0.0, 0.0, 0.0))
    if abs(yaw) > 1e-4:
        q_world = Quaternion(up, math.radians(yaw)) @ q_world
    if abs(pitch) > 1e-4:
        q_world = Quaternion(right, math.radians(pitch)) @ q_world
    if abs(roll) > 1e-4:
        q_world = Quaternion(fwd, math.radians(roll)) @ q_world

    mw = arm.matrix_world
    cur_world = mw @ pb.matrix
    loc, rot_w, scale = cur_world.decompose()
    new_rot_w = (q_world @ rot_w).normalized()
    new_world = Matrix.Translation(loc) @ new_rot_w.to_matrix().to_4x4() @ Matrix.Diagonal((scale.x, scale.y, scale.z, 1.0))
    pb.matrix = mw.inverted() @ new_world


def aim_bone_world(arm, bname, axes, target_dir_char, weight=1.0):
    """Blend a bone's longitudinal (+Y) axis toward target_dir_char = (right, fwd, up) in character world space."""
    w = clamp01(weight)
    if w < 1e-4:
        return
    pb = arm.pose.bones.get(bname)
    if pb is None:
        return
    right, fwd, up = axes
    tdir = right * target_dir_char[0] + fwd * target_dir_char[1] + up * target_dir_char[2]
    if tdir.length < 1e-5:
        return
    tdir.normalize()

    mw = arm.matrix_world
    cur_world = mw @ pb.matrix
    loc, rot_w, scale = cur_world.decompose()
    cur_dir = (rot_w @ Vector((0.0, 1.0, 0.0))).normalized()
    q_full = cur_dir.rotation_difference(tdir)
    q_blend = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_full, w)
    new_rot_w = (q_blend @ rot_w).normalized()
    new_world = Matrix.Translation(loc) @ new_rot_w.to_matrix().to_4x4() @ Matrix.Diagonal((scale.x, scale.y, scale.z, 1.0))
    pb.matrix = mw.inverted() @ new_world


def clamp_floor_grounding(arm, min_z_target=0.03):
    """Ensure the lowest foot/toe/knee joint never sinks below min_z_target (prevents half-sunk characters)."""
    mw = arm.matrix_world
    min_z = 1e9
    for bname in GROUND_BONES:
        pb = arm.pose.bones.get(bname)
        if pb is None:
            continue
        p_head = mw @ pb.head
        p_tail = mw @ pb.tail
        if p_head.z < min_z:
            min_z = p_head.z
        if p_tail.z < min_z:
            min_z = p_tail.z
    if min_z < min_z_target:
        lift = min_z_target - min_z
        pb_hips = arm.pose.bones["Hips"]
        pb_hips.location = pb_hips.location + world_offset_to_hips_local(arm, Vector((0.0, 0.0, lift)))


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

    new_action = bpy.data.actions.new(name=stem)
    arm.animation_data.action = new_action
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = total_frames
    view_layer = bpy.context.view_layer

    pose_fn = spec["pose"]
    ground_clamp = spec.get("ground_clamp", True)
    min_z_target = spec.get("min_z_target", 0.03)

    for idx in range(total_frames):
        frame = idx + 1
        t = idx / float(FPS)
        u = idx / float(max(1, total_frames - 1))
        base_frame = series[idx]

        # 1. Restore base pose cleanly
        for bname in bone_names:
            pb = arm.pose.bones[bname]
            loc, rot = base_frame[bname]
            pb.location = loc.copy()
            pb.rotation_quaternion = rot.copy()
            pb.scale = (1.0, 1.0, 1.0)

        res = pose_fn(t, u, spec["duration"])
        if len(res) == 3:
            deltas, aims, hips_shift_world = res
        else:
            deltas, hips_shift_world = res
            aims = {}

        # 2. Apply Hips world offset
        if hips_shift_world is not None:
            shift_w = (
                right * hips_shift_world[0]
                + fwd * hips_shift_world[1]
                + up * hips_shift_world[2]
            )
            arm.pose.bones["Hips"].location += world_offset_to_hips_local(arm, shift_w)

        view_layer.update()

        # 3. Apply hierarchical world-space deltas & world-space limb aims parent-to-child
        for bname in BONE_ORDER:
            changed = False
            if bname in deltas:
                p, y, r = deltas[bname]
                apply_world_delta_pose_bone(arm, bname, axes, pitch=p, yaw=y, roll=r)
                changed = True
            if bname in aims:
                tdir, w = aims[bname]
                if w > 1e-4:
                    if changed:
                        view_layer.update()
                    aim_bone_world(arm, bname, axes, tdir, weight=w)
                    changed = True
            if changed:
                view_layer.update()

        # 4. Enforce ground contact floor clamp so feet/knees NEVER sink below floor
        if ground_clamp:
            clamp_floor_grounding(arm, min_z_target=min_z_target)
            view_layer.update()

        # 5. Insert clean sampled keyframes
        for bname in bone_names:
            pb = arm.pose.bones[bname]
            pb.keyframe_insert("location", frame=frame)
            pb.keyframe_insert("rotation_quaternion", frame=frame)
            pb.keyframe_insert("scale", frame=frame)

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
    print(f"[OpeningBake v2] wrote {stem}.glb ({total_frames}f / {spec['duration']:.2f}s, {size_kb:.1f} KB)")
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
# High-contrast, unmistakable storytelling performances (character world frame):
#   deltas[bone] = (pitch_deg, yaw_deg, roll_deg):
#     pitch + = lean forward / nod down;  pitch - = tilt back / look up
#     yaw   + = turn left;                yaw   - = turn right
#     roll  + = tilt right;               roll  - = tilt left
#   aims[bone] = ((right, fwd, up), weight_0_to_1):
#     directly points the bone (+Y axis) in character-space direction!
#   hips_shift_world = (right_m, fwd_m, up_m) or None


def pose_yaowa_count_shells(t, u, dur):
    # Nervous crouch listening to shells overhead: looks up at ceiling, raises right hand clearly in front of
    # chest/face counting 3 distinct beats ("7... 8... 9..."), flinches/ducks hard on overhead rumble.
    lift = pulse(t, 0.1, 0.45, 3.45, 3.9)
    c1 = pulse(t, 0.4, 0.65, 0.95, 1.2)
    c2 = pulse(t, 1.35, 1.6, 1.9, 2.15)
    c3 = pulse(t, 2.35, 2.65, 3.05, 3.35)
    flinch = pulse(t, 3.25, 3.45, 3.65, 3.95)
    bob = 0.28 * (c1 + c2 + c3)
    deltas = {
        "Spine": (8.0 + 18.0 * flinch, 6.0 * math.sin(u * math.tau), 0.0),
        "Spine1": (6.0 + 16.0 * flinch, 0.0, 0.0),
        "Neck": (-14.0 * lift + 22.0 * flinch, -8.0 + 10.0 * c2, 0.0),
        "Head": (-20.0 * lift + 28.0 * flinch + 10.0 * c1, -10.0 + 14.0 * c3, -8.0 * c1),
    }
    aims = {
        # Clear raised right forearm counting beats in front of face
        "RightArm": ((0.25, 0.85, 0.20 + bob * 0.5), lift * (1.0 - flinch)),
        "RightForeArm": ((-0.15, 0.55, 0.82 + bob), lift * (1.0 - flinch)),
        # Ducking flinch covers head slightly
        "LeftArm": ((-0.45, 0.55, 0.70), flinch * 0.85),
        "LeftForeArm": ((0.40, 0.30, 0.85), flinch * 0.85),
    }
    return deltas, aims, (0.0, 0.0, -0.05 * flinch)


def pose_he_nap_grumble(t, u, dur):
    # Grounded crouch-slump napping against back wall -> jolts awake turning sharply toward Yaowa ->
    # two huge irritated "shut up / shoo!" waves with right arm -> slumps back grumbling.
    nap = 1.0 - pulse(t, 0.85, 1.25, 3.1, 3.7)
    wake = pulse(t, 0.9, 1.3, 3.0, 3.55)
    wave = pulse(t, 1.25, 1.5, 2.75, 3.2)
    flick = math.sin(max(0.0, t - 1.3) * 9.5) * wave
    deltas = {
        "Spine": (14.0 * nap - 8.0 * wake, -14.0 * wake, 5.0 * nap),
        "Spine1": (12.0 * nap - 8.0 * wake, -14.0 * wake, 0.0),
        "Head": (28.0 * nap - 14.0 * wake, -28.0 * wake, 8.0 * nap),
    }
    aims = {
        # Slumped napping arms folded across knees/chest
        "LeftArm": ((-0.25, 0.70, -0.55), nap * 0.75),
        "LeftForeArm": ((0.75, 0.55, 0.10), nap * 0.75),
        # Big unmistakable annoyed waving right arm out toward Yaowa
        "RightArm": ((0.55 + 0.35 * flick, 0.75, 0.45), wave * 0.95),
        "RightForeArm": ((0.35 + 0.55 * flick, 0.65, 0.65), wave * 0.95),
    }
    return deltas, aims, None


def pose_donggua_nudge_pack(t, u, dur):
    # Grounded kneeling beside Shunzi:
    # 0.2-1.1s: reaches arm out nudging Shunzi's shoulder twice ->
    # 1.15-2.0s: snaps head sharply right/left checking doorway for Luo ->
    # 2.0-3.3s: turns back, jerks chin down & presses both palms downward ("stuff that civilian shirt into your pack!")
    nudge = pulse(t, 0.15, 0.4, 0.95, 1.2)
    nudge_tap = math.sin(max(0.0, t - 0.25) * 11.0) * nudge
    glance = pulse(t, 1.15, 1.4, 1.85, 2.15)
    press = pulse(t, 2.05, 2.35, 3.05, 3.4)
    press_bob = math.sin(max(0.0, t - 2.2) * 9.0) * press
    deltas = {
        "Spine": (14.0 * nudge + 20.0 * press, 16.0 * nudge - 26.0 * glance + 10.0 * press, 0.0),
        "Spine1": (10.0 * nudge + 14.0 * press, 14.0 * nudge - 24.0 * glance + 8.0 * press, 0.0),
        "Neck": (8.0 * press, -26.0 * glance + 12.0 * press, 0.0),
        "Head": (22.0 * press + 10.0 * press_bob - 8.0 * glance, -38.0 * glance + 18.0 * press, -8.0 * press),
    }
    aims = {
        # Clear shoulder-nudge reach forward-left toward Shunzi
        "RightArm": ((-0.25, 0.92 + 0.18 * nudge_tap, 0.15), nudge * 0.95),
        "RightForeArm": ((-0.35, 0.90 + 0.22 * nudge_tap, 0.10), nudge * 0.95),
        # Unmistakable two-handed "push it down into the bag!" gesture
        "LeftArm": ((-0.25, 0.78, -0.45 - 0.25 * press_bob), press * 0.92),
        "LeftForeArm": ((0.15, 0.72, -0.65 - 0.28 * press_bob), press * 0.92),
    }
    if press > 0.05:
        aims["RightArm"] = ((0.25, 0.78, -0.45 - 0.25 * press_bob), press * 0.92)
        aims["RightForeArm"] = ((-0.15, 0.72, -0.65 - 0.28 * press_bob), press * 0.92)
    return deltas, aims, (0.0, 0.10 * nudge + 0.08 * press, 0.0)


def pose_liu_toss_clips(t, u, dur):
    # Grounded kneeling at ammo crate:
    # 0.1-1.0s: bends deep reaching both hands down into crate ->
    # 1.1-2.0s: big unmistakable forward toss of 3 stripper clips toward Shunzi ->
    # 2.2-3.4s: sharp two-handed downward slam shutting crate lid.
    grab = pulse(t, 0.1, 0.45, 0.85, 1.15)
    toss_wind = pulse(t, 1.05, 1.25, 1.35, 1.5)
    toss_throw = pulse(t, 1.35, 1.6, 1.9, 2.25)
    shut = pulse(t, 2.3, 2.6, 2.95, 3.45)
    deltas = {
        "Spine": (28.0 * grab + 14.0 * toss_throw + 26.0 * shut, -16.0 * grab - 18.0 * toss_wind + 22.0 * toss_throw, 0.0),
        "Spine1": (20.0 * grab + 10.0 * toss_throw + 18.0 * shut, -12.0 * grab - 14.0 * toss_wind + 18.0 * toss_throw, 0.0),
        "Head": (24.0 * grab - 10.0 * toss_throw + 22.0 * shut, 14.0 * toss_throw, 0.0),
    }
    aims = {}
    if grab > 0.05:
        aims["RightArm"] = ((0.15, 0.65, -0.75), grab * 0.92)
        aims["RightForeArm"] = ((0.0, 0.55, -0.82), grab * 0.92)
        aims["LeftArm"] = ((-0.15, 0.65, -0.75), grab * 0.92)
        aims["LeftForeArm"] = ((0.0, 0.55, -0.82), grab * 0.92)
    elif toss_wind > 0.05:
        aims["RightArm"] = ((0.65, -0.25, -0.20), toss_wind * 0.95)
        aims["RightForeArm"] = ((0.55, 0.20, 0.25), toss_wind * 0.95)
    elif toss_throw > 0.05:
        aims["RightArm"] = ((0.10, 0.95, 0.30), toss_throw * 0.95)
        aims["RightForeArm"] = ((-0.05, 0.92, 0.38), toss_throw * 0.95)
    elif shut > 0.05:
        aims["RightArm"] = ((0.22, 0.68, -0.68), shut * 0.95)
        aims["RightForeArm"] = ((0.05, 0.65, -0.75), shut * 0.95)
        aims["LeftArm"] = ((-0.22, 0.68, -0.68), shut * 0.95)
        aims["LeftForeArm"] = ((-0.05, 0.65, -0.75), shut * 0.95)
    return deltas, aims, (0.0, 0.08 * toss_throw, -0.04 * grab)


def pose_runner_breach_report(t, u, dur):
    # Sprints to doorway panting hard, braces left hand on frame/knee, jabs right arm straight out twice
    # pointing urgently back toward the east breach, then sweeps arm toward rear trench.
    lean = pulse(t, 0.05, 0.35, 2.75, 3.15)
    point1 = pulse(t, 0.35, 0.65, 1.4, 1.75)
    point2 = pulse(t, 1.8, 2.1, 2.75, 3.05)
    jab = math.sin(max(0.0, t - 0.5) * 10.0) * point1
    pant = math.sin(t * 9.5) * 4.0 * lean
    deltas = {
        "Spine": (20.0 * lean + pant, -22.0 * point1 + 16.0 * point2, 0.0),
        "Spine1": (14.0 * lean, -16.0 * point1 + 12.0 * point2, 0.0),
        "Head": (-12.0 * lean, -20.0 * point1 + 16.0 * point2, 0.0),
    }
    aims = {
        # Left hand bracing on doorframe
        "LeftArm": ((-0.55, 0.72, 0.15), lean * 0.85),
        "LeftForeArm": ((-0.35, 0.88, 0.10), lean * 0.85),
    }
    if point1 > 0.05:
        # Big unmistakable straight-arm jab pointing back/sideways toward East breach
        aims["RightArm"] = ((0.85, 0.25 + 0.2 * jab, 0.42), point1 * 0.95)
        aims["RightForeArm"] = ((0.90, 0.20 + 0.2 * jab, 0.38), point1 * 0.95)
    elif point2 > 0.05:
        aims["RightArm"] = ((-0.15, 0.95, 0.28), point2 * 0.95)
        aims["RightForeArm"] = ((-0.20, 0.95, 0.25), point2 * 0.95)
    return deltas, aims, (0.0, 0.08 * lean, -0.04 * lean)


def pose_luo_command_retreat(t, u, dur):
    # Peers out doorway -> raises left arm HIGH overhead sweeping two huge decisive "ALL OUT / RETREAT!" waves
    # -> pivots back pointing into dugout beckoning Shunzi & Donggua ("move it!").
    peer = pulse(t, 0.05, 0.35, 0.75, 1.05)
    wave = pulse(t, 0.85, 1.15, 2.2, 2.55)
    beckon = pulse(t, 2.35, 2.65, 3.15, 3.38)
    sweep = math.sin(max(0.0, t - 0.9) * 6.5) * wave
    deltas = {
        "Spine": (12.0 * peer + 6.0 * wave, 18.0 * peer - 36.0 * beckon, 0.0),
        "Spine1": (8.0 * peer, 14.0 * peer - 28.0 * beckon, 0.0),
        "Head": (-6.0 * peer, 22.0 * peer - 42.0 * beckon, 0.0),
    }
    aims = {}
    if wave > 0.05:
        # Huge unmistakable overhead sweeping command wave
        aims["LeftArm"] = ((-0.35 + 0.55 * sweep, 0.55, 0.78), wave * 0.95)
        aims["LeftForeArm"] = ((-0.25 + 0.70 * sweep, 0.50, 0.82), wave * 0.95)
    elif beckon > 0.05:
        aims["LeftArm"] = ((-0.25, 0.90, 0.35), beckon * 0.95)
        aims["LeftForeArm"] = ((-0.10, 0.85, 0.50), beckon * 0.95)
    return deltas, aims, (0.0, 0.06 * peer, 0.0)


def pose_donggua_whisper(t, u, dur):
    # Alone in dugout with Shunzi: leans strongly forward grabbing Shunzi's forearm ->
    # 1.5-2.6s paranoid snap-glance left at empty doorway -> leans back in nodding earnestly & gesturing "slip away".
    lean = pulse(t, 0.15, 0.55, 4.45, 4.9)
    door_check = pulse(t, 1.5, 1.8, 2.35, 2.7)
    emph = pulse(t, 2.85, 3.2, 4.15, 4.55)
    nod = math.sin(t * 6.5) * 7.0 * emph
    deltas = {
        "Spine": (24.0 * lean + 6.0 * emph, 18.0 * lean - 32.0 * door_check, -6.0 * lean),
        "Spine1": (18.0 * lean, 14.0 * lean - 28.0 * door_check, -5.0 * lean),
        "Neck": (6.0 * lean, -28.0 * door_check + 10.0 * emph, 0.0),
        "Head": (10.0 * lean + nod, -44.0 * door_check + 18.0 * emph, -8.0 * lean),
    }
    aims = {
        # Right arm clearly extended gripping Shunzi's forearm
        "RightArm": ((-0.20, 0.92, -0.05), lean * 0.92),
        "RightForeArm": ((-0.30, 0.90, 0.05), lean * 0.92),
        # Left hand emphatic low "we slip away" gesture
        "LeftArm": ((-0.40, 0.78, 0.10), emph * 0.90),
        "LeftForeArm": ((0.15, 0.82, 0.25), emph * 0.90),
    }
    return deltas, aims, (0.0, 0.14 * lean, 0.0)


def pose_donggua_dive_blast(t, u, dur):
    # 0.0-0.8s: waves high beckoning Shunzi out -> 0.85-1.35s: snaps head skyward hearing incoming shell ->
    # 1.25-2.1s: dives forward into flat prone cover with both hands locked over head (grounded!).
    beckon = pulse(t, 0.05, 0.25, 0.65, 0.9)
    shriek = pulse(t, 0.82, 1.02, 1.22, 1.42)
    dive = ramp(t, 1.22, 2.05)
    deltas = {
        "Hips": (72.0 * dive, 0.0, 0.0),
        "Spine": (-16.0 * shriek + 22.0 * dive, -24.0 * beckon, 0.0),
        "Spine1": (-14.0 * shriek + 16.0 * dive, -18.0 * beckon, 0.0),
        "Head": (-42.0 * shriek + 20.0 * dive, -28.0 * beckon, 0.0),
        "LeftUpLeg": (-28.0 * dive, 0.0, 0.0),
        "RightUpLeg": (-24.0 * dive, 0.0, 0.0),
    }
    aims = {}
    if beckon > 0.05:
        aims["RightArm"] = ((0.40, 0.55, 0.78), beckon * 0.95)
        aims["RightForeArm"] = ((0.15, 0.45, 0.88), beckon * 0.95)
    elif shriek > 0.05:
        aims["RightArm"] = ((0.65, 0.35, 0.68), shriek * 0.90)
        aims["LeftArm"] = ((-0.65, 0.35, 0.68), shriek * 0.90)
    if dive > 0.05:
        # Both arms tightly shielding head/neck
        aims["RightArm"] = ((0.35, 0.82, 0.35), dive * 0.95)
        aims["RightForeArm"] = ((-0.55, 0.65, 0.35), dive * 0.95)
        aims["LeftArm"] = ((-0.35, 0.82, 0.35), dive * 0.95)
        aims["LeftForeArm"] = ((0.55, 0.65, 0.35), dive * 0.95)
    return deltas, aims, (0.0, 0.42 * dive, -0.52 * dive)


def pose_wounded_nra_bayoneted(t, u, dur):
    struggle = pulse(t, 0.0, 0.25, 1.05, 1.25)
    stab_arch = pulse(t, 1.18, 1.38, 1.75, 2.25)
    dead = ramp(t, 2.05, 2.95)
    writhe = math.sin(t * 14.0) * 12.0 * stab_arch
    deltas = {
        "Spine": (-22.0 * struggle - 30.0 * stab_arch + 14.0 * dead, writhe, 0.0),
        "Spine1": (-18.0 * struggle - 26.0 * stab_arch + 12.0 * dead, -writhe, 0.0),
        "Head": (-32.0 * struggle - 36.0 * stab_arch + 26.0 * dead, 24.0 * dead + writhe, 20.0 * dead),
    }
    aims = {
        "RightArm": ((0.55, 0.70, 0.35 * stab_arch - 0.2 * dead), max(struggle, stab_arch, dead) * 0.8),
        "LeftArm": ((-0.55, 0.70, 0.35 * stab_arch - 0.2 * dead), max(struggle, stab_arch, dead) * 0.8),
    }
    return deltas, aims, (0.0, 0.06 * struggle, -0.06 * dead)


def pose_ija_yi_kill_wounded(t, u, dur):
    step_in = pulse(t, 0.1, 0.55, 2.3, 2.9)
    thrust = pulse(t, 0.85, 1.12, 1.55, 2.0)
    flick = pulse(t, 2.2, 2.45, 2.75, 3.15)
    flick_osc = math.sin(max(0.0, t - 2.2) * 14.0) * flick
    deltas = {
        "Spine": (30.0 * step_in + 26.0 * thrust, -16.0 * thrust + 16.0 * flick_osc, 0.0),
        "Spine1": (22.0 * step_in + 18.0 * thrust, -12.0 * thrust, 0.0),
        "Head": (36.0 * step_in + 18.0 * thrust, 10.0 * flick_osc, 0.0),
        "LeftUpLeg": (-26.0 * step_in, 0.0, 0.0),
        "LeftLeg": (32.0 * step_in, 0.0, 0.0),
    }
    aims = {
        "RightArm": ((0.25 + 0.35 * flick_osc, 0.65, -0.72 * thrust + 0.25 * flick), max(thrust, flick) * 0.92),
        "RightForeArm": ((0.15 + 0.45 * flick_osc, 0.60, -0.78 * thrust + 0.20 * flick), max(thrust, flick) * 0.92),
        "LeftArm": ((-0.25, 0.68, -0.68 * thrust), thrust * 0.90),
        "LeftForeArm": ((0.10, 0.62, -0.76 * thrust), thrust * 0.90),
    }
    return deltas, aims, (0.0, 0.20 * step_in + 0.12 * thrust, -0.04 * thrust)


def pose_officer_order_interrogate(t, u, dur):
    order = pulse(t, 0.45, 0.85, 2.5, 3.15)
    chin_turn = pulse(t, 0.35, 0.75, 2.65, 3.25)
    deltas = {
        "Spine": (-4.0, -8.0 * chin_turn, 0.0),
        "Spine1": (-4.0, -10.0 * chin_turn, 0.0),
        "Head": (-6.0, -22.0 * chin_turn, 0.0),
    }
    aims = {
        # Crisp imperial officer arm extended pointing/ordering interrogation
        "RightArm": ((0.15, 0.92, 0.28), order * 0.95),
        "RightForeArm": ((0.05, 0.95, 0.25), order * 0.95),
        # Left hand resting sternly on sword hilt/belt
        "LeftArm": ((-0.35, 0.25, -0.85), 0.75),
        "LeftForeArm": ((0.45, 0.65, -0.35), 0.75),
    }
    return deltas, aims, None


def pose_interpreter_interrogate_slap(t, u, dur):
    bow1 = pulse(t, 0.05, 0.35, 0.65, 0.95)
    grab = pulse(t, 1.0, 1.35, 2.65, 3.0)
    wipe = pulse(t, 3.05, 3.3, 3.65, 3.9)
    slap_wind = pulse(t, 3.85, 4.02, 4.08, 4.22)
    slap_hit = pulse(t, 4.12, 4.25, 4.45, 4.75)
    bow2 = pulse(t, 4.8, 5.08, 5.35, 5.55)
    shake = math.sin(max(0.0, t - 1.3) * 12.0) * grab
    deltas = {
        "Spine": (34.0 * bow1 + 30.0 * grab - 14.0 * wipe + 18.0 * slap_hit + 32.0 * bow2,
                  -26.0 * bow1 + 10.0 * grab - 34.0 * slap_wind + 42.0 * slap_hit - 36.0 * bow2, 0.0),
        "Spine1": (24.0 * bow1 + 22.0 * grab + 12.0 * slap_hit + 22.0 * bow2,
                   -16.0 * bow1 - 24.0 * slap_wind + 34.0 * slap_hit - 24.0 * bow2, 0.0),
        "Head": (22.0 * bow1 + 14.0 * grab - 24.0 * wipe + 20.0 * bow2,
                 -18.0 * bow1 + 8.0 * shake + 18.0 * slap_hit - 26.0 * bow2, -12.0 * wipe),
    }
    aims = {}
    if grab > 0.05:
        aims["RightArm"] = ((0.20, 0.85, -0.35 + 0.12 * shake), grab * 0.92)
        aims["RightForeArm"] = ((-0.10, 0.88, -0.30 + 0.12 * shake), grab * 0.92)
        aims["LeftArm"] = ((-0.20, 0.85, -0.35 - 0.12 * shake), grab * 0.92)
        aims["LeftForeArm"] = ((0.10, 0.88, -0.30 - 0.12 * shake), grab * 0.92)
    elif wipe > 0.05:
        aims["RightArm"] = ((0.35, 0.65, 0.65), wipe * 0.95)
        aims["RightForeArm"] = ((-0.55, 0.35, 0.72), wipe * 0.95)
    elif slap_wind > 0.05:
        aims["RightArm"] = ((0.95, 0.10, 0.25), slap_wind * 0.95)
        aims["RightForeArm"] = ((0.85, -0.10, 0.45), slap_wind * 0.95)
    elif slap_hit > 0.05:
        aims["RightArm"] = ((-0.55, 0.80, 0.18), slap_hit * 0.95)
        aims["RightForeArm"] = ((-0.75, 0.62, 0.15), slap_hit * 0.95)
    return deltas, aims, (0.0, 0.16 * grab + 0.12 * slap_hit - 0.08 * wipe, -0.10 * grab)


def pose_donggua_spit_defiant(t, u, dur):
    glare = pulse(t, 0.2, 0.6, 2.35, 2.65)
    spit_back = pulse(t, 2.25, 2.55, 2.65, 2.8)
    spit_fwd = pulse(t, 2.72, 2.9, 3.25, 3.65)
    slapped = pulse(t, 4.18, 4.32, 4.75, 5.2)
    defy_back = ramp(t, 4.95, 5.45)
    deltas = {
        "Spine": (-12.0 * glare - 18.0 * spit_back + 28.0 * spit_fwd - 10.0 * slapped,
                  -34.0 * slapped + 12.0 * defy_back, 20.0 * slapped),
        "Spine1": (-10.0 * glare + 20.0 * spit_fwd, -28.0 * slapped + 10.0 * defy_back, 16.0 * slapped),
        "Neck": (-12.0 * spit_back + 18.0 * spit_fwd, -38.0 * slapped + 12.0 * defy_back, 14.0 * slapped),
        "Head": (-24.0 * glare - 28.0 * spit_back + 34.0 * spit_fwd - 12.0 * defy_back,
                 -58.0 * slapped + 16.0 * defy_back, 26.0 * slapped),
    }
    aims = {
        # Bound/restrained hands behind back
        "RightArm": ((0.25, -0.55, -0.78), 0.85),
        "LeftArm": ((-0.25, -0.55, -0.78), 0.85),
        "RightForeArm": ((-0.45, -0.70, -0.40), 0.85),
        "LeftForeArm": ((0.45, -0.70, -0.40), 0.85),
    }
    return deltas, aims, (0.0, 0.14 * spit_fwd - 0.08 * slapped, 0.0)


def pose_officer_slap_recruit(t, u, dur):
    wind = pulse(t, 0.15, 0.45, 0.55, 0.72)
    slap = pulse(t, 0.62, 0.78, 1.0, 1.25)
    collar = pulse(t, 1.25, 1.55, 3.25, 3.6)
    shove = pulse(t, 3.5, 3.78, 4.15, 4.6)
    rant = math.sin(max(0.0, t - 1.5) * 11.0) * 7.0 * collar
    deltas = {
        "Spine": (10.0 * slap + 22.0 * collar + 26.0 * shove,
                  -36.0 * wind + 44.0 * slap + 12.0 * collar + 18.0 * shove, 0.0),
        "Spine1": (10.0 * slap + 16.0 * collar + 18.0 * shove,
                   -28.0 * wind + 36.0 * slap + rant * 0.6, 0.0),
        "Head": (-8.0 * collar + rant, -20.0 * wind + 26.0 * slap + rant, 0.0),
    }
    aims = {}
    if wind > 0.05:
        aims["RightArm"] = ((0.95, 0.0, 0.30), wind * 0.95)
        aims["RightForeArm"] = ((0.80, -0.15, 0.55), wind * 0.95)
    elif slap > 0.05:
        aims["RightArm"] = ((-0.60, 0.78, 0.22), slap * 0.95)
        aims["RightForeArm"] = ((-0.80, 0.58, 0.18), slap * 0.95)
    elif collar > 0.05:
        aims["RightArm"] = ((0.20, 0.92, 0.20), collar * 0.95)
        aims["RightForeArm"] = ((-0.10, 0.92, 0.28), collar * 0.95)
        aims["LeftArm"] = ((-0.20, 0.92, 0.20), collar * 0.95)
        aims["LeftForeArm"] = ((0.10, 0.92, 0.28), collar * 0.95)
    elif shove > 0.05:
        aims["RightArm"] = ((0.15, 0.96, 0.22), shove * 0.95)
        aims["RightForeArm"] = ((0.10, 0.96, 0.22), shove * 0.95)
        aims["LeftArm"] = ((-0.15, 0.94, 0.18), shove * 0.95)
        aims["LeftForeArm"] = ((-0.10, 0.94, 0.18), shove * 0.95)
    return deltas, aims, (0.0, 0.14 * slap + 0.18 * collar + 0.26 * shove, 0.0)


def pose_recruit_tremble(t, u, dur):
    tremble_amp = 1.0 - ramp(t, 3.6, 4.1)
    shiver = math.sin(t * 28.0) * 5.5 * tremble_amp
    slapped = pulse(t, 0.72, 0.9, 1.45, 2.0)
    cower = pulse(t, 1.5, 1.9, 3.35, 3.7)
    snap = ramp(t, 3.65, 4.1)
    deltas = {
        "Spine": (14.0 * cower - 12.0 * snap, 30.0 * slapped + shiver * 0.5, -18.0 * slapped),
        "Spine1": (16.0 * cower - 10.0 * snap, 24.0 * slapped - shiver * 0.5, -14.0 * slapped),
        "Head": (18.0 * cower - 14.0 * snap, 56.0 * slapped + shiver, -28.0 * slapped),
        "RightForeArm": (shiver * 1.4, 0.0, 0.0),
        "LeftForeArm": (-shiver * 1.4, 0.0, 0.0),
    }
    return deltas, {}, (0.0, -0.14 * slapped + 0.10 * snap, -0.05 * cower)


def pose_recruit_double_stab(t, u, dur):
    stab1 = pulse(t, 0.3, 0.72, 1.05, 1.5)
    recoil = pulse(t, 1.45, 1.75, 2.15, 2.45)
    stab2 = pulse(t, 2.45, 2.85, 3.35, 3.85)
    turn_player = ramp(t, 4.0, 5.1)
    deltas = {
        "Spine": (28.0 * stab1 - 10.0 * recoil + 38.0 * stab2 + 14.0 * turn_player,
                  -14.0 * stab1 + 16.0 * recoil - 18.0 * stab2 + 38.0 * turn_player, 0.0),
        "Spine1": (20.0 * stab1 + 28.0 * stab2, -12.0 * stab2 + 26.0 * turn_player, 0.0),
        "Head": (14.0 * stab1 - 16.0 * recoil + 22.0 * stab2 - 8.0 * turn_player,
                 20.0 * recoil + 30.0 * turn_player, 0.0),
    }
    aims = {}
    if stab1 > 0.05 or stab2 > 0.05:
        w = max(stab1, stab2)
        aims["RightArm"] = ((0.15, 0.90, -0.35 * stab2), w * 0.92)
        aims["RightForeArm"] = ((0.05, 0.94, -0.30 * stab2), w * 0.92)
        aims["LeftArm"] = ((-0.15, 0.90, -0.35 * stab2), w * 0.92)
        aims["LeftForeArm"] = ((-0.05, 0.94, -0.30 * stab2), w * 0.92)
    return deltas, aims, (0.0, 0.24 * stab1 - 0.10 * recoil + 0.34 * stab2 + 0.14 * turn_player, -0.04 * stab1 - 0.06 * stab2)


def pose_donggua_stabbed_collapse(t, u, dur):
    hit1 = pulse(t, 0.72, 0.92, 1.35, 1.85)
    hit2 = pulse(t, 2.8, 3.05, 3.45, 3.9)
    fall = ramp(t, 3.35, 4.75)
    deltas = {
        "Hips": (20.0 * fall, -14.0 * fall, 76.0 * fall),
        "Spine": (-26.0 * hit1 + 42.0 * hit2 + 36.0 * fall, 28.0 * hit1 - 14.0 * hit2, -20.0 * hit1 + 18.0 * fall),
        "Spine1": (-20.0 * hit1 + 34.0 * hit2 + 28.0 * fall, 22.0 * hit1, 14.0 * fall),
        "Head": (-32.0 * hit1 + 26.0 * hit2 + 20.0 * fall, 28.0 * hit1 - 18.0 * fall, 24.0 * fall),
        "LeftUpLeg": (-26.0 * fall, 0.0, 14.0 * fall),
        "RightUpLeg": (-32.0 * fall, 0.0, -10.0 * fall),
    }
    clutch = max(hit2, fall)
    aims = {
        "RightArm": ((0.20, 0.65, -0.55), clutch * 0.90),
        "RightForeArm": ((-0.75, 0.55, -0.15), clutch * 0.90),
        "LeftArm": ((-0.20, 0.65, -0.55), clutch * 0.90),
        "LeftForeArm": ((0.75, 0.55, -0.15), clutch * 0.90),
    }
    return deltas, aims, (0.28 * fall, -0.14 * hit1 + 0.10 * fall, -0.40 * fall)


def pose_ija_yi_find_slap_player(t, u, dur):
    spot = pulse(t, 0.05, 0.35, 0.85, 1.15)
    haul = pulse(t, 0.95, 1.3, 2.05, 2.45)
    wind = pulse(t, 2.05, 2.25, 2.35, 2.52)
    slap = pulse(t, 2.42, 2.6, 2.85, 3.25)
    deltas = {
        "Spine": (26.0 * spot + 38.0 * haul + 18.0 * slap, -28.0 * wind + 38.0 * slap, 0.0),
        "Spine1": (18.0 * spot + 26.0 * haul + 14.0 * slap, -22.0 * wind + 30.0 * slap, 0.0),
        "Head": (34.0 * spot + 26.0 * haul + 14.0 * slap, 20.0 * slap, 0.0),
    }
    aims = {}
    if haul > 0.05:
        aims["LeftArm"] = ((-0.20, 0.88, -0.35), haul * 0.92)
        aims["LeftForeArm"] = ((0.05, 0.88, -0.35), haul * 0.92)
    if wind > 0.05:
        aims["RightArm"] = ((0.95, 0.05, 0.28), wind * 0.95)
        aims["RightForeArm"] = ((0.82, -0.10, 0.50), wind * 0.95)
    elif slap > 0.05:
        aims["RightArm"] = ((-0.58, 0.80, 0.20), slap * 0.95)
        aims["RightForeArm"] = ((-0.78, 0.60, 0.16), slap * 0.95)
    return deltas, aims, (0.0, 0.16 * haul + 0.10 * slap, -0.14 * haul)


def pose_officer_wipe_point(t, u, dur):
    dismiss = pulse(t, 0.1, 0.35, 0.65, 0.95)
    wipe = pulse(t, 0.95, 1.3, 2.15, 2.45)
    point = ramp(t, 2.4, 2.85)
    rub = math.sin(max(0.0, t - 1.1) * 11.0) * 0.22 * wipe
    deltas = {
        "Spine": (-4.0, -18.0 * dismiss + 8.0 * point, 0.0),
        "Head": (12.0 * wipe - 4.0 * point, -26.0 * dismiss + 10.0 * point, 0.0),
    }
    aims = {}
    if dismiss > 0.05:
        aims["RightArm"] = ((0.75, 0.55, 0.35), dismiss * 0.95)
        aims["RightForeArm"] = ((0.85, 0.45, 0.25), dismiss * 0.95)
    elif wipe > 0.05:
        aims["RightArm"] = ((0.15, 0.72, -0.25), wipe * 0.90)
        aims["RightForeArm"] = ((-0.65, 0.65, 0.25 + rub), wipe * 0.90)
        aims["LeftArm"] = ((-0.15, 0.72, -0.25), wipe * 0.90)
        aims["LeftForeArm"] = ((0.65, 0.65, 0.25 - rub), wipe * 0.90)
    elif point > 0.05:
        aims["RightArm"] = ((0.08, 0.98, 0.15), point * 0.95)
        aims["RightForeArm"] = ((0.04, 0.98, 0.15), point * 0.95)
    return deltas, aims, None


def pose_luo_dadao_slash(t, u, dur):
    raise_blade = pulse(t, 0.05, 0.52, 0.78, 1.02)
    cleave = pulse(t, 0.88, 1.22, 1.85, 2.45)
    deltas = {
        "Spine": (-18.0 * raise_blade + 34.0 * cleave, -30.0 * raise_blade + 46.0 * cleave, 0.0),
        "Spine1": (-16.0 * raise_blade + 24.0 * cleave, -24.0 * raise_blade + 38.0 * cleave, 0.0),
        "Head": (-16.0 * raise_blade + 16.0 * cleave, -14.0 * raise_blade + 20.0 * cleave, 0.0),
    }
    aims = {}
    if raise_blade > 0.05:
        # Both arms raised HIGH overhead holding Dadao
        aims["RightArm"] = ((0.25, 0.20, 0.95), raise_blade * 0.95)
        aims["RightForeArm"] = ((-0.15, 0.25, 0.95), raise_blade * 0.95)
        aims["LeftArm"] = ((-0.25, 0.25, 0.93), raise_blade * 0.95)
        aims["LeftForeArm"] = ((0.15, 0.30, 0.94), raise_blade * 0.95)
    elif cleave > 0.05:
        # Explosive diagonal cleave down-left across front
        aims["RightArm"] = ((-0.45, 0.82, -0.35), cleave * 0.95)
        aims["RightForeArm"] = ((-0.55, 0.78, -0.30), cleave * 0.95)
        aims["LeftArm"] = ((-0.55, 0.78, -0.30), cleave * 0.95)
        aims["LeftForeArm"] = ((-0.45, 0.82, -0.35), cleave * 0.95)
    return deltas, aims, (0.0, 0.30 * cleave, -0.06 * cleave)


def pose_he_lift_beam_toss_dadao(t, u, dur):
    grab = pulse(t, 0.1, 0.45, 0.85, 1.1)
    heave = pulse(t, 1.0, 1.35, 1.65, 2.05)
    toss = pulse(t, 2.0, 2.35, 2.8, 3.15)
    deltas = {
        "Spine": (44.0 * grab - 18.0 * heave + 22.0 * toss, -40.0 * heave + 18.0 * toss, -14.0 * heave),
        "Spine1": (30.0 * grab - 14.0 * heave + 16.0 * toss, -30.0 * heave + 14.0 * toss, -12.0 * heave),
        "Head": (20.0 * grab - 18.0 * heave + 12.0 * toss, -24.0 * heave + 20.0 * toss, 0.0),
    }
    aims = {}
    if grab > 0.05:
        aims["RightArm"] = ((0.20, 0.72, -0.68), grab * 0.95)
        aims["RightForeArm"] = ((0.05, 0.65, -0.75), grab * 0.95)
        aims["LeftArm"] = ((-0.20, 0.72, -0.68), grab * 0.95)
        aims["LeftForeArm"] = ((-0.05, 0.65, -0.75), grab * 0.95)
    elif heave > 0.05:
        # Violent upward-right heave throwing timber beam aside
        aims["RightArm"] = ((0.75, 0.35, 0.65), heave * 0.95)
        aims["RightForeArm"] = ((0.80, 0.25, 0.55), heave * 0.95)
        aims["LeftArm"] = ((0.45, 0.55, 0.70), heave * 0.95)
        aims["LeftForeArm"] = ((0.55, 0.45, 0.68), heave * 0.95)
    elif toss > 0.05:
        # Toss Dadao down beside player & wave "get up!"
        aims["RightArm"] = ((0.15, 0.92, -0.25), toss * 0.95)
        aims["RightForeArm"] = ((0.05, 0.92, -0.28), toss * 0.95)
        aims["LeftArm"] = ((-0.45, 0.60, 0.65), toss * 0.90)
        aims["LeftForeArm"] = ((-0.25, 0.55, 0.80), toss * 0.90)
    return deltas, aims, (0.0, 0.14 * grab - 0.06 * heave + 0.12 * toss, -0.10 * grab + 0.14 * heave)


def pose_officer_wounded_lunge(t, u, dur):
    stumble = pulse(t, 0.1, 0.5, 1.1, 1.4)
    lunge = ramp(t, 1.05, 2.15)
    slash_down = pulse(t, 1.85, 2.15, 2.4, 2.58)
    deltas = {
        "Spine": (20.0 * stumble + 28.0 * lunge, -20.0 * lunge + 32.0 * slash_down, -12.0 * stumble),
        "Spine1": (16.0 * lunge, -16.0 * lunge + 24.0 * slash_down, -8.0),
        "Head": (-16.0 * lunge, 12.0 * slash_down, -8.0),
    }
    aims = {
        # Wounded left arm clutched tightly across ribs
        "LeftArm": ((-0.15, 0.55, -0.78), 0.90),
        "LeftForeArm": ((0.85, 0.45, 0.10), 0.92),
    }
    if slash_down > 0.05:
        aims["RightArm"] = ((-0.35, 0.88, -0.30), slash_down * 0.95)
        aims["RightForeArm"] = ((-0.45, 0.85, -0.25), slash_down * 0.95)
    elif lunge > 0.05:
        aims["RightArm"] = ((0.35, 0.35, 0.88), lunge * 0.95)
        aims["RightForeArm"] = ((0.20, 0.45, 0.86), lunge * 0.95)
    return deltas, aims, (0.0, 0.35 * lunge, -0.06 * stumble - 0.04 * lunge)


def pose_officer_chopped_death(t, u, dur):
    impact = pulse(t, 0.0, 0.22, 0.55, 0.95)
    collapse = ramp(t, 0.4, 1.85)
    deltas = {
        "Spine": (-30.0 * impact + 16.0 * collapse, 40.0 * impact + 20.0 * collapse, 22.0 * impact),
        "Spine1": (-24.0 * impact, 32.0 * impact, 18.0 * impact),
        "Head": (-38.0 * impact + 18.0 * collapse, 46.0 * impact, 26.0 * impact),
    }
    aims = {
        "RightArm": ((0.85, -0.25, 0.45), impact * 0.90),
        "LeftArm": ((-0.85, -0.25, 0.45), impact * 0.90),
    }
    return deltas, aims, (0.12 * collapse, -0.22 * impact - 0.14 * collapse, -0.08 * collapse)


CLIP_SPECS = [
    {
        "name": "YaowaCountShells", "base": "RifleKneelIdle_V1", "duration": 4.0, "loop": True,
        "category": "手势与说话", "hold": "端枪", "label": "开场·幺娃蹲姿数炮",
        "note": "防炮洞内幺娃蹲姿抬头紧张掰指数炮，炮近时缩肩抱头", "pose": pose_yaowa_count_shells,
    },
    {
        "name": "HeNapGrumble", "base": "KneelingIdle_V1", "duration": 4.0, "loop": False,
        "category": "蹲", "hold": "空手", "label": "开场·何有田靠墙嫌吵摆手",
        "note": "防炮洞角何有田低蹲打瞌睡，惊醒转身大幅挥右手冲幺娃糙骂", "pose": pose_he_nap_grumble,
    },
    {
        "name": "DongguaNudgePack", "base": "KneelingIdle_V1", "duration": 3.5, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜推肩偷瞥努嘴藏短褂",
        "note": "冬瓜连推顺子肩、猛转头偷瞄洞口罗班长，低头努嘴并双手下压示意藏短褂", "pose": pose_donggua_nudge_pack,
    },
    {
        "name": "LiuTossClips", "base": "KneelingIdle_V1", "duration": 3.6, "loop": False,
        "category": "搬运与拿取", "hold": "空手", "label": "开场·刘文财甩三夹子弹合箱盖",
        "note": "刘文财蹲弹药箱前弯腰抓三夹子弹大幅前甩给顺子，随即双手啪地合箱盖", "pose": pose_liu_toss_clips,
    },
    {
        "name": "RunnerBreachReport", "base": "Yelling_V1", "duration": 3.2, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·传令兵撑洞口指东报破防",
        "note": "传令兵气喘扶住洞口木撑，直臂连指东头嘶喊东头破了再指向后沟", "pose": pose_runner_breach_report,
    },
    {
        "name": "LuoCommandRetreat", "base": "Waving_V3", "duration": 3.4, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·罗班长挥臂令撤并催促后队",
        "note": "罗班长探看外沟，高举手臂大幅挥令往后沟撤，再转身指催顺子冬瓜跟上", "pose": pose_luo_command_retreat,
    },
    {
        "name": "DongguaWhisper", "base": "KneelingIdle_V1", "duration": 5.0, "loop": True,
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜洞内按臂贴耳密谋",
        "note": "全班出洞后冬瓜探身按住顺子前臂、警惕转头扫洞口、贴耳密谋点头比划", "pose": pose_donggua_whisper,
    },
    {
        "name": "DongguaDiveBlast", "base": "Ducking_V1", "duration": 2.4, "loop": False,
        "loop_base": False, "category": "躲避与掩护", "hold": "端枪", "label": "开场·冬瓜闻炮尖啸吼趴倒扑地",
        "note": "洞口冬瓜高举招手催顺子，闻炮弹尖啸猛抬头张手并向前扑地双手抱头", "pose": pose_donggua_dive_blast,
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
        "note": "日军少尉盯后沟火光不回头，冷淡直臂挥手命翻译拷问机枪位置", "pose": pose_officer_order_interrogate,
    },
    {
        "name": "InterpreterInterrogateSlap", "base": "StandingArguing_V1", "duration": 5.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·汉奸翻译哈腰揪领抹血抽耳光",
        "note": "翻译哈腰应太君后揪冬瓜衣领，遭啐血抹脸反手大抡抽耳光再哈腰告状", "pose": pose_interpreter_interrogate_slap,
    },
    {
        "name": "DongguaSpitDefiant", "base": "KneelingIdle_V1", "duration": 5.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜跪泥啐血挨抽硬顶瞪眼",
        "note": "冬瓜反绑跪泥昂头啐翻译一脸血沫，挨巴掌偏头又死死拧回怒骂", "pose": pose_donggua_spit_defiant,
    },
    {
        "name": "OfficerSlapRecruit", "base": "StandingArguing_V1", "duration": 4.8, "loop": False,
        "category": "近战", "hold": "空手", "label": "开场·日军军官狂抽新兵揪领训斥推刺",
        "note": "日军军官大抡爆抽新兵耳光、双手揪领贴脸痛骂，随后猛推上前喝令刺杀", "pose": pose_officer_slap_recruit,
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
        "note": "老兵乙发现塌木下顺子，弯腰揪起后领反手大抡狠扇一巴掌", "pose": pose_ija_yi_find_slap_player,
    },
    {
        "name": "OfficerWipePoint", "base": "PointingForward_V1", "duration": 3.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·日军军官挥退翻译擦手套冷指顺子",
        "note": "日军军官挥手打断翻译，慢擦手套手指，随即直臂冷指顺子令新兵一刀毙命", "pose": pose_officer_wipe_point,
    },
    {
        "name": "LuoDadaoSlash", "base": "GreatSwordSlash_V1", "duration": 2.6, "loop": False,
        "loop_base": False, "category": "近战", "hold": "拿着别的", "label": "开场·罗班长跳沟大刀斜劈老兵乙",
        "note": "罗班长带队跳沟反扑，双手高举过顶大刀凌厉斜劈砍翻老兵乙", "pose": pose_luo_dadao_slash,
    },
    {
        "name": "HeLiftBeamTossDadao", "base": "KneelingIdle_V1", "duration": 3.2, "loop": False,
        "category": "搬运与拿取", "hold": "空手", "label": "开场·何有田掀塌木甩大刀喊顺子起身",
        "note": "何有田扑到塌木边双手掀飞横梁，甩大刀在顺子手边并高举左手催起身", "pose": pose_he_lift_beam_toss_dadao,
    },
    {
        "name": "OfficerWoundedLunge", "base": "GreatSwordSlash_V1", "duration": 2.6, "loop": False,
        "loop_base": False, "category": "近战", "hold": "拿着别的", "label": "开场·负伤日军军官捂臂踉跄挥刀扑击",
        "note": "负伤日军军官左手死捂流血左臂，咬牙踉跄扑向玩家高举军刀下劈", "pose": pose_officer_wounded_lunge,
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
        json.dump({"schema": "tengxian-opening-clips-bake/2", "count": len(results), "clips": results}, f, ensure_ascii=False, indent=2)
    print(f"[OpeningBake v2] ALL {len(results)} CLIPS BAKED -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
