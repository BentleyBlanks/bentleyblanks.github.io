# Batch BlenderMCP baker for Level 1 Opening & Japanese Interrogation skeletal animations.
#
# Run via BlenderMCP (headless batch, zero lingering Blender processes):
#   node scripts/Script_BlenderMcp.mjs start --batch Taierzhuang1938/_import/Script_BakeFirstLevelOpeningClips.py --task BakeFirstLevelOpeningClips
# 只烘指定片段：
#   ... --batch-args <json文件，内容为字符串数组，如 ["--only","DongguaNudgePack","DongguaSpitDefiant","InterpreterInterrogateSlap"]>
#
# v3 (2026-11-30, Devin)：三层逐帧求值后打关键帧导出 ——
#   1) 姿态底层：一条 Mixamo 原 FBX 全身（循环采样），下半身+胯的呼吸/重心晃动全靠它；
#   2) 上半身动捕参考层（可选）：另一条 Mixamo FBX 的 Spine…Head 与双臂，按权重包络混入；
#   3) 表演关键姿势层：channels = {channel: [(t, value[, flags])…]}，逐通道 smootherstep 插值，
#      支持 snap（快进 + 1 帧过冲回落）与 bounce（到点后 0.28 s 衰减回弹）。
#      通道类型：
#        "delta"   世界系 (pitch,yaw,roll) 附加到任意骨（Spine/Spine1/Spine2 分几段写躯干偏转；
#                  pitch+ 前倾低头 / yaw+ 左转 / roll+ 右倾），Neck/Head 自动晚 HEAD_LAG_S 求值（follow-through）；
#        "hips"    胯位移 (r,f,u) 米（spec 坐标）；
#        "gaze"    头部注视目标点 (r,f,u) 或 null：Neck 40% / Head 60% 分配，限幅；
#        "ik"      双臂两骨解析 IK：{"t":[手腕目标点 r,f,u], "pole":[肘 pole 方向 r,f,u], "w":权重}，w=0 回下层姿势；
#        "hand"    手掌朝向：{"dir":[r,f,u] 或 null（只滚转）, "roll":deg, "w":权重}；
#        "fingers" 手指预设名或 {preset: weight}：relaxed/fist/point/flat/grab/thumbBack/clasp；
#        "aim"     兼容 v2：骨 +Y 直接瞄准 spec 方向 {"dir":[r,f,u],"w":权重}。
#      拍与拍之间从上一姿势直接过渡到下一姿势，不回底姿。
#   目标点一律为片段局部坐标常数 (right, front, up) 米：
#     原点 = 表演者根节点地面投影；front = 角色正面（实机 = 根节点局部 -Z applied，
#     骨骼实测 RightShoulder−LeftShoulder 自洽）；数值由
#     tmp/OpeningActing/Script_ProbeOpeningTargets.mjs 实机量出后抄成常数，
#     注释写明哪个时刻、哪两个人之间量得。烘焙本身不读 tmp。
#
#   保留 v2 的世界系 delta / aim / 脚膝地面夹紧；站姿片段下半身来自底姿，胯位移只在表演需要时给。
#
# 坐标换算约定（重要）：v2 bake 的 axes = (right, fwdB, up)，fwdB = right×up 实测等于角色
# 「背」方向。本文件 spec 一律写 (right, front, up)，经 spec_vec() 换算 front → −fwdB。

import bpy
import json
import math
import struct
import os
import sys
from mathutils import Matrix, Quaternion, Vector, Euler

PREFIX = "mixamorig:"
FPS = 30
HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.normpath(os.path.join(HERE, ".."))
RAW_DIR = os.path.join(HERE, "Mixamo", "Raw")
OUT_GLB_DIR = os.path.join(PROJECT_DIR, "Animation", "Mixamo")


OUT_BLEND_DIR = os.path.join(os.environ.get("OneDrive") or os.path.expanduser("~/OneDrive"),
                             "AI", "Models", "Blender", "Taierzhuang1938", "FirstLevelOpening")
REPORT_PATH = os.path.normpath(os.path.join(PROJECT_DIR, "..", "tmp", "FirstLevelOpeningClipsBakeReport.json"))
AUTHOR = "Devin BlenderMCP v3"

BONE_ORDER = [
    "Hips",
    "Spine", "Spine1", "Spine2", "Neck", "Head",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand",
    "LeftUpLeg", "LeftLeg", "LeftFoot",
    "RightUpLeg", "RightLeg", "RightFoot",
]

# 上半身参考层覆盖的骨（下半身/胯永远来自底姿层）
UPPER_BONES = [
    "Spine", "Spine1", "Spine2", "Neck", "Head",
    "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
    "RightShoulder", "RightArm", "RightForeArm", "RightHand",
]

GROUND_BONES = ("LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase", "LeftLeg", "RightLeg")
HEAD_LAG_S = 2.5 / FPS  # 头比躯干晚 ~2.5 帧

FINGER_GROUPS = ("Thumb", "Index", "Middle", "Ring", "Pinky")
# 手指预设：{joint级: 弯曲角度}，关节 1..3；用常量 FINGER_CURL_AXIS 试烘后按渲染核对
FINGER_PRESETS = {
    "relaxed": {"Thumb": (10, 15, 10), "Index": (15, 20, 15), "Middle": (15, 20, 15), "Ring": (15, 20, 15), "Pinky": (18, 22, 18)},
    "fist":    {"Thumb": (25, 55, 20), "Index": (80, 85, 60), "Middle": (80, 85, 60), "Ring": (80, 85, 60), "Pinky": (80, 85, 60)},
    "point":   {"Thumb": (30, 40, 15), "Index": (0, 8, 5), "Middle": (78, 80, 55), "Ring": (78, 80, 55), "Pinky": (78, 80, 55)},
    "flat":    {"Thumb": (10, 15, 8), "Index": (4, 6, 4), "Middle": (4, 6, 4), "Ring": (4, 6, 4), "Pinky": (6, 8, 5)},
    "grab":    {"Thumb": (25, 45, 18), "Index": (55, 65, 45), "Middle": (55, 65, 45), "Ring": (55, 65, 45), "Pinky": (58, 68, 48)},
    "thumbBack": {"Thumb": (-35, -15, -20), "Index": (70, 75, 50), "Middle": (70, 75, 50), "Ring": (70, 75, 50), "Pinky": (72, 78, 52)},
    "clasp":   {"Thumb": (30, 40, 15), "Index": (45, 55, 40), "Middle": (45, 55, 40), "Ring": (45, 55, 40), "Pinky": (48, 58, 42)},
}
FINGER_CURL_SIGN = 1.0  # 若渲染里手指反向弯，改成 -1


def clamp01(x):
    return 0.0 if x <= 0.0 else (1.0 if x >= 1.0 else x)


def smooth(x):
    t = clamp01(x)
    return t * t * (3.0 - 2.0 * t)


def ramp(t, t0, t1):
    if t <= t0:
        return 0.0
    if t >= t1:
        return 1.0
    return smooth((t - t0) / max(t1 - t0, 1e-6))


def pulse(t, t0, t1, t2, t3):
    if t <= t0 or t >= t3:
        return 0.0
    if t < t1:
        return smooth((t - t0) / max(t1 - t0, 1e-6))
    if t <= t2:
        return 1.0
    return 1.0 - smooth((t - t2) / max(t3 - t2, 1e-6))


# ---------------------------------------------------------------------------
# FBX 装载 / 底姿采样（同 v2）
# ---------------------------------------------------------------------------

def _load_fbx_armature(stem, clear=True):
    fbx_path = os.path.join(RAW_DIR, f"Animation_Mixamo_{stem}.fbx")
    if not os.path.exists(fbx_path):
        raise FileNotFoundError(f"Missing raw Mixamo FBX: {fbx_path}")
    if clear:
        bpy.ops.wm.read_factory_settings(use_empty=True)
    prev = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=fbx_path, automatic_bone_orientation=False, ignore_leaf_bones=False)
    new = [o for o in bpy.data.objects if o not in prev]
    arm = next(o for o in new if o.type == "ARMATURE")
    for bone in arm.data.bones:
        if bone.name.startswith(PREFIX):
            bone.name = bone.name[len(PREFIX):]
    for obj in new:
        if obj.type == "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)
    for pb in arm.pose.bones:
        pb.rotation_mode = "QUATERNION"
    act = arm.animation_data.action
    src_start, src_end = act.frame_range
    return arm, int(round(src_start)), max(1, int(round(src_end - src_start)))


def load_base_fbx(stem, total_frames):
    arm, src_start, src_len = _load_fbx_armature(stem, clear=True)
    arm.name = "Armature"
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 1
    scene.frame_end = int(total_frames)
    return arm, src_start, src_len


def sample_base_pose_series(arm, src_start, src_len, total_frames, loop_base=True, base_map=None):
    scene = bpy.context.scene
    bone_names = [pb.name for pb in arm.pose.bones]
    series = []
    if base_map:
        base_map = [(t, src_len / FPS if offset is None else offset) for t, offset in base_map]
    for f in range(1, total_frames + 1):
        if base_map:
            # base_map：[(clip_t, src_offset_sec), ...] 片段本地秒 → 源帧偏移，可做保持+压缩段
            t = (f - 1) / float(FPS)
            off = 0.0
            for i in range(len(base_map) - 1):
                t0, o0 = base_map[i]
                t1, o1 = base_map[i + 1]
                if t0 - 1e-6 <= t <= t1 + 1e-6:
                    u = 0.0 if t1 <= t0 else (t - t0) / (t1 - t0)
                    off = o0 + (o1 - o0) * u
                    break
            else:
                off = base_map[-1][1] if t > base_map[-1][0] else base_map[0][1]
            sf = src_start + int(round(off * FPS))
        elif loop_base:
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


def sample_ref_pose(arm_ref, src_start, src_len, t, loop=True):
    """参考层在本地秒 t 的各骨 pose（直接评 fcurve，不动场景帧——场景帧会冲掉正在打的 action）。"""
    act = arm_ref.animation_data.action
    if act is None:
        return {}
    if loop:
        sf = src_start + (int(round(t * FPS)) % max(1, src_len))
    else:
        sf = min(src_start + src_len, max(src_start, src_start + int(round(t * FPS))))
    # Blender 4.4+ layered action：fcurves 在 channelbag 里
    fcs = getattr(act, "fcurves", None)
    if fcs is None:
        fcs = []
        try:
            for layer in act.layers:
                for strip in layer.strips:
                    for cb in strip.channelbags:
                        fcs.extend(cb.fcurves)
        except AttributeError:
            pass
    loc = {}
    quat = {}
    for fc in fcs:
        dp = fc.data_path
        if not dp.startswith('pose.bones["'):
            continue
        end = dp.index('"]')
        bname = dp[12:end]
        if bname.startswith(PREFIX):
            bname = bname[len(PREFIX):]
        prop = dp[end + 3:]
        if prop == "rotation_quaternion":
            quat.setdefault(bname, [1.0, 0.0, 0.0, 0.0])[fc.array_index] = fc.evaluate(sf)
        elif prop == "location":
            loc.setdefault(bname, [0.0, 0.0, 0.0])[fc.array_index] = fc.evaluate(sf)
    out = {}
    for bname in set(loc) | set(quat):
        out[bname] = (Vector(loc.get(bname, [0.0, 0.0, 0.0])),
                      Quaternion(quat.get(bname, [1.0, 0.0, 0.0, 0.0])).normalized())
    return out


def build_character_axes(arm):
    """角色世界 Right / Back(v2 的 fwd) / Up 轴（Blender Z-up）。front = −Back。"""
    bones = arm.data.bones
    p_l = arm.matrix_world @ bones["LeftArm"].head_local
    p_r = arm.matrix_world @ bones["RightArm"].head_local
    up = Vector((0.0, 0.0, 1.0))
    right = (p_r - p_l)
    right.z = 0.0
    right.normalize()
    fwd = right.cross(up).normalized()
    return right, fwd, up


def spec_vec(axes, v):
    """spec 坐标 (right, front, up) → Blender 世界向量。front = −axes.fwd。"""
    right, fwd, up = axes
    return right * v[0] - fwd * v[1] + up * v[2]


def _iter_action_fcurves(act):
    fcs = getattr(act, "fcurves", None)
    if fcs is not None and len(fcs):
        return list(fcs)
    out = []
    try:
        for layer in act.layers:
            for strip in layer.strips:
                for cb in strip.channelbags:
                    out.extend(cb.fcurves)
    except AttributeError:
        pass
    return out


def smooth_baked_rotations(arm):
    """Remove isolated 30 fps rotation reversals while keeping held poses and endpoints."""
    groups = {}
    for curve in _iter_action_fcurves(arm.animation_data.action):
        if curve.data_path.endswith("rotation_quaternion"):
            groups.setdefault(curve.data_path, {})[curve.array_index] = curve
    threshold = math.radians(10)
    corrected = 0
    for curves in groups.values():
        points = [curves[i].keyframe_points for i in range(4)]
        count = len(points[0])
        rotations = [Quaternion(tuple(track[i].co.y for track in points)).normalized()
                     for i in range(count)]
        for _ in range(8):
            updated = rotations.copy()
            changed = 0
            for i in range(1, count - 1):
                midpoint = rotations[i - 1].slerp(rotations[i + 1], 0.5)
                dot = min(1.0, abs(rotations[i].dot(midpoint)))
                error = 2.0 * math.acos(dot)
                if error > threshold:
                    updated[i] = rotations[i].slerp(midpoint, 1.0 - threshold * 0.75 / error)
                    changed += 1
            corrected += changed
            rotations = updated
            if not changed:
                break
        for i, rotation in enumerate(rotations):
            if i:
                rotation.make_compatible(rotations[i - 1])
            for component, track in enumerate(points):
                key = track[i]
                key.co.y = rotation[component]
                key.interpolation = "LINEAR"
        for curve in curves.values():
            curve.update()
    return corrected


def world_to_spec(arm, axes, p_world):
    """世界点 → spec 坐标 (right, front, up)，原点 = 根节点地面投影。"""
    right, fwd, up = axes
    origin = arm.matrix_world.translation.copy()
    origin.z = 0.0
    d = p_world - origin
    return (d.dot(right), d.dot(-fwd), d.z)


def resolve_spec_target(arm, axes, tgt):
    """IK/注视/接触目标 → 世界点。tuple = spec 局部 (right,front,up)；
    dict {"rel": 骨名, "off": (r,f,u)} = 该骨当前世界位置 + 角色系偏移（碰自己的动作用它）。"""
    if isinstance(tgt, dict):
        return _bone_head_world(arm, tgt["rel"]) + spec_vec(axes, tgt["off"])
    return spec_vec(axes, tgt)


def _shoulder_spec_front(arm, axes, side):
    """肩关节 head 的 spec front 分量（IK 目标不允许在其后 0.3m 以内）。"""
    p = _bone_head_world(arm, f"{side}Arm")
    return world_to_spec(arm, axes, p)[1]


def world_offset_to_hips_local(arm, offset_world):
    bone = arm.data.bones["Hips"]
    m_world = (arm.matrix_world @ bone.matrix_local).to_3x3()
    return m_world.inverted() @ offset_world


def _set_bone_world_rot(arm, pb, new_rot_w):
    mw = arm.matrix_world
    cur_world = mw @ pb.matrix
    loc, rot_w, scale = cur_world.decompose()
    new_world = Matrix.Translation(loc) @ new_rot_w.to_matrix().to_4x4() @ Matrix.Diagonal((scale.x, scale.y, scale.z, 1.0))
    pb.matrix = mw.inverted() @ new_world


def apply_world_delta_pose_bone(arm, bname, axes, pitch=0.0, yaw=0.0, roll=0.0, view_layer=None):
    """spec 轴系世界增量：pitch 绕 right（+ 前倾）、yaw 绕 up（+ 左转）、roll 绕 front（+ 右倾）。
    pb.matrix 赋值是延迟求值的：父子骨连续写之间必须 view_layer.update()，否则子骨读到陈旧矩阵。"""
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
        # R×U = −front：绕 right 转 −pitch 才是上方向往 front（前倾）
        q_world = Quaternion(right, math.radians(-pitch)) @ q_world
    if abs(roll) > 1e-4:
        q_world = Quaternion(-fwd, math.radians(roll)) @ q_world
    mw = arm.matrix_world
    cur_world = mw @ pb.matrix
    loc, rot_w, scale = cur_world.decompose()
    _set_bone_world_rot(arm, pb, (q_world @ rot_w).normalized())
    if view_layer is not None:
        view_layer.update()


def aim_bone_world(arm, bname, axes, target_dir_spec, weight=1.0):
    """骨 +Y 轴朝 spec 方向 (right,front,up) 转。"""
    w = clamp01(weight)
    if w < 1e-4:
        return
    pb = arm.pose.bones.get(bname)
    if pb is None:
        return
    tdir = spec_vec(axes, target_dir_spec)
    if tdir.length < 1e-5:
        return
    tdir.normalize()
    mw = arm.matrix_world
    cur_world = mw @ pb.matrix
    loc, rot_w, scale = cur_world.decompose()
    cur_dir = (rot_w @ Vector((0.0, 1.0, 0.0))).normalized()
    q_full = cur_dir.rotation_difference(tdir)
    q_blend = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_full, w)
    _set_bone_world_rot(arm, pb, (q_blend @ rot_w).normalized())


def _bone_head_world(arm, bname):
    pb = arm.pose.bones[bname]
    return (arm.matrix_world @ pb.matrix) @ Vector((0.0, 0.0, 0.0))


def _aim_bone_toward_point(arm, bname, target_world, weight=1.0):
    """骨 +Y 轴指向世界点（用于 IK 上臂/前臂）。"""
    pb = arm.pose.bones.get(bname)
    if pb is None:
        return
    head = _bone_head_world(arm, bname)
    tdir = target_world - head
    if tdir.length < 1e-5:
        return
    tdir.normalize()
    mw = arm.matrix_world
    loc, rot_w, scale = (mw @ pb.matrix).decompose()
    cur_dir = (rot_w @ Vector((0.0, 1.0, 0.0))).normalized()
    q_full = cur_dir.rotation_difference(tdir)
    q_blend = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(q_full, clamp01(weight))
    _set_bone_world_rot(arm, pb, (q_blend @ rot_w).normalized())


def solve_arm_ik(arm, side, target_world, pole_dir_world, weight, view_layer, prev=None, max_deg=28.0):
    """两骨解析 IK：Arm(+Y→肘) / ForeArm(+Y→腕) / Hand。target_world=腕目标，pole=肘弯曲参考方向。
    prev={side:(elbow_dir, wrist_dir)} 时每帧骨向限速 max_deg（snap 帧由调用方跳过 prev 防豁免丢失）。"""
    s_name, e_name = f"{side}Arm", f"{side}ForeArm"
    if arm.pose.bones.get(s_name) is None or arm.pose.bones.get(e_name) is None:
        return
    s_pos = _bone_head_world(arm, s_name)
    e_pos = _bone_head_world(arm, e_name)
    w_pos = _bone_head_world(arm, f"{side}Hand") if arm.pose.bones.get(f"{side}Hand") else e_pos + Vector((0, 0, -0.2))
    l1 = max(1e-4, (e_pos - s_pos).length)
    l2 = max(1e-4, (w_pos - e_pos).length)
    to_t = target_world - s_pos
    dist = min(max(to_t.length, 1e-3), (l1 + l2) * 0.98)
    n = to_t.normalized() if to_t.length > 1e-5 else Vector((0, 1, 0))
    pole = pole_dir_world.copy()
    if pole.length < 1e-5:
        pole = Vector((0, 0, -1))
    pole = (pole - n * pole.dot(n))
    if pole.length < 1e-5:
        pole = Vector((0, 0, -1)) - n * Vector((0, 0, -1)).dot(n)
        if pole.length < 1e-5:
            pole = n.orthogonal()
    pole.normalize()
    cos_a = max(-1.0, min(1.0, (l1 * l1 + dist * dist - l2 * l2) / (2.0 * l1 * dist)))
    sin_a = math.sqrt(max(0.0, 1.0 - cos_a * cos_a))
    elbow_dir = (n * cos_a + pole * sin_a).normalized()
    elbow_pos = s_pos + elbow_dir * l1
    tgt_pos = s_pos + n * dist
    if prev is not None:
        pe, pt = prev.get(side, (None, None))
        e_dir = elbow_dir
        t_dir = (tgt_pos - elbow_pos).normalized()
        if pe is not None:
            a = math.degrees(pe.angle(e_dir))
            if a > max_deg:
                q = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(pe.rotation_difference(e_dir), max_deg / a)
                e_dir = (q @ pe).normalized()
                elbow_pos = s_pos + e_dir * l1
                t_dir = (tgt_pos - elbow_pos).normalized()
        if pt is not None:
            a2 = math.degrees(pt.angle(t_dir))
            if a2 > max_deg:
                q2 = Quaternion((1.0, 0.0, 0.0, 0.0)).slerp(pt.rotation_difference(t_dir), max_deg / a2)
                t_dir = (q2 @ pt).normalized()
        prev[side] = (e_dir, t_dir)
        tgt_pos = elbow_pos + t_dir * min(l2, (tgt_pos - elbow_pos).length)
    _aim_bone_toward_point(arm, s_name, elbow_pos, weight)
    view_layer.update()
    _aim_bone_toward_point(arm, e_name, tgt_pos, weight)
    view_layer.update()
    # 二次校正：Hand 头不完全等于 ForeArm 尾端时按实际误差补瞄一次
    if weight > 1e-4 and arm.pose.bones.get(f"{side}Hand") is not None:
        for _ in range(3):
            err = tgt_pos - _bone_head_world(arm, f"{side}Hand")
            if err.length <= 1e-4:
                break
            _aim_bone_toward_point(arm, e_name, tgt_pos + err, weight)
            view_layer.update()


def apply_hand_orientation(arm, side, axes, dir_spec, roll_deg, weight):
    """Hand +Y 指向 dir（spec），再绕自身 +Y 滚 roll。"""
    pb = arm.pose.bones.get(f"{side}Hand")
    if pb is None:
        return
    if dir_spec is not None:
        aim_bone_world(arm, f"{side}Hand", axes, dir_spec, weight)
    if abs(roll_deg) > 1e-4 and weight > 1e-4:
        mw = arm.matrix_world
        cur_world = mw @ pb.matrix
        loc, rot_w, scale = cur_world.decompose()
        axis = (rot_w @ Vector((0.0, 1.0, 0.0))).normalized()
        q = Quaternion(axis, math.radians(roll_deg) * weight)
        _set_bone_world_rot(arm, pb, (q @ rot_w).normalized())


def _head_face_dir(arm):
    """脸轴 = Head 局部 +Z 的世界方向（rest 下与 front 夹角 <15°，启动自检保证）。"""
    rot_w = (arm.matrix_world @ arm.pose.bones["Head"].matrix).to_quaternion()
    return (rot_w @ Vector((0.0, 0.0, 1.0))).normalized()


def _face_yaw_pitch(face_dir, axes):
    """脸轴在角色坐标系拆成 yaw（front 向右为正）与 pitch（向上为正）。"""
    right, fwd, up = axes
    front = -fwd
    yaw = math.atan2(face_dir.dot(right), face_dir.dot(front))
    pitch = math.asin(max(-1.0, min(1.0, face_dir.dot(up))))
    return yaw, pitch


def _wrap_pi(a):
    while a > math.pi:
        a -= 2.0 * math.pi
    while a < -math.pi:
        a += 2.0 * math.pi
    return a


def apply_gaze(arm, axes, target_world, neck_share, limits_deg, weight, view_layer,
               pitch_min_deg=-35.0, pitch_max_deg=40.0):
    """注视：在胸腔坐标系分解目标方位角/仰角，Neck/Head 按 share 分配；
    yaw 限 ±limits_deg（合计），pitch 限 [pitch_min, pitch_max]，不加 roll。"""
    head_pb = arm.pose.bones.get("Head")
    if head_pb is None:
        return
    right, fwd, up = axes
    front = -fwd
    mw = arm.matrix_world
    head_pos = _bone_head_world(arm, "Head")
    to_t = target_world - head_pos
    if to_t.length < 1e-4:
        return
    d = to_t.normalized()
    yaw_t = math.atan2(d.dot(right), d.dot(front))
    pitch_t = math.asin(max(-1.0, min(1.0, d.dot(up))))
    yaw_lim = math.radians(limits_deg)
    yaw_t = max(-yaw_lim, min(yaw_lim, yaw_t))
    pitch_t = max(math.radians(pitch_min_deg), min(math.radians(pitch_max_deg), pitch_t))
    w = clamp01(weight)

    def _needed_delta():
        face = _head_face_dir(arm)
        yaw_c, pitch_c = _face_yaw_pitch(face, axes)
        return _wrap_pi(yaw_t - yaw_c), pitch_t - pitch_c

    def _turn(bname, dyaw, dpitch):
        pb = arm.pose.bones.get(bname)
        if pb is None:
            return
        rot_w = (mw @ pb.matrix).to_quaternion()
        # +pitch 绕 right 抬头（front→up）；目标在右（yaw>0）时绕 up 要取反（绕 +up 正转是 front→left）
        q = Quaternion(up, -dyaw) @ Quaternion(right, dpitch)
        _set_bone_world_rot(arm, pb, (q @ rot_w).normalized())

    dyaw, dpitch = _needed_delta()
    _turn("Neck", dyaw * neck_share * w, dpitch * neck_share * w)
    view_layer.update()
    dyaw2, dpitch2 = _needed_delta()
    _turn("Head", dyaw2 * w, dpitch2 * w)
    view_layer.update()


def apply_fingers(arm, side, weights_by_preset):
    """手指预设按权重混合（各关节角按权重线性），附加在当前姿势上绕局部 X 轴弯。"""
    for group in FINGER_GROUPS:
        curl = [0.0, 0.0, 0.0]
        total = 0.0
        for preset, w in weights_by_preset.items():
            spec = FINGER_PRESETS.get(preset)
            if spec is None or group not in spec:
                continue
            total += w
            for j in range(3):
                curl[j] += spec[group][j] * w
        if total < 1e-4:
            continue
        for j in range(3):
            bname = f"{side}Hand{group}{j + 1}"
            pb = arm.pose.bones.get(bname)
            if pb is None:
                continue
            q = Quaternion((1.0, 0.0, 0.0), math.radians(curl[j] * FINGER_CURL_SIGN))
            pb.rotation_quaternion = pb.rotation_quaternion @ q


def clamp_floor_grounding(arm, min_z_target=0.03):
    mw = arm.matrix_world
    min_z = 1e9
    for bname in GROUND_BONES:
        pb = arm.pose.bones.get(bname)
        if pb is None:
            continue
        p_head = mw @ pb.head
        p_tail = mw @ pb.tail
        min_z = min(min_z, p_head.z, p_tail.z)
    if min_z < min_z_target:
        lift = min_z_target - min_z
        pb_hips = arm.pose.bones["Hips"]
        pb_hips.location = pb_hips.location + world_offset_to_hips_local(arm, Vector((0.0, 0.0, lift)))


# ---------------------------------------------------------------------------
# 通道插值：keys = [(t, value), ...]；第三元 flags dict 可带 "snap" / "bounce"
# ---------------------------------------------------------------------------

def _zero_like(v):
    if isinstance(v, (int, float)):
        return 0.0
    if isinstance(v, dict):
        return {k: _zero_like(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [0.0] * len(v)
    return None


def _lerp(a, b, u):
    if a is None or b is None:
        return b if u >= 0.5 else a
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return a + (b - a) * u
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return [x + (y - x) * u for x, y in zip(a, b)]
    if isinstance(a, dict) and isinstance(b, dict):
        out = {}
        for k, av in a.items():
            out[k] = _lerp(av, b.get(k), u) if k in b else _lerp(av, _zero_like(av), u)
        for k, bv in b.items():
            if k not in a:
                out[k] = _lerp(_zero_like(bv), bv, u)
        return out
    return b if u >= 0.5 else a


def _sub(a, b):
    if isinstance(a, (int, float)):
        return a - b
    if isinstance(a, dict) and isinstance(b, dict):
        out = dict(a)
        for k, v in b.items():
            if k in out and isinstance(out[k], (int, float, list, dict)) and isinstance(v, type(out[k])):
                out[k] = _sub(out[k], v)
        return out
    if isinstance(a, (list, tuple)) and isinstance(b, (list, tuple)):
        return [x - y for x, y in zip(a, b)]
    return a


def _add(a, b):
    if isinstance(a, (int, float)):
        return a + b
    if isinstance(a, dict) and isinstance(b, dict):
        out = dict(a)
        for k, v in b.items():
            out[k] = _add(out[k], v) if k in out else v
        return out
    if not isinstance(a, (list, tuple)) or not isinstance(b, (list, tuple)):
        return b if isinstance(b, (int, float, list, tuple, dict)) else a
    return [x + y for x, y in zip(a, b)]


def _scale(a, s):
    if isinstance(a, (int, float)):
        return a * s
    if isinstance(a, dict):
        return {k: _scale(v, s) for k, v in a.items()}
    if not isinstance(a, (list, tuple)):
        return a
    return [_scale(x, s) for x in a]


def eval_channel(keys, t):
    """逐通道求值。key = (t, value) 或 (t, value, flags)；flags:
      snap   —— 该键的到达段压短成快到位 + 到位后 2 帧 18% 过冲回落（耳光/刺/推/啐）
      bounce —— 到点后 0.28 s 内朝上一段方向衰减回弹"""
    if not keys:
        return None
    if t <= keys[0][0]:
        return keys[0][1]
    if t >= keys[-1][0]:
        return keys[-1][1]
    for i in range(len(keys) - 1):
        t0, v0 = keys[i][0], keys[i][1]
        t1, v1 = keys[i + 1][0], keys[i + 1][1]
        if t0 <= t <= t1:
            flags = keys[i + 1][2] if len(keys[i + 1]) > 2 else {}
            u = (t - t0) / max(1e-6, t1 - t0)
            v = _lerp(v0, v1, smooth(u))
            if flags.get("snap"):
                # 到位过冲：u∈[0.92,1] 内加 18% 超出再回落
                if u > 0.92:
                    over = math.sin((u - 0.92) / 0.08 * math.pi) * 0.18
                    v = _add(v, _scale(_sub(v1, v0), over))
            prev_flags = keys[i][2] if len(keys[i]) > 2 else {}
            if prev_flags.get("bounce") and i > 0:
                # 到点后 0.28 s 内沿来向衰减回弹
                dt_after = t - t0
                if dt_after <= 0.28:
                    decay = math.sin(math.pi * dt_after / 0.28) * 0.3
                    v = _add(v, _scale(_sub(v0, keys[i - 1][1]), decay))
            return v
    return keys[-1][1]


def _finger_weights(value):
    """fingers 通道值 → {preset: weight}。值可为预设名、{preset:w} 或权重 dict。"""
    if value is None:
        return {}
    if isinstance(value, str):
        return {value: 1.0} if value != "none" else {}
    return {k: v for k, v in value.items() if isinstance(v, (int, float))}


# ---------------------------------------------------------------------------
# 启动自检 + 逐帧客观检查
# ---------------------------------------------------------------------------

SELFCHECK_DONE = False


def selfcheck_conventions(arm, axes, view_layer):
    """静止姿势验证：1) +pitch 让 Head 世界位置往 front；2) 脸轴 Head+Z 与 front 夹角 <15°。"""
    global SELFCHECK_DONE
    if SELFCHECK_DONE:
        return
    right, fwd, up = axes
    front = -fwd
    h0 = _bone_head_world(arm, "Head")
    apply_world_delta_pose_bone(arm, "Spine", axes, pitch=20.0)
    view_layer.update()
    h1 = _bone_head_world(arm, "Head")
    move = (h1 - h0).dot(front)
    apply_world_delta_pose_bone(arm, "Spine", axes, pitch=-20.0)
    view_layer.update()
    if move <= 1e-4:
        raise RuntimeError(f"[OpeningBake v3] SELF-CHECK FAIL: +pitch 未前倾 (front 分量 {move:.4f})")
    face = _head_face_dir(arm)
    face_h = face - up * face.dot(up)  # 只比水平朝向（蹲/跪姿头自然低俯，不算脸轴错）
    if face_h.length < 1e-3:
        raise RuntimeError("[OpeningBake v3] SELF-CHECK FAIL: 脸轴几乎竖直，无法判定水平朝向")
    ang = math.degrees(math.acos(max(-1.0, min(1.0, face_h.normalized().dot(front)))))
    # 底姿本身可能带头部偏转（RifleIdle 看斜前方 ~21°）：这里验的是脸轴约定不是姿势，
    # 阈值放到 30°；真正翻头（>90°）仍然拦得住。
    if ang >= 30.0:
        raise RuntimeError(f"[OpeningBake v3] SELF-CHECK FAIL: 脸轴与 front 水平夹角 {ang:.1f}°")
    SELFCHECK_DONE = True
    print(f"[OpeningBake v3] self-check OK (pitch front-move {move * 1000:.0f}mm, face axis {ang:.1f}°)")


CHECK_LIMITS = {
    "stand": {"fwd": 40.0, "back": 20.0, "side": 20.0},
    "crouch": {"fwd": 40.0, "back": 20.0, "side": 20.0},
    "squat": {"fwd": 50.0, "back": 20.0, "side": 20.0},
    "kneel": {"fwd": 35.0, "back": 20.0, "side": 20.0},
    "sit": {"fwd": 40.0, "back": 20.0, "side": 20.0},
    "prone": None,
    "crawl": None,
}
CHECK_STATE = {}


def _collect_snap_frames(channels):
    """channels 里所有带 snap flag 的键时刻 → 帧号集合。"""
    times = set()

    def scan(x):
        if isinstance(x, dict):
            for v in x.values():
                scan(v)
        elif isinstance(x, (list, tuple)):
            if (len(x) >= 2 and isinstance(x[0], (int, float))
                    and any((isinstance(f, dict) and f.get("snap")) for f in x[2:])):
                times.add(int(round(x[0] * FPS)) + 1)
            else:
                for v in x:
                    scan(v)

    scan(channels)
    return times


def check_frame(arm, axes, name, t, frame, posture, spec, out):
    """逐帧客观检查：躯干倾角/头限幅/关节最低点/手臂翻转；spec.checks 里的拍点
    contacts（≤0.04m）与 gazeAt（注视误差≤15°）在对应帧检查。"""
    rec = []
    mw = arm.matrix_world
    right, fwd, up = axes
    front = -fwd
    checks = spec.get("checks", {})
    if name not in CHECK_STATE:
        snap = _collect_snap_frames(spec.get("channels", {}))
        for w0, w1 in checks.get("snapWindows", []):
            snap.update(range(int(w0 * FPS) + 1, int(w1 * FPS) + 2))
        CHECK_STATE[name] = {"prev": {}, "snap": snap}
    st = CHECK_STATE[name]
    allow_deg = 0.0
    for w0, w1, deg in checks.get("allowLean", []):
        if w0 - 1e-3 <= t <= w1 + 1e-3:
            allow_deg = max(allow_deg, deg)
    eff_posture = posture
    for w0, w1, p in checks.get("postureAt", []):
        if w0 - 1e-3 <= t <= w1 + 1e-3:
            eff_posture = p
    limits = CHECK_LIMITS.get(eff_posture)
    if limits is not None:
        rot = (mw @ arm.pose.bones["Spine2"].matrix).to_quaternion()
        axis = (rot @ Vector((0.0, 1.0, 0.0))).normalized()
        fwd_lean = math.degrees(math.asin(max(-1.0, min(1.0, axis.dot(front)))))
        side_lean = math.degrees(math.asin(max(-1.0, min(1.0, axis.dot(right)))))
        fwd_lim = max(limits["fwd"], allow_deg)
        back_lim = max(limits["back"], allow_deg)
        side_lim = max(limits["side"], allow_deg)
        if fwd_lean > fwd_lim:
            rec.append(f"躯干前倾 {fwd_lean:.0f}° > {fwd_lim:.0f}°")
        if -fwd_lean > back_lim:
            rec.append(f"躯干后仰 {-fwd_lean:.0f}° > {back_lim:.0f}°")
        if abs(side_lean) > side_lim:
            rec.append(f"躯干侧倾 {side_lean:+.0f}° |>{side_lim:.0f}°|")
        face = _head_face_dir(arm)
        hy, hp = _face_yaw_pitch(face, axes)
        yaw_lim = 75.0
        for w0, w1, deg in checks.get("allowHeadYaw", []):
            if w0 - 1e-3 <= t <= w1 + 1e-3:
                yaw_lim = max(yaw_lim, deg)
        if abs(math.degrees(hy)) > yaw_lim:
            rec.append(f"头 yaw {math.degrees(hy):+.0f}° >{yaw_lim:.0f}°")
        hp_min, hp_max = -35.0, 40.0
        for w0, w1, bounds in checks.get("allowHead", []):
            if w0 - 1e-3 <= t <= w1 + 1e-3:
                hp_min, hp_max = bounds
        if not (math.radians(hp_min) <= hp <= math.radians(hp_max)):
            rec.append(f"头 pitch {math.degrees(hp):+.0f}° 出界[{hp_min:.0f},{hp_max:.0f}]")
        hup = ((mw @ arm.pose.bones["Head"].matrix).to_quaternion()
               @ Vector((0.0, 1.0, 0.0))).normalized()
        if hup.dot(up) <= 0.2 and eff_posture not in ("prone", "crawl") and hp_min > -60.0:
            rec.append(f"头上方向与世界上方点积 {hup.dot(up):.2f} ≤0.2")
        if posture == "kneel":
            knee_free = any(w0 - 1e-3 <= t <= w1 + 1e-3 for w0, w1 in checks.get("allowKnee", []))
            if not knee_free:
                # Leg 骨头端 = 膝关节中心，贴地跪姿实测 ~4.5cm（膝半径），阈值 6cm
                ks = [abs(_bone_head_world(arm, kb).z) for kb in ("LeftLeg", "RightLeg")]
                if min(ks) > 0.06:
                    rec.append(f"跪姿双膝离地 {min(ks) * 100:.1f}cm >6cm")
    low = min(((mw @ pb.matrix).translation.z for pb in arm.pose.bones), default=0.0)
    if low < -0.005 and eff_posture not in ("prone", "crawl"):
        rec.append(f"关节最低点 {low * 100:.1f}cm <0")
    for bn in ("LeftArm", "LeftForeArm", "RightArm", "RightForeArm"):
        q = (mw @ arm.pose.bones[bn].matrix).to_quaternion()
        prev = st["prev"].get(bn)
        if prev is not None:
            ang = math.degrees(2.0 * math.acos(max(-1.0, min(1.0, abs(q.dot(prev))))))
            if ang > 30.0 and not any(abs(frame - sf) <= 5 for sf in st["snap"]):
                rec.append(f"{bn} 单帧转 {ang:.0f}° >30°（非 snap 帧）")
        st["prev"][bn] = q
    # 接触拍点：取拍点 ±0.1s 内最小距离（snap 帧采样可能错过最近帧），容差默认 4cm
    cmin = st.setdefault("cmin", {})
    creport = st.setdefault("creport", set())
    for ci, entry in enumerate(checks.get("contacts", [])):
        ct, bone, tgt = entry[0], entry[1], entry[2]
        tol = entry[3] if len(entry) > 3 else 0.04
        if abs(t - ct) <= 0.1:
            hw0 = _bone_head_world(arm, bone)
            tw0 = resolve_spec_target(arm, axes, tgt)
            d = (hw0 - tw0).length
            if d < cmin.get(ci, (9e9,))[0]:
                cmin[ci] = (d, t, tuple(round(v, 3) for v in hw0), tuple(round(v, 3) for v in tw0))
        if t > ct + 0.1 and ci not in creport:
            creport.add(ci)
            cm = cmin.get(ci, (9e9,))
            d = cm[0]
            if d > tol:
                rec.append(f"接触 {bone}@{ct}s 最小距目标 {d * 100:.1f}cm >{tol * 100:.0f}cm @t={cm[1]} "
                           f"hand_w={cm[2]} tgt_w={cm[3]}")
    gkeys = spec.get("channels", {}).get("gaze", {}).get("head", [])
    for ct in checks.get("gazeAt", []):
        if abs(t - ct) < 0.5 / FPS:
            g = eval_channel(gkeys, ct)
            if g is not None:
                face = _head_face_dir(arm)
                # 只判限幅内目标：所需 yaw/pitch 超出头限幅的目标由躯干补，豁免
                chest_q = (mw @ arm.pose.bones["Spine2"].matrix).to_quaternion()
                gw = resolve_spec_target(arm, axes, g)
                td = (chest_q.inverted() @ (gw - _bone_head_world(arm, "Head")).normalized())
                tyaw = math.degrees(math.atan2(td.x, td.z))
                tpit = math.degrees(math.asin(max(-1.0, min(1.0, td.y))))
                if abs(tyaw) <= 75.0 and -35.0 <= tpit <= 40.0:
                    err = math.degrees(face.angle(gw - _bone_head_world(arm, "Head")))
                    if err > 15.0:
                        rec.append(f"注视误差 {err:.0f}° >15° @t={ct}")
    if rec:
        out.append({"clip": name, "t": round(t, 3), "frame": frame, "issues": rec})


# ---------------------------------------------------------------------------
# v3 主求值：底姿层 → 参考层混入 → 表演通道层 → 地面夹紧 → 打关键帧
# ---------------------------------------------------------------------------

def compact_opening_clip(path):
    """Keep the authored rotations and hip movement in the Blender armature-only GLB."""
    with open(path, "rb") as stream:
        raw = stream.read()
    json_size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:20 + json_size])
    if doc.get("meshes") or len(doc["animations"]) != 1 or len(doc["buffers"]) != 1:
        raise ValueError(f"Expected a single skeleton animation: {path}")
    animation = doc["animations"][0]
    samplers = animation["samplers"]
    keep = []
    for channel in animation["channels"]:
        target = channel["target"]
        if target["path"] == "rotation" or doc["nodes"][target["node"]]["name"] == "Hips":
            keep.append(channel)
    animation["channels"] = keep
    animation["samplers"] = [samplers[ch["sampler"]] for ch in keep]
    used = {skin["inverseBindMatrices"] for skin in doc.get("skins", []) if "inverseBindMatrices" in skin}
    for index, (channel, sampler) in enumerate(zip(keep, animation["samplers"])):
        channel["sampler"] = index
        used.update((sampler["input"], sampler["output"]))
    accessor_ids = sorted(used)
    remap = {old: new for new, old in enumerate(accessor_ids)}
    doc["accessors"] = [doc["accessors"][i] for i in accessor_ids]
    for sampler in animation["samplers"]:
        sampler["input"] = remap[sampler["input"]]
        sampler["output"] = remap[sampler["output"]]
    for skin in doc.get("skins", []):
        if "inverseBindMatrices" in skin:
            skin["inverseBindMatrices"] = remap[skin["inverseBindMatrices"]]
    payload = memoryview(raw)[28 + json_size:]
    old_views = doc["bufferViews"]
    views, indices, binary = [], {}, bytearray()
    for accessor in doc["accessors"]:
        old = accessor["bufferView"]
        if old not in indices:
            view = old_views[old]
            offset = view.get("byteOffset", 0)
            indices[old] = len(views)
            views.append({**view, "byteOffset": len(binary)})
            binary.extend(payload[offset:offset + view["byteLength"]])
            binary.extend(bytes(-len(binary) % 4))
        accessor["bufferView"] = indices[old]
    doc["bufferViews"] = views
    doc["buffers"][0]["byteLength"] = len(binary)
    header = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    header += b" " * (-len(header) % 4)
    with open(path, "wb") as stream:
        stream.write(struct.pack("<4sIIII", b"glTF", 2, 28 + len(header) + len(binary), len(header), 0x4E4F534A))
        stream.write(header)
        stream.write(struct.pack("<I4s", len(binary), b"BIN"+bytes(1)))
        stream.write(binary)


def apply_and_export(spec):
    name = spec["name"]
    stem = f"Animation_Opening_{name}"
    total_frames = int(round(spec["duration"] * FPS)) + 1
    arm, src_start, src_len = load_base_fbx(spec["base"], total_frames)
    axes = build_character_axes(arm)
    right, fwd, up = axes

    # 参考层（可选）：另一条 FBX 的骨架，帧帧采样后按权重混入上半身骨
    ref = spec.get("ref")
    arm_ref = None
    ref_weight_keys = None
    if ref:
        arm_ref, ref_start, ref_len = _load_fbx_armature(ref["fbx"], clear=False)
        ref_weight_keys = ref.get("weights", [(0.0, ref.get("weight", 0.3))])
        ref_bones = ref.get("bones", UPPER_BONES)

    bone_names, series = sample_base_pose_series(
        arm, src_start, src_len, total_frames, loop_base=spec.get("loop_base", True),
        base_map=spec.get("base_map")
    )
    posture = spec.get("posture", "stand")
    run_checks = spec.get("runChecks", True)
    checks_out = spec.setdefault("_checks", [])

    # 表演通道：{channel_type: {key: keys}}
    channels = spec.get("channels", {})

    new_action = bpy.data.actions.new(name=stem)
    arm.animation_data.action = new_action
    if not SELFCHECK_DONE:
        # 基础动作已采样；在绑定姿势核对坐标轴，独立烘一条动作也适用。
        for bone in arm.pose.bones:
            bone.location = (0.0, 0.0, 0.0)
            bone.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            bone.scale = (1.0, 1.0, 1.0)
        bpy.context.view_layer.update()
        selfcheck_conventions(arm, axes, bpy.context.view_layer)
    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = total_frames
    view_layer = bpy.context.view_layer
    ground_clamp = spec.get("ground_clamp", True)
    min_z_target = spec.get("min_z_target", 0.03)
    ik_prev = {}
    snap_frames = _collect_snap_frames(channels)
    for w0, w1 in spec.get("checks", {}).get("snapWindows", []):
        snap_frames.update(range(int(w0 * FPS) + 1, int(w1 * FPS) + 2))
    # 参考层采样用临时场景帧切换：先把 base 循环序列采完（上面已采），ref 在帧循环里现采。

    for idx in range(total_frames):
        frame = idx + 1
        t = idx / float(FPS)

        base_frame = series[idx]
        for bname in bone_names:
            pb = arm.pose.bones[bname]
            loc, rot = base_frame[bname]
            pb.location = loc.copy()
            pb.rotation_quaternion = rot.copy()
            pb.scale = (1.0, 1.0, 1.0)
        # 重置 basis 后必须先求值：否则下面 pb.matrix 读到上一帧（含 delta）的陈旧矩阵，
        # 世界增量会逐帧累积成滚转
        view_layer.update()

        # 参考层混入（同骨架：直接 slerp pose 旋转）
        if arm_ref is not None:
            w = eval_channel(ref_weight_keys, t) or 0.0
            if w > 1e-4:
                ref_frame = sample_ref_pose(arm_ref, ref_start, ref_len, ref.get("from", 0.0) + t * ref.get("rate", 1.0))
                for bname in ref_bones:
                    pb = arm.pose.bones.get(bname)
                    if pb is None or bname not in ref_frame:
                        continue
                    _loc, rot = ref_frame[bname]
                    pb.rotation_quaternion = pb.rotation_quaternion.slerp(rot, clamp01(w))

        # 表演通道：躯干 delta（Head/Neck 滞后 HEAD_LAG_S）
        lag_bones = {"Neck": HEAD_LAG_S, "Head": HEAD_LAG_S}
        for ch_name, keys in channels.get("delta", {}).items():
            tt = t - lag_bones.get(ch_name, 0.0)
            val = eval_channel(keys, tt)
            if val is None:
                continue
            p, y, r = (list(val) + [0.0, 0.0, 0.0])[:3]
            apply_world_delta_pose_bone(arm, ch_name, axes, pitch=p, yaw=y, roll=r, view_layer=view_layer)

        # 发抖通道：{"from","to","hz","deg","bones"} —— 小幅 pitch/yaw 交替正弦
        tremor = channels.get("tremor")
        if tremor and tremor.get("from", 0.0) <= t <= tremor.get("to", 0.0):
            ph = 2.0 * math.pi * tremor.get("hz", 8.0) * (t - tremor.get("from", 0.0))
            for bn in tremor.get("bones", []):
                apply_world_delta_pose_bone(
                    arm, bn, axes, pitch=tremor.get("deg", 1.5) * math.sin(ph),
                    yaw=tremor.get("deg", 1.5) * 0.7 * math.sin(ph * 0.83 + 1.3),
                    view_layer=view_layer)

        # 胯位移（spec 坐标）
        hips = eval_channel(channels.get("hips", {}).get("shift", []), t)
        if hips is not None:
            arm.pose.bones["Hips"].location += world_offset_to_hips_local(arm, spec_vec(axes, hips))
        view_layer.update()

        # 注视（在躯干 delta 之后、手臂之前）
        gaze = eval_channel(channels.get("gaze", {}).get("head", []), t - HEAD_LAG_S)
        if gaze is not None:
            apply_gaze(arm, axes, resolve_spec_target(arm, axes, gaze),
                       neck_share=channels.get("gaze", {}).get("neckShare", 0.4),
                       limits_deg=channels.get("gaze", {}).get("limitsDeg", 65),
                       weight=channels.get("gaze", {}).get("weight", 1.0),
                       pitch_min_deg=channels["gaze"].get("pitchMin", -35.0),
                       view_layer=view_layer)

        # 地面钳制必须在 IK 之前：抬胯会把已解算的手抬离目标
        if ground_clamp:
            clamp_floor_grounding(arm, min_z_target=min_z_target)
            view_layer.update()

        # 双臂 IK → 手掌 → 手指（IK 目标 spec → world；snap 帧 ±2 不限速）
        near_snap = any(abs(frame - sf) <= 4 for sf in snap_frames)
        for side in ("Left", "Right"):
            s = side[0]
            ik_keys = channels.get("ik", {}).get(s, [])
            if spec.get("blend_relative_targets"):
                # 先把帽檐、对侧肩膀与伸手点放进同一坐标系，手腕才能沿连续曲线换目标。
                ik_keys = [(kt, {**pose, "t": world_to_spec(arm, axes,
                            resolve_spec_target(arm, axes, pose["t"]))}, *flags)
                           for kt, pose, *flags in ik_keys]
            ik = eval_channel(ik_keys, t)
            if ik is not None and ik.get("w", 0) > 1e-4:
                # 规则：IK 目标不得在肩关节后方（front 相对肩 ≥ −0.3m）；越界沿肩线夹回
                tgt_w = resolve_spec_target(arm, axes, ik["t"])
                sh_front = _shoulder_spec_front(arm, axes, side)
                sp = world_to_spec(arm, axes, tgt_w)
                if sp[1] - sh_front < -0.3:
                    tgt_w = tgt_w + spec_vec(axes, (0.0, (sh_front - 0.3) - sp[1], 0.0))
                solve_arm_ik(arm, side, tgt_w, spec_vec(axes, ik.get("pole", (0.0, -0.6, -0.7))),
                             ik["w"], view_layer, prev=None if near_snap else ik_prev,
                             max_deg=spec.get("arm_step_deg", 28.0))

                # 转过帽檐时肘尖方向连续，前臂仍可能绕自身轴突转。对实际骨旋转限速。
                if "arm_step_deg" in spec:
                    for bone_name in (side + "Arm", side + "ForeArm"):
                        pb = arm.pose.bones[bone_name]
                        rotation = (arm.matrix_world @ pb.matrix).to_quaternion()
                        previous = ik_prev.get(bone_name)
                        if previous is not None:
                            rotation.make_compatible(previous)
                            angle = previous.rotation_difference(rotation).angle
                            limit = math.radians(spec["arm_step_deg"])
                            if angle > limit:
                                rotation = previous.slerp(rotation, limit / angle)
                                _set_bone_world_rot(arm, pb, rotation)
                                view_layer.update()
                        ik_prev[bone_name] = rotation
            else:
                ik_prev.pop(side, None)
            hand = eval_channel(channels.get("hand", {}).get(s, []), t)
            if hand is not None:
                apply_hand_orientation(arm, side, axes, hand.get("dir"), hand.get("roll", 0.0), hand.get("w", 1.0))
            fkeys = channels.get("fingers", {}).get(s, [])
            # 预设名归一成权重 dict 才能插值
            fnorm = [(k[0], _finger_weights(k[1]), *k[2:]) for k in fkeys]
            fing = eval_channel(fnorm, t)
            if fing is not None:
                apply_fingers(arm, side, _finger_weights(fing))

        # 兼容通道：aim（v2 式 +Y 瞄准，spec 方向）
        for bname, keys in channels.get("aim", {}).items():
            val = eval_channel(keys, t)
            if val is None:
                continue
            view_layer.update()
            aim_bone_world(arm, bname, axes, val["dir"], weight=val.get("w", 1.0))

        # 体积优化：非 Hips 骨只打旋转；Hips 打旋转+位移；不打缩放
        # （运行时 ClipForCharacter 本来就只保留 Hips 位移）
        for bname in bone_names:
            pb = arm.pose.bones[bname]
            pb.keyframe_insert("rotation_quaternion", frame=frame)
            if bname == "Hips":
                pb.keyframe_insert("location", frame=frame)

        # 逐帧客观检查（倾角/头限幅/关节最低点；接触与注视误差在第二遍拍点检查里算）
        if run_checks:
            check_frame(arm, axes, name, t, frame, posture, spec, checks_out)

    smoothed_keys = smooth_baked_rotations(arm)

    os.makedirs(OUT_BLEND_DIR, exist_ok=True)
    blend_path = os.path.join(OUT_BLEND_DIR, f"Opening_{name}.blend")
    meta = {
        "author": AUTHOR,
        "basedOn": f"Animation_Mixamo_{spec['base']}",
        "ref": spec.get("ref", {}).get("fbx") if spec.get("ref") else None,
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
    if arm_ref is not None:
        arm_ref.hide_set(True)
    bpy.context.view_layer.objects.active = arm
    export_kwargs = dict(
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
        export_optimize_animation_size=True,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError:
        export_kwargs.pop("export_optimize_animation_size", None)
        bpy.ops.export_scene.gltf(**export_kwargs)
    compact_opening_clip(glb_path)
    size_kb = os.path.getsize(glb_path) / 1024.0
    n_issues = len(checks_out)
    print(f"[OpeningBake v3] wrote {stem}.glb ({total_frames}f / {spec['duration']:.2f}s, {size_kb:.1f} KB, "
          f"smoothedKeys={smoothed_keys}, checks={n_issues} issues)")
    for v in checks_out:
        print(f"[OpeningBake v3][CHECK] {name} t={v['t']} f{v['frame']}: {'; '.join(v['issues'])}")
    return {
        "id": f"Opening{name}",
        "file": f"{stem}.glb",
        "blend": blend_path,
        "frames": total_frames,
        "duration": round((total_frames - 1) / float(FPS), 3),
        "targetDuration": spec["duration"],
        "posture": posture,
        "checkIssues": checks_out,
        "smoothedKeys": smoothed_keys,
        "sizeBytes": os.path.getsize(glb_path),
        "label": spec["label"],
        "category": spec["category"],
        "hold": spec["hold"],
        "loop": spec["loop"],
        "note": spec["note"],
        "base": f"Animation_Mixamo_{spec['base']}",
    }


# ---------------------------------------------------------------------------
# 目标点常数（全部由 tmp/OpeningActing/probe/targets.json 实机量出后抄录）
#
# P2 翻译（t=83.8–92 区间）：
#   冬瓜领口左 (0.30, 0.98, 1.00) / 右 (0.16, 0.98, 1.00)，冬瓜头 (0.25, 0.95, 1.14)
#   军官头 (-0.37, -1.01, 1.19)（军官在翻译身后 ~1 m）
# ---------------------------------------------------------------------------

# 现用并肩布局，顺子眼位、近肩与包口取自 19.3 秒实机；贴耳段 S8 取自 48.7 秒。
SHOULDER_NEAR = (0.16, 0.6, 0.94)
PLAYER_CHEST = (0.0, 0.72, 0.79)
PLAYER_EYE = (0.0, 0.72, 1.19)
PACK_POINT = (-0.28, 0.37, 0.11)
LUO_HEAD = (-2.54, -2.24, 1.52)

D_COLLAR_L = (0.25, 0.6, 1.05)
D_COLLAR_R = (0.16, 0.8, 0.95)
D_HEAD = (0.25, 0.95, 1.14)
OFFICER_HEAD = (-0.37, -1.01, 1.19)


def K(t, v, **flags):
    return (t, v, flags) if flags else (t, v)


# ===== P1：冬瓜跪顺子身边：推肩→「遭震傻了嗦」摊手→偷瞥班长→努嘴摁包→朝后戳肩→搭膝盯人
CH_DONGGUA_NUDGE = {
    "delta": {
        "Spine": [K(0.0, (-3, 0, 0)), K(0.5, (14, 3, 0)), K(0.9, (14, 4, 0)), K(1.6, (8, 4, 0)),
                  K(2.1, (-3, -18, 0)), K(2.6, (-5, -20, 0)), K(3.0, (4, 6, 0)), K(4.0, (5, 6, 0)),
                  K(4.5, (-3, 14, 0)), K(5.2, (-5, 10, 0)), K(5.6, (4, 3, 0)), K(5.8, (4, 3, 0))],
        "Spine1": [K(0.0, (-2, 0, 0)), K(0.5, (10, 3, 0)), K(0.9, (10, 3, 0)), K(1.6, (5, 3, 0)), K(2.1, (-2, -14, 0)), K(3.0, (4, 4, 0)),
                   K(4.5, (-2, 10, 0)), K(5.6, (3, 2, 0)), K(5.8, (3, 2, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(1.2, (4, 0, 6)), K(2.1, (0, -22, 0)), K(2.6, (0, -24, 0)),
                 K(3.0, (4, 6, 0)), K(4.5, (0, 10, 0)), K(5.6, (2, 4, 0)), K(5.8, (2, 4, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(1.2, (6, 0, 8)), K(2.1, (-2, -18, 0)), K(2.6, (-2, -20, 0)),
                 K(3.0, (10, 4, 0)), K(3.15, (2, 4, 0)), K(3.5, (10, 4, 0)), K(3.65, (2, 4, 0)),
                 K(4.0, (8, 4, 0)), K(4.3, (0, 12, 0)), K(4.6, (6, 12, -4)), K(4.9, (-2, 12, 4)),
                 K(5.2, (4, 12, -2)), K(5.6, (4, 4, 0)), K(5.8, (4, 4, 0))],
    },
    "gaze": {"head": [K(0.0, None), K(0.4, PLAYER_EYE), K(2.0, PLAYER_EYE), K(2.3, LUO_HEAD),
                      K(2.9, LUO_HEAD), K(3.2, PACK_POINT), K(4.0, PACK_POINT), K(4.3, None),
                      K(5.2, None), K(5.6, PLAYER_EYE), K(5.8, PLAYER_EYE)],
             "neckShare": 0.4, "pitchMin": -32, "limitsDeg": 64, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.25, 0.5, 0.5), "pole": (0.7, 0.0, -0.7), "w": 0.0}),
              K(0.15, {"t": (0.3, 0.55, 0.55), "pole": (0.7, 0.0, -0.7), "w": 0.25}),
              K(0.5, {"t": SHOULDER_NEAR, "pole": (0.7, 0.1, -0.6), "w": 1.0}, snap=True),
              K(0.68, {"t": (0.15, 0.68, 0.7), "pole": (0.7, 0.1, -0.6), "w": 0.9}),
              K(0.85, {"t": SHOULDER_NEAR, "pole": (0.7, 0.1, -0.6), "w": 1.0}, snap=True),
              K(1.1, {"t": (-0.05, 0.62, 0.78), "pole": (0.7, 0.3, -0.5), "w": 0.95}, snap=True),
              K(1.9, {"t": (-0.05, 0.62, 0.78), "pole": (0.7, 0.3, -0.5), "w": 0.9}),
              K(2.2, {"t": (0.2, 0.35, 0.45), "pole": (0.7, -0.3, -0.6), "w": 0.6}),
              K(2.8, {"t": (0.2, 0.35, 0.45), "pole": (0.7, -0.3, -0.6), "w": 0.5}),
              K(3.15, {"t": PACK_POINT, "pole": (0.6, 0.4, -0.4), "w": 0.95}),
              K(3.5, {"t": (0.1, 0.4, 0.5), "pole": (0.6, 0.2, -0.6), "w": 0.6}),
              K(3.7, {"t": (-0.06, 0.27, 0.02), "pole": (0.6, 0.4, -0.4), "w": 0.9}, snap=True),
              K(3.85, {"t": PACK_POINT, "pole": (0.6, 0.4, -0.4), "w": 0.85}),
              K(4.0, {"t": (-0.06, 0.27, 0.02), "pole": (0.6, 0.4, -0.4), "w": 0.9}, snap=True),
              K(4.3, {"t": (0.45, -0.15, 1.0), "pole": (0.6, -0.5, -0.4), "w": 0.95}, snap=True),
              K(4.55, {"t": (0.55, -0.25, 1.05), "pole": (0.6, -0.5, -0.4), "w": 0.95}, snap=True),
              K(4.75, {"t": (0.45, -0.15, 1.0), "pole": (0.6, -0.5, -0.4), "w": 0.95}),
              K(4.95, {"t": (0.55, -0.25, 1.05), "pole": (0.6, -0.5, -0.4), "w": 0.95}, snap=True),
              K(5.2, {"t": (0.22, 0.42, 0.5), "pole": (0.7, -0.2, -0.6), "w": 0.9}, snap=True),
              K(5.8, {"t": (0.22, 0.42, 0.5), "pole": (0.7, -0.2, -0.6), "w": 0.9})],
        "L": [K(0.0, {"t": (-0.25, 0.45, 0.5), "pole": (-0.7, 0.0, -0.7), "w": 0.0}),
              K(2.1, {"t": (-0.25, 0.45, 0.5), "pole": (-0.7, 0.0, -0.7), "w": 0.0}),
              K(2.5, {"t": (-0.42, 0.55, 0.12), "pole": (-0.8, 0.1, -0.5), "w": 0.85}),
              K(2.9, {"t": (-0.42, 0.55, 0.12), "pole": (-0.8, 0.1, -0.5), "w": 0.85}),
              K(3.2, {"t": (-0.28, 0.5, 0.45), "pole": (-0.7, 0.0, -0.6), "w": 0.4}),
              K(5.2, {"t": (-0.22, 0.42, 0.5), "pole": (-0.7, -0.2, -0.6), "w": 0.85}),
              K(5.8, {"t": (-0.22, 0.42, 0.5), "pole": (-0.7, -0.2, -0.6), "w": 0.85})],
    },
    "hand": {
        "R": [K(0.4, {"dir": (0, 1, 0.2), "roll": 0, "w": 0.4}),
              K(0.5, {"dir": (0, 1, 0.15), "roll": 0, "w": 0.9}),
              K(0.95, {"dir": (0, 1, 0.15), "roll": 0, "w": 0.9}),
              K(1.15, {"dir": None, "roll": 80, "w": 0.8}),
              K(1.9, {"dir": None, "roll": 80, "w": 0.8}),
              K(2.1, {"dir": None, "roll": 10, "w": 0.5}),
              K(3.1, {"dir": (0, 0.6, -0.5), "roll": 0, "w": 0.6}),
              K(3.7, {"dir": (0, 0.3, -1.0), "roll": 0, "w": 0.9}),
              K(4.0, {"dir": (0, 0.3, -1.0), "roll": 0, "w": 0.9}),
              K(4.3, {"dir": (0.4, -0.3, 0.6), "roll": 0, "w": 0.8}),
              K(5.8, {"dir": (0, 0.5, -0.3), "roll": 0, "w": 0.4})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.45, "flat"), K(1.0, "flat"), K(1.2, "flat"),
              K(2.0, "relaxed"), K(3.05, "point"), K(3.5, "relaxed"), K(3.65, "flat"),
              K(4.1, "relaxed"), K(4.3, "thumbBack"), K(5.1, "thumbBack"), K(5.35, "relaxed"), K(5.8, "relaxed")],
        "L": [K(0.0, "relaxed"), K(2.4, "relaxed"), K(2.6, "grab"), K(3.0, "grab"), K(3.2, "relaxed"), K(5.8, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.5, (0.02, 0.09, -0.02)), K(1.0, (0.02, 0.09, -0.02)),
                       K(2.1, (-0.02, -0.03, 0)), K(3.0, (0, 0.02, 0)), K(5.8, (0, 0.02, 0))]},
}


# ===== P2：翻译：哈腰应太君→揪领审问→被啐抹脸→反手耳光→转身哈腰告状
CH_INTERP_SLAP = {
    "delta": {
        "Spine": [K(0.0, (0, 0, 0)), K(0.15, (24, -18, 0)), K(0.4, (26, -20, 0)), K(0.7, (18, 8, 0)),
                  K(0.9, (20, 6, 0)), K(2.6, (16, 4, 0)), K(3.0, (10, -14, 0)), K(3.4, (14, 2, 0)),
                  K(4.5, (4, 0, 0)), K(4.75, (-10, 14, -6)), K(5.0, (-6, 8, 0)), K(5.9, (6, 4, 0)),
                  K(7.5, (8, 4, 0)), K(7.9, (-4, -22, 0)), K(8.15, (8, 34, 0), snap=True, bounce=True),
                  K(8.6, (6, 20, 0)), K(8.8, (22, 12, 0)), K(9.1, (6, 10, 0)), K(9.4, (24, 8, 0)),
                  K(9.8, (10, 6, 0)), K(10.2, (8, 14, 0)), K(10.8, (4, 10, 0)), K(11.0, (22, 8, 0)), K(11.2, (22, 8, 0))],
        "Spine1": [K(0.0, (0, 0, 0)), K(0.15, (16, -14, 0)), K(0.4, (18, -16, 0)), K(0.7, (12, 6, 0)),
                   K(2.6, (10, 3, 0)), K(4.75, (-6, 10, -4)), K(5.9, (4, 3, 0)), K(7.9, (-4, -14, 0)),
                   K(8.15, (10, 22, 0)), K(8.8, (16, 8, 0)), K(9.4, (16, 6, 0)), K(11.0, (16, 6, 0)), K(11.2, (16, 6, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(0.2, (14, -12, 0)), K(0.7, (10, 4, 0)), K(2.6, (10, 4, 0)),
                 K(4.7, (4, 0, 0)), K(4.85, (-14, 18, -10)), K(5.2, (-6, 8, 0)), K(5.9, (4, 4, 0)),
                 K(7.9, (-4, -12, 0)), K(8.2, (8, 16, 0)), K(8.8, (10, 8, 0)), K(11.2, (10, 6, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(0.2, (12, -10, 0)), K(0.7, (12, 4, 0)), K(2.6, (14, 4, 0)),
                 K(4.7, (2, 0, 0)), K(4.85, (-18, 22, -14)), K(5.2, (-8, 10, 0)), K(5.9, (6, 6, 0)),
                 K(7.9, (-6, -14, 0)), K(8.25, (10, 18, 0)), K(9.0, (8, 8, 0)), K(10.4, (0, 12, 6)),
                 K(10.7, (10, 12, -6)), K(11.0, (4, 10, 4)), K(11.2, (8, 8, 0))],
    },
    "gaze": {"head": [K(0.0, OFFICER_HEAD), K(0.6, OFFICER_HEAD), K(0.8, D_HEAD), K(4.6, D_HEAD),
                      K(4.9, None), K(5.9, D_HEAD), K(8.1, D_HEAD), K(8.4, OFFICER_HEAD), K(11.2, OFFICER_HEAD)],
             "neckShare": 0.4, "limitsDeg": 65, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.1, 0.25, 0.85), "pole": (0.7, 0.4, -0.5), "w": 0.6}),
              K(0.35, {"t": (0.08, 0.22, 0.9), "pole": (0.7, 0.4, -0.5), "w": 0.6}),
              K(0.7, {"t": D_COLLAR_R, "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.0, {"t": (0.14, 0.9, 1.02), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(1.3, {"t": (0.2, 1.04, 1.0), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(1.7, {"t": (0.14, 0.92, 1.0), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(2.1, {"t": (0.2, 1.04, 1.0), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(2.5, {"t": (0.16, 0.94, 1.0), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(2.75, {"t": (-0.3, -0.55, 1.15), "pole": (0.6, -0.6, -0.3), "w": 0.95}, snap=True),
              K(3.1, {"t": (-0.32, -0.6, 1.18), "pole": (0.6, -0.6, -0.3), "w": 0.95}),
              K(3.45, {"t": (0.3, 0.98, 1.08), "pole": (0.8, 0.5, -0.3), "w": 0.9}, snap=True),
              K(3.6, {"t": (0.25, 0.85, 0.85), "pole": (0.8, 0.5, -0.3), "w": 0.8}),
              K(3.85, {"t": (0.3, 0.98, 1.08), "pole": (0.8, 0.5, -0.3), "w": 0.9}, snap=True),
              K(4.3, {"t": (0.35, 0.5, 0.6), "pole": (0.8, 0.2, -0.5), "w": 0.7}),
              K(4.8, {"t": (0.3, 0.3, 0.5), "pole": (0.8, 0.2, -0.5), "w": 0.5}),
              K(5.0, {"t": (0.12, 0.28, 1.42), "pole": (0.9, 0.2, -0.2), "w": 0.95}),
              K(5.35, {"t": (-0.1, 0.28, 1.4), "pole": (0.9, 0.2, -0.2), "w": 0.95}),
              K(5.7, {"t": (0.12, 0.28, 1.42), "pole": (0.9, 0.2, -0.2), "w": 0.95}),
              K(6.2, {"t": (0.3, 0.45, 0.7), "pole": (0.8, 0.2, -0.5), "w": 0.5}),
              K(7.5, {"t": (0.32, 0.45, 0.7), "pole": (0.8, 0.2, -0.5), "w": 0.5}),
              # 反手蓄：手收回自己左肩前（头高附近），手背朝外
              K(7.85, {"t": (-0.32, 0.42, 1.38), "pole": (0.9, 0.2, -0.3), "w": 0.95}),
              # 90.89 水平横扫：手在头高从左肩前扫过冬瓜脸颊外侧到右侧，snap 带 1 帧过冲
              K(8.06, {"t": (0.28, 0.95, 1.18), "pole": (0.8, 0.0, -0.4), "w": 1.0}),
              K(8.12, {"t": (0.4, 0.9, 1.08), "pole": (0.8, 0.0, -0.4), "w": 1.0}, snap=True),
              K(8.32, {"t": (0.68, 0.72, 0.95), "pole": (0.7, -0.2, -0.4), "w": 0.9}),
              K(8.6, {"t": (0.12, 0.35, 0.92), "pole": (0.7, 0.3, -0.5), "w": 0.7}),
              K(9.4, {"t": (0.1, 0.32, 0.9), "pole": (0.7, 0.3, -0.5), "w": 0.7}),
              K(9.7, {"t": (0.32, 0.72, 0.95), "pole": (0.8, 0.2, -0.4), "w": 0.85}),
              K(10.2, {"t": (0.38, 0.3, 0.68), "pole": (0.8, 0.0, -0.5), "w": 0.85}),
              K(10.9, {"t": (0.1, 0.3, 0.88), "pole": (0.7, 0.3, -0.5), "w": 0.7}),
              K(11.2, {"t": (0.1, 0.3, 0.88), "pole": (0.7, 0.3, -0.5), "w": 0.7})],
        "L": [K(0.0, {"t": (-0.1, 0.25, 0.85), "pole": (-0.7, 0.4, -0.5), "w": 0.6}),
              K(0.35, {"t": (-0.08, 0.22, 0.9), "pole": (-0.7, 0.4, -0.5), "w": 0.6}),
              K(0.7, {"t": D_COLLAR_L, "pole": (-0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.0, {"t": (0.26, 0.9, 1.02), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(1.3, {"t": (0.34, 1.04, 1.0), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(1.7, {"t": (0.26, 0.92, 1.0), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(2.1, {"t": (0.34, 1.04, 1.0), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(2.5, {"t": (0.28, 0.94, 1.0), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(4.6, {"t": (0.28, 0.94, 1.0), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(4.85, {"t": (-0.3, 0.5, 0.55), "pole": (-0.8, 0.3, -0.4), "w": 0.7}),
              K(6.2, {"t": (-0.32, 0.45, 0.65), "pole": (-0.8, 0.2, -0.5), "w": 0.5}),
              K(8.5, {"t": (-0.3, 0.45, 0.65), "pole": (-0.8, 0.2, -0.5), "w": 0.5}),
              K(8.7, {"t": (-0.1, 0.35, 0.92), "pole": (-0.7, 0.3, -0.5), "w": 0.7}),
              K(9.4, {"t": (-0.1, 0.32, 0.9), "pole": (-0.7, 0.3, -0.5), "w": 0.7}),
              K(10.2, {"t": (-0.38, 0.3, 0.68), "pole": (-0.8, 0.0, -0.5), "w": 0.85}),
              K(10.9, {"t": (-0.1, 0.3, 0.88), "pole": (-0.7, 0.3, -0.5), "w": 0.7}),
              K(11.2, {"t": (-0.1, 0.3, 0.88), "pole": (-0.7, 0.3, -0.5), "w": 0.7})],
    },
    "hand": {
        "R": [K(0.0, {"dir": None, "roll": 0, "w": 0.0}),
              K(2.7, {"dir": None, "roll": 0, "w": 0.0}),
              K(3.4, {"dir": (0, 0.9, 0.3), "roll": 0, "w": 0.8}),
              K(5.0, {"dir": (-0.6, 0.1, 0.5), "roll": 0, "w": 0.7}),
              K(7.9, {"dir": (0, 0.7, 0.5), "roll": 60, "w": 0.9}),
              K(8.1, {"dir": (-0.4, 0.6, 0.4), "roll": 0, "w": 0.9}),
              K(9.7, {"dir": (0, 0.9, 0.2), "roll": 0, "w": 0.8}),
              K(10.2, {"dir": (0, 0.9, -0.2), "roll": 0, "w": 0.7}),
              K(11.2, {"dir": (0, 0.8, 0.2), "roll": 0, "w": 0.5})],
        "L": [K(10.2, {"dir": (0, 0.9, -0.2), "roll": 0, "w": 0.7}), K(11.2, {"dir": (0, 0.8, 0.2), "roll": 0, "w": 0.5})],
    },
    "fingers": {
        "R": [K(0.0, "clasp"), K(0.55, "clasp"), K(0.7, "grab"), K(2.6, "grab"), K(2.8, "thumbBack"),
              K(3.2, "flat"), K(4.1, "flat"), K(4.4, "relaxed"), K(5.0, "flat"), K(5.8, "flat"),
              K(6.3, "relaxed"), K(8.0, "flat"), K(8.4, "flat"), K(8.7, "clasp"), K(9.6, "flat"),
              K(10.0, "flat"), K(10.4, "relaxed"), K(11.2, "clasp")],
        "L": [K(0.0, "clasp"), K(0.55, "clasp"), K(0.7, "grab"), K(4.6, "grab"), K(4.9, "relaxed"),
              K(10.0, "flat"), K(10.4, "relaxed"), K(11.2, "clasp")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.7, (0, 0.35, -0.02)), K(3.3, (0, 0.5, -0.05)), K(4.6, (0, 0.15, 0)),
                       K(4.9, (0, -0.05, 0)), K(7.4, (0, -0.05, 0)), K(7.6, (0, 0.05, 0)),
                       K(8.2, (0.05, 0.5, -0.05)), K(8.6, (0, 0.05, 0)), K(11.2, (0, 0.05, 0))]},
}


# ===== P3：冬瓜反绑跪：被拽摇晃→蓄力啐血→骂→挨耳光→死瞪
CH_DONGGUA_SPIT = {
    "delta": {
        "Spine": [K(0.0, (0, 0, 0)), K(0.55, (2, 0, 0)), K(0.7, (15, 0, 0), snap=True),
                  K(0.95, (12, 0, 0), bounce=True), K(1.3, (10, 0, 0)), K(1.7, (14, 0, 0)),
                  K(2.1, (10, 0, 0)), K(2.4, (12, 0, 0)), K(3.25, (11, 0, 0)), K(3.4, (13, 4, 0), snap=True),
                  K(3.65, (11, 4, 0)), K(4.1, (10, 0, 0)), K(4.4, (-10, 0, 0)), K(4.55, (-12, 0, 0)),
                  K(4.7, (15, 0, 0), snap=True, bounce=True), K(5.1, (12, 0, 0)), K(5.3, (15, 2, 0), snap=True),
                  K(5.6, (10, 0, 0)), K(6.5, (15, 2, 0), snap=True), K(6.9, (11, 0, 0)),
                  K(7.8, (15, 2, 0), snap=True), K(7.89, (12, 0, 0)),
                  K(8.0, (6, -15, 8), snap=True, bounce=True),
                  K(8.6, (8, -8, 4)), K(9.0, (10, -4, 0)), K(9.5, (12, 0, 0)),
                  K(10.0, (10, 0, 0)), K(11.6, (10, 0, 0))],
        "Spine1": [K(0.0, (0, 0, 0)), K(0.7, (10, 0, 0)), K(2.4, (8, 0, 0)), K(4.4, (-7, 0, 0)),
                   K(4.7, (11, 0, 0)), K(5.6, (8, 0, 0)), K(8.0, (4, -10, 5)), K(9.5, (8, 0, 0)), K(11.6, (8, 0, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(0.65, (-12, 0, 0)), K(0.85, (14, 0, 0), snap=True),
                 K(1.2, (10, 0, 0)), K(1.5, (6, 22, 0)), K(2.0, (10, 26, 0)), K(2.4, (8, 24, 0)),
                 K(3.35, (10, 20, 0)), K(3.45, (14, 28, 0), snap=True), K(3.75, (10, 24, 0)),
                 K(4.0, (12, 18, 0)), K(4.35, (-14, 4, 0)), K(4.5, (-16, 0, 0)),
                 K(4.65, (24, 0, 0), snap=True, bounce=True), K(5.0, (18, 0, 0)),
                 K(5.2, (22, 4, 0), snap=True), K(5.6, (15, 0, 0)), K(6.4, (22, 4, 0), snap=True),
                 K(6.9, (16, 0, 0)), K(7.7, (22, 4, 0), snap=True), K(8.0, (16, -40, -12)),
                 K(8.5, (14, -30, -8)), K(8.9, (18, -24, 0)), K(9.2, (14, -14, 0)),
                 K(9.5, (8, 0, 0)), K(11.6, (8, 0, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(0.65, (-10, 0, 0)), K(0.85, (12, 0, 0), snap=True),
                 K(1.2, (8, 0, 0)), K(1.5, (5, 18, 0)), K(2.0, (8, 22, 0)), K(2.4, (6, 20, 0)),
                 K(3.35, (8, 16, 0)), K(3.45, (12, 24, 0), snap=True), K(3.75, (8, 20, 0)),
                 K(4.0, (10, 14, 0)), K(4.35, (-16, 2, 0)), K(4.5, (-18, 0, 0)),
                 K(4.65, (28, 0, 0), snap=True, bounce=True), K(5.0, (20, 0, 0)),
                 K(5.2, (24, 4, 0), snap=True), K(5.6, (16, 0, 0)), K(6.4, (24, 4, 0), snap=True),
                 K(6.9, (17, 0, 0)), K(7.7, (24, 4, 0), snap=True), K(7.89, (10, 0, 0)),
                 K(8.0, (12, -45, -15), snap=True, bounce=True), K(8.5, (10, -32, -8)),
                 K(8.9, (16, -22, 0)), K(9.3, (10, -10, 0)), K(9.6, (4, 0, 0)),
                 K(10.4, (2, 0, -3)), K(10.7, (4, 0, 3)), K(11.0, (3, 0, 0)), K(11.6, (4, 0, 0))],
    },
    "gaze": {"head": [K(0.0, (0.2, 0.9, 1.1)), K(1.4, (-0.3, 0.8, 0.9)), K(4.3, (0.2, 0.95, 1.3)),
                      K(4.65, (0.15, 0.95, 1.0)), K(7.8, (0.15, 0.95, 1.0)), K(8.1, (-0.3, 0.7, 0.9)),
                      K(9.4, (0.15, 0.95, 1.1)), K(11.6, (0.15, 0.95, 1.1))],
             "neckShare": 0.4, "limitsDeg": 60, "weight": 0.9},
    "ik": {
        "R": [K(0.0, {"t": {"rel": "Hips", "off": (0.12, -0.16, 0.10)}, "pole": (0.7, -0.5, -0.4), "w": 1.0}),
              K(11.6, {"t": {"rel": "Hips", "off": (0.12, -0.16, 0.10)}, "pole": (0.7, -0.5, -0.4), "w": 1.0})],
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.12, -0.16, 0.10)}, "pole": (-0.7, -0.5, -0.4), "w": 1.0}),
              K(11.6, {"t": {"rel": "Hips", "off": (-0.12, -0.16, 0.10)}, "pole": (-0.7, -0.5, -0.4), "w": 1.0})],
    },
    "fingers": {
        "R": [K(0.0, "fist"), K(11.6, "fist")],
        "L": [K(0.0, "fist"), K(11.6, "fist")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.7, (0, 0.15, 0.02), snap=True),
                       K(1.2, (0, 0.05, 0.03)), K(4.5, (0, 0.05, 0.03)), K(4.7, (0, 0.12, 0.02)),
                       K(8.0, (0.02, 0.1, 0.02)), K(9.5, (0, 0.08, 0.03)), K(11.6, (0, 0.08, 0.03))]},
}


# ---------------------------------------------------------------------------
# Legacy v2 pose functions (未转 v3 的片段继续可用；与 v2 相同的接口) — 见 git 历史。
# 本轮试点只烘 P1–P3；其余 spec 暂不迁移，--only 也不会烘到它们。
# ---------------------------------------------------------------------------


# ===== S1–S12 第二批目标点常量（targets2.json，坐标均为表演者片段局部 right/front/up，已含 hipsScale 换算）
HE_HEAD_S1 = (0.87, 1.47, 0.72)
YAOWA_HEAD_S2 = (-0.34, 0.89, 0.75)
S3_PLAYER_CHEST = (-0.34, 2.06, 0.74)
S3_DONGGUA_CHEST = (0.17, 1.88, 0.68)
S3_BOX_TOP = (0.05, 0.45, 0.30)
S4_LUO_HEAD = (-0.44, 0.66, 1.36)
S5_PLAYER_CHEST = (0.44, 3.77, 0.78)
S5_YAOWA = (-0.22, 0.75, 0.89)
S6_LUO_HEAD = (-0.25, 1.01, 2.03)
S7_YAOWA_BACK = (-0.05, 0.80, 1.25)
S7_PLAYER = (0.57, 5.27, 0.73)
S7_DONGGUA = (0.82, 5.02, 0.45)
S8_PLAYER_FOREARM = (-0.05, 0.55, 0.52)
S8_PLAYER_FOREARM_W = (-0.05, 0.55, 0.5)
S8_PLAYER_CHEST = (0, 0.69, 0.79)
S8_PLAYER_CHEST_FRONT = (0, 0.58, 0.79)
S8_PLAYER_FACE = (0, 0.69, 1.19)
S8_HOLE = (-3.2, 0.7, 0.8)
S9_PLAYER = (0.01, -1.65, -0.23)
S12_WOUND_BACK = (0.25, 0.30, 0.15)
S12_STAB_POINT = (0.25, 0.40, 0.35)

# ===== S13–S29 目标点常量（targets3.json，表演者片段局部 right/front/up，已含 hipsScale）
S13_INTERP_HEAD = (-0.84, 1.40, 1.90)       # 翻译头（军官 79.8 局部系）
S13_DONGGUA = (-0.34, 2.37, 0.97)           # 冬瓜 Spine2（两指挑）
S13_FAR = (-0.19, 3.19, 1.0)                  # 越过冬瓜看后沟
S15_DING_HEAD = (0.24, 0.42, 1.47)        # 新兵丁头（军官 95.5 局部系，右后方）
S15_DONGGUA = (0.35, 2.07, 0.97)           # 冬瓜 Spine2
S16_DING_HEAD = (-0.73, 2.89, 0.86)         # 丁头（老兵乙 99.0 局部系）
S16_DING_CHEST = (-0.68, 2.73, 0.70)
S16_DONGGUA = (-0.67, 1.47, 0.53)
S16_OFFICER_HEAD = (-0.95, 3.33, 1.01)
S17_DING_COLLAR = (0.07, 0.45, 1.27)      # 丁领口（军官 100.1 局部系，右后）
S17_DING_HEAD = (0.06, 0.39, 1.34)
S17_DONGGUA = (0.94, 1.66, 0.96)           # 冬瓜 Spine2
S18_DING_HEAD = (-0.46, 0.70, 1.31)         # 丁头（军官 108.0 局部系）
S18_DONGGUA_BELLY = (-0.42, 1.98, 0.75)     # 冬瓜腹部
S19_YI_HEAD = (-0.85, -2.58, 1.64)         # 老兵乙头（丁 100.5 局部系，左后）
S19_OFFICER_HEAD = (0.11, 0.90, 1.30)
S19_DONGGUA = (-0.61, -1.03, 0.85)
S20_SHOULDER_L = (-0.49, 0.61, 1.04)       # 冬瓜左肩（丁 105.47 局部系）
S20_BELLY = (-0.55, 0.70, 0.72)            # 冬瓜腹部（丁 108.6 局部系）
S20_PLAYER_EYE = (-0.31, 1.28, 0.49)        # 顺子脸（丁 112.0 局部系）
S23_PLAYER_COLLAR = (0.01, 0.86, 0.09)     # 顺子领口/颈后（老兵乙 110.0 局部系，顺子趴地）
S23_PLAYER_FACE = (0.01, 0.86, 0.49)       # 顺子脸（耳光扫过点）
S23_OFFICER_HEAD = (3.12, -1.92, 0.92)      # 军官头（右后方）
S24_OFFICER_HEAD = (0.11, 1.73, 1.25)     # 军官头（翻译 112.4 局部系，正前）
S24_PLAYER = (-3.02, 1.99, 0.50)           # 顺子方向（左前远）
S25_INTERP_HEAD = (-0.55, -0.03, 1.92)     # 翻译头（军官 114.5 局部系，左后）
S25_PLAYER_EYE = (-0.28, 4.14, 0.52)        # 顺子眼（军官 114.5 局部系，右前远）
S26_IJAYI_CHEST = (0.53, 0.77, 1.05)       # 老兵乙胸（罗 117.92 局部系）
S27_BEAM = (0.0, 0.5, 0.25)                # 塌木（何正前 0.5m 小腿高，无场景件命中）
S27_PLAYER = (-0.06, -0.17, 0.09)          # 顺子方向（何 118.15 局部系，左后）
S28_PLAYER = (-0.37, 3.13, 0.10)               # 顺子方向（军官 118.97 局部系，前右）


# ===== S13：军官下令审问（冷、不动身子）
CH_S13_OFFICER_ORDER = {
    "delta": {
        "Spine": [K(0.0, (2, 0, 0)), K(3.6, (2, 0, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(0.3, (0, 12, 0)), K(0.8, (0, 12, 0)),
                 K(1.5, (2, -5, 0)), K(3.3, (4, -8, 0)), K(3.6, (4, -8, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(0.3, (0, 8, 0)), K(1.5, (-3, -3, 0)), K(3.6, (-4, -5, 0))],
    },
    "gaze": {"head": [K(0.0, None), K(0.3, S13_INTERP_HEAD), K(0.8, S13_INTERP_HEAD),
                      K(0.9, S13_DONGGUA), K(1.5, S13_FAR), K(3.6, S13_FAR)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.95}),
              K(3.6, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.95})],
        "R": [K(0.0, {"t": (0.3, 0.25, 0.7), "pole": (0.8, 0.2, -0.5), "w": 0.7}),
              K(0.75, {"t": (0.45, 0.55, 1.0), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(0.95, {"t": (1.0, 1.35, 1.15), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(1.2, {"t": (0.4, 0.45, 0.8), "pole": (0.8, 0.3, -0.4), "w": 0.8}),
              K(1.5, {"t": {"rel": "Hips", "off": (0.16, -0.08, 0.10)}, "pole": (0.6, -0.5, -0.2), "w": 1.0}),
              K(3.6, {"t": {"rel": "Hips", "off": (0.16, -0.08, 0.10)}, "pole": (0.6, -0.5, -0.2), "w": 1.0})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.8, "point"), K(1.2, "point"), K(1.4, "relaxed"), K(3.6, "relaxed")],
        "L": [K(0.0, "fist"), K(3.6, "fist")],
    },
}

# ===== S14：军官背手待机（循环 4s，首尾无缝）
CH_S14_OFFICER_IDLE = {
    "delta": {
        "Spine": [K(0.0, (2, 0, 0)), K(1.2, (3, 1, 0)), K(2.6, (1, -1, 0)), K(4.0, (2, 0, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(1.0, (0, 10, 0)), K(2.2, (0, -8, 0)), K(4.0, (0, 0, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(1.0, (0, 7, 0)), K(2.2, (0, -6, 0)), K(4.0, (0, 0, 0))],
    },
    "ik": {
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.95}),
              K(4.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.95})],
        "R": [K(0.0, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.95}),
              K(4.0, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.95})],
    },
    "fingers": {
        "L": [K(0.0, "fist"), K(4.0, "fist")],
        "R": [K(0.0, "grab"), K(4.0, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(1.4, (0.02, 0, 0)), K(2.8, (-0.02, 0, 0)), K(4.0, (0, 0, 0))]},
}

# ===== S15：军官「初年兵！こいつを刺せ！」（看表→招丁→指冬瓜）
CH_S15_OFFICER_STAB = {
    "delta": {
        "Spine": [K(0.0, (2, 0, 0)), K(0.2, (8, 0, 0)), K(0.8, (8, 0, 0)),
                  K(1.1, (3, -25, 0)), K(1.8, (3, -30, 0)), K(2.2, (4, -8, 0)),
                  K(2.9, (4, -5, 0)), K(3.0, (4, -5, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(0.2, (14, 0, 0)), K(0.8, (14, 0, 0)),
                 K(1.1, (0, -30, 0), snap=True), K(1.8, (0, -30, 0)),
                 K(1.9, (0, 10, 0)), K(2.9, (0, 8, 0)), K(3.0, (0, 5, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(0.2, (10, 0, 0)), K(0.8, (10, 0, 0)),
                 K(1.1, (0, -20, 0), snap=True), K(1.9, (0, 8, 0)), K(3.0, (0, 5, 0))],
    },
    "gaze": {"head": [K(0.0, None), K(0.2, {"rel": "Spine2", "off": (-0.1, 0.3, -0.1)}),
                      K(0.8, {"rel": "Spine2", "off": (-0.1, 0.3, -0.1)}),
                      K(1.1, S15_DING_HEAD), K(1.8, S15_DING_HEAD),
                      K(1.9, S15_DONGGUA), K(3.0, S15_DONGGUA)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9}),
              K(0.2, {"t": {"rel": "Spine2", "off": (-0.05, 0.28, -0.02)}, "pole": (-0.8, 0.3, -0.3), "w": 1.0}),
              K(0.8, {"t": {"rel": "Spine2", "off": (-0.05, 0.28, -0.02)}, "pole": (-0.8, 0.3, -0.3), "w": 1.0}),
              K(1.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9}),
              K(3.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9})],
        "R": [K(0.0, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.9}),
              K(1.05, {"t": (0.7, 0.2, 0.9), "pole": (0.8, 0.3, -0.3), "w": 1.0}, snap=True),
              K(1.25, {"t": (0.55, 0.35, 0.95), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(1.45, {"t": (0.7, 0.2, 0.9), "pole": (0.8, 0.3, -0.3), "w": 1.0}),
              K(1.6, {"t": (0.55, 0.35, 0.95), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(1.9, {"t": (0.9, 0.95, 1.15), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(2.9, {"t": (0.9, 0.95, 1.15), "pole": (0.8, 0.5, -0.2), "w": 1.0}),
              K(3.0, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(1.1, "grab"), K(1.5, "grab"), K(1.8, "point"), K(3.0, "point")],
        "L": [K(0.0, "fist"), K(3.0, "fist")],
    },
}

# ===== S16：老兵乙嗤笑起哄（双手一直在枪上）
CH_S16_IJAYI_JEER = {
    "delta": {
        "Spine": [K(0.0, (2, 0, 0)), K(0.3, (3, 8, -4)), K(0.8, (4, 8, -4)),
                  K(1.0, (6, 8, -4)), K(1.4, (2, 8, -4)), K(1.8, (3, 4, -2)),
                  K(2.4, (5, 0, 0)), K(3.2, (2, -15, 0)), K(3.4, (2, -15, 0))],
        "Neck": [K(0.0, (0, 12, 0)), K(0.3, (0, 18, -8)), K(0.9, (0, 18, -8)),
                 K(2.4, (0, 5, 0)), K(3.2, (0, -30, 0)), K(3.4, (0, -30, 0))],
        "Head": [K(0.0, (0, 8, 0)), K(0.3, (-4, 14, -10)), K(0.9, (-4, 14, -10)),
                 K(2.4, (0, 4, 0)), K(3.2, (0, -20, 0)), K(3.4, (0, -20, 0))],
    },
    "gaze": {"head": [K(0.0, S16_DING_HEAD), K(1.7, S16_DING_HEAD),
                      K(2.0, S16_DONGGUA), K(2.9, S16_DONGGUA),
                      K(3.1, S16_OFFICER_HEAD), K(3.4, S16_OFFICER_HEAD)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    # 笑得肩膀一颠 + 枪往丁那边送：hips 前送两下
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.3, (-0.04, 0, 0)), K(0.6, (-0.04, 0.05, 0)),
                       K(0.9, (-0.04, 0.18, 0), snap=True), K(1.1, (-0.04, 0.05, 0)),
                       K(1.3, (-0.04, 0.18, 0), snap=True), K(1.6, (-0.04, 0.02, 0)),
                       K(2.8, (0, 0, 0)), K(3.4, (0, 0, 0))]},
    "fingers": {
        "R": [K(0.0, "grab"), K(3.4, "grab")],
        "L": [K(0.0, "grab"), K(3.4, "grab")],
    },
}

# ===== S17：军官反手爆抽新兵钢盔 + 揪领贴脸爆喝（slap 100.1 = local 0.8）
CH_S17_OFFICER_SLAP = {
    "delta": {
        "Spine": [K(0.0, (4, -30, 0)), K(0.4, (5, -52, 0)), K(0.75, (6, -60, 0)),
                  K(0.8, (8, -42, 0), snap=True), K(1.0, (7, -55, 0)),
                  K(1.8, (9, -52, 0)), K(3.4, (7, -40, 0)), K(4.2, (8, -50, 0)),
                  K(5.0, (8, -58, 0)), K(5.4, (6, -40, 0)), K(5.7, (4, -15, 0))],
        "Neck": [K(0.0, (0, -20, 0)), K(0.8, (0, -15, 0)), K(1.8, (0, -12, 0)),
                 K(5.7, (0, -5, 0))],
        "Head": [K(0.0, (0, -8, 0)), K(0.8, (-4, -6, 0)), K(1.8, (0, -5, 0)),
                 K(5.7, (0, -3, 0))],
    },
    "gaze": {"head": [K(0.0, S17_DING_HEAD), K(4.9, S17_DING_HEAD),
                      K(5.2, S17_DONGGUA), K(5.7, S17_DONGGUA)],
             "neckShare": 0.4, "limitsDeg": 72, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (0.2, 0.2, 0.8), "pole": (-0.8, 0.2, -0.5), "w": 0.7}),
              K(1.0, {"t": (0.28, -0.22, 1.05), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(1.3, {"t": (0.35, -0.4, 1.15), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(4.2, {"t": (0.35, -0.4, 1.15), "pole": (-0.8, 0.4, -0.3), "w": 1.0}),
              K(4.5, {"t": (0.3, -0.3, 1.1), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(5.0, {"t": (0.5, -0.6, 1.05), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(5.4, {"t": {"rel": "Hips", "off": (-0.18, 0.16, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9}),
              K(5.7, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9})],
        "R": [K(0.0, {"t": (0.3, 0.2, 0.75), "pole": (0.8, 0.2, -0.5), "w": 0.8}),
              K(0.65, {"t": (-0.3, 0.35, 1.2), "pole": (0.6, 0.6, -0.3), "w": 1.0}),
              K(0.8, {"t": (0.35, -0.28, 1.3), "pole": (0.7, 0.5, -0.2), "w": 1.0}, snap=True),
              K(0.95, {"t": (0.0, -0.75, 1.1), "pole": (0.7, 0.4, -0.3), "w": 0.95}),
              K(1.6, {"t": (0.3, 0.3, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.8}),
              K(1.9, {"t": (0.85, 0.5, 1.1), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(2.4, {"t": (0.9, 0.55, 1.1), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(3.0, {"t": (0.9, 0.55, 1.1), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(3.4, {"t": (0.9, 0.55, 1.1), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(4.2, {"t": (0.3, 0.3, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.8}),
              K(5.0, {"t": (0.55, -0.55, 1.0), "pole": (0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(5.4, {"t": (0.15, 0.2, 0.95), "pole": (0.7, 0.3, -0.4), "w": 0.9}),
              K(5.7, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.6, "flat"), K(1.1, "relaxed"), K(1.9, "point"),
              K(4.0, "point"), K(4.3, "relaxed"), K(5.7, "relaxed")],
        "L": [K(0.0, "relaxed"), K(1.0, "grab"), K(5.2, "grab"), K(5.7, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.4, (0.05, 0.2, 0)), K(0.8, (0.05, 0.22, 0)),
                       K(1.0, (0.05, 0.15, 0)), K(5.0, (0.08, 0.2, 0)), K(5.4, (0.02, -0.1, 0)),
                       K(5.7, (0, -0.05, 0))]},
}

# ===== S18：军官「下手くそ！腹だ！」（109.1 gate 冻在指肚）
CH_S18_OFFICER_BARK = {
    "delta": {
        "Spine": [K(0.0, (3, -10, 0)), K(0.2, (5, -12, 0)), K(0.4, (6, -15, 0)),
                  K(0.9, (8, -12, 0)), K(1.6, (9, -10, 0)), K(2.0, (5, -5, 0))],
        "Neck": [K(0.0, (0, -15, 0)), K(0.4, (-6, -18, 0)), K(1.0, (0, -12, 0)),
                 K(2.0, (0, -8, 0))],
        "Head": [K(0.0, (0, -10, 0)), K(0.4, (-6, -12, 0)), K(2.0, (0, -6, 0))],
    },
    "gaze": {"head": [K(0.0, S18_DING_HEAD), K(0.9, S18_DING_HEAD),
                      K(1.0, S18_DONGGUA_BELLY), K(1.8, S18_DONGGUA_BELLY),
                      K(2.0, S18_DING_HEAD)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.3, 0.25, 0.75), "pole": (0.8, 0.2, -0.5), "w": 0.8}),
              K(0.3, {"t": (0.35, 0.5, 1.15), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(0.42, {"t": (0.3, 0.6, 0.8), "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(0.9, {"t": (0.42, 1.1, 0.9), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(1.6, {"t": (0.42, 1.35, 0.78), "pole": (0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(1.9, {"t": (0.42, 1.35, 0.78), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(2.0, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.9})],
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9}),
              K(2.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.3, "flat"), K(0.7, "relaxed"), K(1.0, "point"), K(2.0, "point")],
        "L": [K(0.0, "fist"), K(2.0, "fist")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.2, (0, 0.1, 0)), K(2.0, (0, 0.1, 0))]},
}

# ===== S19：新兵丁发抖端枪（8–10Hz 小幅颤 + 被抽被揪被推）
CH_S19_DING_TREMBLE = {
    "delta": {
        "Spine": [K(0.0, (4, 0, 0)), K(0.5, (5, 12, 0)), K(1.5, (5, 12, 0)),
                  K(1.6, (6, -5, 0)), K(2.3, (6, -5, 0)), K(2.5, (5, 10, 0)),
                  K(3.0, (6, 8, 0)), K(3.3, (8, -35, 0), snap=True),
                  K(3.5, (9, -20, 0)), K(4.2, (10, -15, 0)), K(5.9, (9, -15, 0)),
                  K(6.4, (11, -8, 0)), K(7.3, (10, -5, 0)), K(7.8, (8, -5, 0))],
        "Neck": [K(0.0, (0, 8, 0)), K(0.5, (0, 18, 0)), K(1.5, (0, 18, 0)),
                 K(1.6, (0, -8, 0)), K(2.0, (0, -5, 0)), K(2.5, (0, 15, 0)),
                 K(3.0, (0, 10, 0)), K(3.3, (0, -28, -5), snap=True),
                 K(3.6, (0, -25, -8)), K(4.2, (0, -30, 0)), K(6.4, (0, -15, 0)),
                 K(7.8, (0, -10, 0))],
        "Head": [K(0.0, (0, 6, 0)), K(0.5, (0, 12, 0)), K(1.6, (0, -6, 0)),
                 K(2.1, (-8, -5, 0)), K(3.3, (0, -20, -4), snap=True),
                 K(3.6, (0, -18, -6)), K(4.2, (0, -20, 0)), K(7.8, (0, -8, 0))],
    },
    "tremor": {"from": 0.0, "to": 3.0, "hz": 9.0, "deg": 1.6,
               "bones": ["LeftForeArm", "RightForeArm", "LeftHand", "RightHand"]},
    "gaze": {"head": [K(0.0, S19_DONGGUA), K(0.4, S19_DONGGUA),
                      K(0.6, S19_YI_HEAD), K(1.4, S19_YI_HEAD),
                      K(1.6, S19_DONGGUA), K(2.4, S19_DONGGUA),
                      K(2.6, S19_OFFICER_HEAD), K(3.1, S19_OFFICER_HEAD),
                      K(3.5, S19_DONGGUA), K(7.8, S19_DONGGUA)],
             "neckShare": 0.4, "limitsDeg": 72, "weight": 1.0},
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(3.3, (0.08, -0.05, 0), snap=True),
                       K(3.6, (0.06, -0.02, 0)), K(5.6, (0.04, 0.05, 0)),
                       K(7.3, (0.0, 0.25, -0.02)), K(7.8, (0.0, 0.28, -0.02))]},
    "fingers": {
        "R": [K(0.0, "grab"), K(7.8, "grab")],
        "L": [K(0.0, "grab"), K(7.8, "grab")],
    },
}

# ===== S20：新兵丁闭眼乱冲两刺（stab 105.47=0.67 肩 / 108.6=3.8 腹）
CH_S20_DING_STAB = {
    "delta": {
        "Spine": [K(0.0, (6, 0, 0)), K(0.25, (8, 0, 0)), K(0.5, (14, -8, 0)),
                  K(0.67, (18, -10, 0), snap=True), K(1.5, (16, -8, 0)),
                  K(2.1, (10, -5, 0)), K(2.4, (6, -15, 0)), K(3.4, (5, -10, 0)),
                  K(3.6, (8, -12, 0)), K(3.8, (16, -10, 0), snap=True),
                  K(4.3, (14, -8, 0)), K(4.9, (8, -5, 0)), K(6.0, (6, -5, 0)),
                  K(6.8, (5, -60, 0)), K(7.2, (5, -60, 0))],
        "Neck": [K(0.0, (0, 8, 0)), K(0.67, (10, -10, 0), snap=True),
                 K(2.4, (0, -25, 0)), K(2.9, (0, -30, 0)), K(3.0, (0, -15, 0)),
                 K(3.8, (12, -8, 0), snap=True), K(6.8, (0, -20, 0)), K(7.2, (0, -20, 0))],
        "Head": [K(0.0, (0, 5, 0)), K(0.67, (8, -6, 0), snap=True),
                 K(3.8, (10, -6, 0), snap=True), K(7.2, (0, -10, 0))],
    },
    "gaze": {"head": [K(0.0, S20_SHOULDER_L), K(2.0, S20_SHOULDER_L),
                      K(2.4, S19_OFFICER_HEAD), K(3.0, S19_OFFICER_HEAD),
                      K(3.1, S20_BELLY), K(4.4, S20_BELLY),
                      K(6.8, S20_PLAYER_EYE), K(7.2, S20_PLAYER_EYE)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.25, 0.35, 0.95), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(0.25, {"t": (0.25, 0.4, 1.05), "pole": (0.8, 0.3, -0.4), "w": 1.0}),
              K(0.5, {"t": (0.2, 0.55, 0.75), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(0.67, {"t": (-0.35, 0.6, 0.85), "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.5, {"t": (-0.35, 0.58, 0.85), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(2.1, {"t": (0.15, 0.4, 1.0), "pole": (0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(3.6, {"t": (0.2, 0.5, 0.8), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(3.8, {"t": (-0.4, 0.65, 0.6), "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(4.3, {"t": (-0.4, 0.65, 0.6), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(4.9, {"t": (0.2, 0.4, 1.0), "pole": (0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(6.0, {"t": (0.25, 0.35, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.95}),
              K(6.8, {"t": (0.3, 0.7, 1.15), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(7.2, {"t": (0.3, 0.7, 1.15), "pole": (0.8, 0.4, -0.3), "w": 1.0})],
        "L": [K(0.0, {"t": (-0.1, 0.5, 1.05), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(0.25, {"t": (-0.1, 0.55, 1.1), "pole": (-0.8, 0.3, -0.4), "w": 1.0}),
              K(0.67, {"t": (-0.42, 0.75, 0.9), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(1.5, {"t": (-0.42, 0.73, 0.9), "pole": (-0.8, 0.4, -0.3), "w": 1.0}),
              K(2.1, {"t": (-0.1, 0.5, 1.05), "pole": (-0.8, 0.3, -0.4), "w": 1.0}, snap=True),
              K(3.8, {"t": (-0.45, 0.85, 0.7), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(4.9, {"t": (-0.1, 0.5, 1.05), "pole": (-0.8, 0.3, -0.4), "w": 1.0}, snap=True),
              K(6.8, {"t": (0.0, 0.85, 1.1), "pole": (-0.8, 0.4, -0.3), "w": 1.0}),
              K(7.2, {"t": (0.0, 0.85, 1.1), "pole": (-0.8, 0.4, -0.3), "w": 1.0})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(7.2, "grab")],
        "L": [K(0.0, "grab"), K(7.2, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.5, (0, 0.3, -0.03)), K(0.67, (-0.05, 0.38, -0.05), snap=True),
                       K(2.1, (-0.03, 0.2, 0)), K(3.8, (-0.05, 0.4, -0.06), snap=True),
                       K(4.9, (-0.03, 0.15, 0)), K(7.2, (0.0, 0.1, 0))]},
}

# ===== S21：冬瓜被捅两刀塌进泥（反绑跪；末帧侧躺 clipHold）
CH_S21_DONGGUA_COLLAPSE = {
    "delta": {
        "Spine": [K(0.0, (2, 0, 0)), K(0.4, (-6, 0, 0)), K(0.67, (-10, 12, 0), snap=True),
                  K(1.0, (6, -5, 0)), K(1.5, (8, -8, 0)), K(2.2, (6, -10, 0)),
                  K(2.3, (-8, 5, 0), snap=True), K(2.9, (10, 0, 0)), K(3.5, (12, 0, 0)),
                  K(3.8, (35, 8, 0), snap=True), K(4.3, (38, 8, 0)),
                  K(4.9, (15, 10, -10)), K(5.2, (40, 15, -35)), K(5.6, (55, 15, -60)),
                  K(6.0, (60, 15, -70))],
        "Neck": [K(0.0, (0, 0, 0)), K(0.4, (-8, 0, 0)), K(0.67, (-15, 10, 0), snap=True),
                 K(1.0, (10, -5, 0)), K(2.3, (-15, 0, 0), snap=True), K(2.9, (12, 0, 0)),
                 K(3.8, (20, 5, 0), snap=True), K(4.9, (10, 8, -15)), K(6.0, (25, 10, -25))],
        "Head": [K(0.0, (0, 0, 0)), K(0.67, (-12, 8, 0), snap=True),
                 K(1.0, (8, -4, 0)), K(2.3, (-10, 0, 0), snap=True),
                 K(3.8, (15, 4, 0), snap=True), K(6.0, (20, 8, -15))],
        # 整个人向左侧翻倒：Hips roll 带全身（IK 目标 rel Hips 会跟）
        "Hips": [K(0.0, (0, 0, 0)), K(4.9, (0, 0, 0)),
                 K(5.2, (0, 0, -40)), K(5.6, (0, 0, -68)), K(6.0, (0, 0, -75))],
    },
    "ik": {
        "R": [K(0.0, {"t": {"rel": "Hips", "off": (0.12, -0.16, 0.10)}, "pole": (0.7, -0.5, -0.4), "w": 1.0}),
              K(5.0, {"t": {"rel": "Hips", "off": (0.12, -0.16, 0.10)}, "pole": (0.7, -0.5, -0.4), "w": 1.0}),
              K(6.0, {"t": {"rel": "Hips", "off": (0.14, -0.14, 0.08)}, "pole": (0.7, -0.5, -0.4), "w": 0.8})],
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.12, -0.16, 0.10)}, "pole": (-0.7, -0.5, -0.4), "w": 1.0}),
              K(5.0, {"t": {"rel": "Hips", "off": (-0.12, -0.16, 0.10)}, "pole": (-0.7, -0.5, -0.4), "w": 1.0}),
              K(6.0, {"t": {"rel": "Hips", "off": (-0.14, -0.14, 0.08)}, "pole": (-0.7, -0.5, -0.4), "w": 0.8})],
    },
    "fingers": {
        "R": [K(0.0, "fist"), K(6.0, "fist")],
        "L": [K(0.0, "fist"), K(6.0, "fist")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.67, (-0.05, 0.03, 0.0), snap=True),
                       K(2.3, (0, 0.05, -0.02)), K(3.8, (0.02, 0.05, -0.05), snap=True),
                       K(4.9, (-0.1, 0.02, -0.15)), K(5.2, (-0.35, 0.0, -0.35)),
                       K(5.6, (-0.6, -0.05, -0.6)), K(6.0, (-0.7, -0.05, -0.7))]},
}

# ===== S22：冬瓜反绑跪姿待机（循环 4s，重喘倔头偶尔一瞟，首尾无缝）
CH_S22_DONGGUA_CAPTIVE = {
    "delta": {
        "Spine": [K(0.0, (5, 0, 0)), K(1.1, (8, 0, 0)), K(2.3, (4, 0, 0)),
                  K(3.0, (6, 2, 0)), K(4.0, (5, 0, 0))],
        "Neck": [K(0.0, (0, -6, 0)), K(0.8, (0, -10, 0)), K(1.6, (0, -4, 0)),
                 K(2.5, (0, 15, 0)), K(3.0, (0, 15, 0)), K(4.0, (0, -6, 0))],
        "Head": [K(0.0, (-2, -4, 0)), K(0.8, (-2, -8, 0)), K(1.6, (0, -2, 0)),
                 K(2.5, (0, 10, 0)), K(3.0, (0, 10, 0)), K(4.0, (-2, -4, 0))],
    },
    "ik": {
        "R": [K(0.0, {"t": {"rel": "Hips", "off": (0.12, -0.16, 0.10)}, "pole": (0.7, -0.5, -0.4), "w": 1.0}),
              K(4.0, {"t": {"rel": "Hips", "off": (0.12, -0.16, 0.10)}, "pole": (0.7, -0.5, -0.4), "w": 1.0})],
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.12, -0.16, 0.10)}, "pole": (-0.7, -0.5, -0.4), "w": 1.0}),
              K(4.0, {"t": {"rel": "Hips", "off": (-0.12, -0.16, 0.10)}, "pole": (-0.7, -0.5, -0.4), "w": 1.0})],
    },
    "fingers": {
        "R": [K(0.0, "fist"), K(4.0, "fist")],
        "L": [K(0.0, "fist"), K(4.0, "fist")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(1.1, (0, 0, -0.015)), K(2.3, (0, 0, -0.005)), K(4.0, (0, 0, 0))]},
}

# ===== S23：老兵乙发现顺子活着——踩手揪领反手扇（slap 110.25 = local 1.65）
CH_S23_IJAYI_SLAP = {
    "delta": {
        "Spine": [K(0.0, (4, -15, 0)), K(0.4, (8, -18, 0)), K(0.7, (18, -15, 0)),
                  K(1.0, (24, -12, 0)), K(1.3, (26, -14, 0)), K(1.5, (22, -10, 0)),
                  K(1.65, (14, -8, 0), snap=True), K(1.9, (12, -10, 0)),
                  K(2.4, (8, -55, 0)), K(3.4, (8, -50, 0)), K(3.8, (6, -30, 0)),
                  K(4.0, (6, -25, 0))],
        "Neck": [K(0.0, (10, -10, 0)), K(0.7, (20, -12, 0)), K(1.0, (22, -12, 0)),
                 K(1.3, (18, -10, 0)), K(1.65, (10, -5, 0)), K(1.9, (8, -8, 0)),
                 K(2.4, (0, -45, 0)), K(3.4, (0, -40, 0)), K(4.0, (0, -25, 0))],
        "Head": [K(0.0, (8, -8, 0)), K(0.7, (15, -10, 0)), K(1.0, (15, -10, 0)),
                 K(1.65, (6, -4, 0)), K(2.4, (0, -30, 0)), K(4.0, (0, -18, 0))],
    },
    "gaze": {"head": [K(0.0, S23_PLAYER_FACE), K(2.1, S23_PLAYER_FACE),
                      K(2.4, S23_OFFICER_HEAD), K(3.4, S23_OFFICER_HEAD),
                      K(3.6, S23_PLAYER_FACE), K(4.0, S23_PLAYER_FACE)],
             "pitchMin": -32, "neckShare": 0.4, "limitsDeg": 75, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.28, 0.35, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(0.3, {"t": (0.3, -0.1, 0.9), "pole": (0.8, -0.2, -0.4), "w": 0.9}, snap=True),
              K(0.6, {"t": (0.3, -0.15, 0.9), "pole": (0.8, -0.2, -0.4), "w": 0.9}),
              K(1.45, {"t": (0.35, 0.55, 0.6), "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(1.6, {"t": (-0.35, 0.4, 0.55), "pole": (0.6, 0.5, -0.2), "w": 1.0}),
              K(1.65, {"t": S23_PLAYER_FACE, "pole": (0.6, 0.5, -0.2), "w": 1.0}, snap=True),
              K(1.8, {"t": (-0.3, 0.8, 0.75), "pole": (0.6, 0.4, -0.3), "w": 0.95}),
              K(2.1, {"t": (0.25, 0.45, 0.8), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(3.7, {"t": (0.3, -0.15, 0.9), "pole": (0.8, -0.2, -0.4), "w": 0.9}, snap=True),
              K(4.0, {"t": (0.3, -0.15, 0.9), "pole": (0.8, -0.2, -0.4), "w": 0.9})],
        "L": [K(0.0, {"t": (-0.2, 0.4, 0.9), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(0.3, {"t": (-0.2, -0.1, 0.9), "pole": (-0.8, -0.2, -0.4), "w": 0.9}, snap=True),
              K(0.6, {"t": (-0.2, -0.15, 0.9), "pole": (-0.8, -0.2, -0.4), "w": 0.9}),
              K(1.2, {"t": S23_PLAYER_COLLAR, "pole": (-0.8, 0.3, -0.3), "w": 1.0}, snap=True),
              K(1.5, {"t": (0.05, 0.5, 0.38), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(3.8, {"t": (0.05, 0.5, 0.38), "pole": (-0.8, 0.4, -0.3), "w": 1.0}),
              K(3.9, {"t": (-0.2, 0.3, 0.85), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(4.0, {"t": (-0.2, -0.15, 0.9), "pole": (-0.8, -0.2, -0.4), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(1.4, "relaxed"), K(1.55, "flat"), K(2.0, "relaxed"), K(4.0, "grab")],
        "L": [K(0.0, "grab"), K(1.2, "grab"), K(3.9, "relaxed"), K(4.0, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.4, (0, 0.15, -0.03)), K(1.0, (0, 0.34, -0.11)),
                       K(1.65, (0.02, 0.27, -0.08), snap=True), K(2.4, (0, 0.12, -0.02)),
                       K(4.0, (0, 0.1, 0))]},
}

# ===== S24：翻译凑前献宝被打断赔笑退回
CH_S24_INTERP_EAGER = {
    "delta": {
        "Spine": [K(0.0, (8, 0, 0)), K(0.2, (15, 0, 0)), K(0.5, (18, 5, 0)),
                  K(0.8, (20, 5, 0)), K(0.9, (12, 0, 0), snap=True),
                  K(1.1, (14, 0, 0)), K(1.6, (18, 0, 0))],
        "Neck": [K(0.0, (0, 0, 0)), K(0.2, (8, 0, 0)), K(0.8, (10, 0, 0)),
                 K(0.9, (-8, 0, 0), snap=True), K(1.6, (6, 0, 0))],
        "Head": [K(0.0, (0, 0, 0)), K(0.5, (6, 0, 0)), K(0.9, (-8, 0, 0), snap=True),
                 K(1.6, (4, 0, 0))],
    },
    "gaze": {"head": [K(0.0, S24_OFFICER_HEAD), K(0.9, S24_OFFICER_HEAD),
                      K(1.0, S24_OFFICER_HEAD), K(1.6, S24_OFFICER_HEAD)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.15, 0.35, 0.95), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(0.2, {"t": (0.1, 0.4, 1.0), "pole": (0.8, 0.4, -0.3), "w": 0.95}),
              K(0.5, {"t": (-0.3, 0.85, 0.95), "pole": (0.7, 0.5, -0.3), "w": 1.0}),
              K(0.9, {"t": (0.0, 0.4, 0.85), "pole": (0.8, 0.4, -0.4), "w": 1.0}, snap=True),
              K(1.2, {"t": (0.1, 0.35, 0.9), "pole": (0.8, 0.4, -0.3), "w": 0.9}),
              K(1.6, {"t": (0.1, 0.3, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.9})],
        "L": [K(0.0, {"t": (-0.1, 0.35, 0.9), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(0.2, {"t": (-0.05, 0.4, 0.95), "pole": (-0.8, 0.4, -0.3), "w": 0.95}),
              K(0.5, {"t": (-0.15, 0.35, 0.9), "pole": (-0.8, 0.4, -0.3), "w": 0.9}),
              K(1.6, {"t": (-0.15, 0.3, 0.85), "pole": (-0.8, 0.3, -0.4), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.2, "grab"), K(0.4, "flat"), K(1.0, "relaxed"), K(1.6, "relaxed")],
        "L": [K(0.0, "relaxed"), K(0.2, "grab"), K(1.6, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.2, (0, 0.15, 0)), K(0.9, (0, 0.15, 0)),
                       K(1.0, (0, 0.05, 0), snap=True), K(1.6, (0, -0.1, 0))]},
}

# ===== S25：军官挥手打断、掏手帕擦指、冷指顺子、近爆被冲歪
CH_S25_OFFICER_WIPE = {
    "delta": {
        "Spine": [K(0.0, (3, 0, 0)), K(0.4, (4, -10, 0)), K(0.9, (4, -5, 0)),
                  K(2.2, (5, 8, 0)), K(4.0, (5, 10, 0)),
                  K(4.05, (18, 30, -15), snap=True), K(4.4, (22, 28, -12)),
                  K(4.7, (20, 25, -15), snap=True), K(5.2, (16, 20, -10)),
                  K(6.5, (14, 15, -8)), K(7.07, (10, 12, -5))],
        "Neck": [K(0.0, (0, -15, 0)), K(0.4, (0, -18, 0)), K(1.0, (0, -8, 0)),
                 K(2.2, (0, 15, 0)), K(4.0, (0, 18, 0)),
                 K(4.05, (12, 20, -10), snap=True), K(4.7, (10, 18, -8), snap=True),
                 K(6.5, (5, 10, -5)), K(7.07, (0, 10, 0))],
        "Head": [K(0.0, (0, -10, 0)), K(0.4, (0, -12, 0)), K(1.0, (0, -5, 0)),
                 K(2.2, (0, 12, 0)), K(4.05, (10, 12, -8), snap=True),
                 K(6.5, (4, 8, -4)), K(7.07, (0, 8, 0))],
    },
    "ref": {"fbx": "StandingReactLargeFromLeft_V1", "from": -4.0, "rate": 1.0,
            "weights": [(0.0, 0.0), (4.0, 0.0), (4.15, 0.55), (6.0, 0.35), (7.07, 0.3)]},
    "gaze": {"head": [K(0.0, S25_INTERP_HEAD), K(0.6, S25_INTERP_HEAD),
                      K(1.0, None), K(2.2, S25_PLAYER_EYE), K(4.0, S25_PLAYER_EYE),
                      K(4.2, (-1.0, 1.5, 1.0)), K(6.0, S25_PLAYER_EYE), K(7.07, S25_PLAYER_EYE)],
             "neckShare": 0.4, "limitsDeg": 75, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": {"rel": "Hips", "off": (0.15, -0.18, 0.12)}, "pole": (0.8, -0.3, -0.4), "w": 0.9}),
              K(0.3, {"t": (-0.15, 0.5, 1.05), "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(0.55, {"t": (-0.5, 0.6, 1.0), "pole": (0.7, 0.4, -0.2), "w": 1.0}, snap=True),
              K(0.8, {"t": {"rel": "Spine2", "off": (-0.12, 0.2, 0.12)}, "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(1.1, {"t": {"rel": "Spine2", "off": (0.0, 0.35, 0.0)}, "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(1.4, {"t": {"rel": "Spine2", "off": (-0.08, 0.38, 0.02)}, "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(1.7, {"t": {"rel": "Spine2", "off": (0.0, 0.35, 0.0)}, "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(2.0, {"t": {"rel": "Spine2", "off": (-0.08, 0.38, 0.02)}, "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(2.2, {"t": {"rel": "Spine2", "off": (-0.12, 0.2, 0.12)}, "pole": (0.7, 0.4, -0.3), "w": 1.0}),
              K(2.4, {"t": (0.7, 1.6, 0.85), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(4.0, {"t": (0.7, 1.6, 0.85), "pole": (0.8, 0.5, -0.2), "w": 1.0}),
              K(4.15, {"t": (0.3, 0.3, 0.9), "pole": (0.8, 0.3, -0.5), "w": 0.9}, snap=True),
              K(6.6, {"t": (0.35, 0.4, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(6.8, {"t": {"rel": "Hips", "off": (-0.15, 0.2, 0.08)}, "pole": (0.7, 0.3, -0.4), "w": 1.0}),
              K(7.07, {"t": {"rel": "Hips", "off": (-0.15, 0.22, 0.1)}, "pole": (0.7, 0.3, -0.4), "w": 1.0})],
        "L": [K(0.0, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9}),
              K(1.1, {"t": {"rel": "Spine2", "off": (0.05, 0.35, 0.05)}, "pole": (-0.7, 0.4, -0.3), "w": 0.95}),
              K(2.0, {"t": {"rel": "Spine2", "off": (0.05, 0.35, 0.05)}, "pole": (-0.7, 0.4, -0.3), "w": 0.95}),
              K(2.2, {"t": {"rel": "Hips", "off": (-0.18, 0.18, 0.05)}, "pole": (-0.7, 0.2, -0.5), "w": 0.9}),
              K(4.15, {"t": {"rel": "LeftArm", "off": (0.05, 0.05, 0.0)}, "pole": (-0.7, 0.3, -0.4), "w": 1.0}, snap=True),
              K(7.07, {"t": {"rel": "LeftArm", "off": (0.05, 0.05, 0.0)}, "pole": (-0.7, 0.3, -0.4), "w": 1.0})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.3, "flat"), K(0.7, "relaxed"), K(1.0, "relaxed"),
              K(2.4, "point"), K(4.0, "point"), K(4.3, "relaxed"), K(7.07, "relaxed")],
        "L": [K(0.0, "fist"), K(1.1, "relaxed"), K(2.2, "fist"), K(4.3, "grab"), K(7.07, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(4.05, (-0.15, 0.1, 0), snap=True),
                       K(4.4, (-0.2, 0.15, -0.03)), K(4.7, (-0.22, 0.1, -0.05), snap=True),
                       K(5.5, (-0.15, 0.05, -0.03)), K(7.07, (-0.08, 0.05, -0.02))]},
}

# ===== S26：罗班长大刀劈老兵乙（117.92 命中 = local 0.35）
CH_S26_LUO_SLASH = {
    "delta": {
        "Spine": [K(0.0, (-5, 10, 0)), K(0.2, (-8, 15, 0)), K(0.35, (20, -10, 0), snap=True),
                  K(0.7, (18, -8, 0)), K(1.0, (8, 0, 0)),
                  K(1.43, (-8, 5, 0)), K(2.0, (-10, 0, 0)), K(3.0, (-6, 10, 0)),
                  K(3.2, (-4, 10, 0))],
        "Neck": [K(0.0, (0, 8, 0)), K(0.35, (12, -8, 0), snap=True),
                 K(1.0, (0, 0, 0)), K(1.43, (-10, 0, 0)), K(2.0, (-12, 0, 0)),
                 K(3.2, (-4, 5, 0))],
        "Head": [K(0.0, (0, 6, 0)), K(0.35, (10, -6, 0), snap=True),
                 K(1.43, (-8, 0, 0)), K(3.2, (-2, 4, 0))],
    },
    "gaze": {"head": [K(0.0, S26_IJAYI_CHEST), K(1.0, S26_IJAYI_CHEST),
                      K(1.43, (0.5, 2.5, 1.0)), K(3.2, (0.5, 2.0, 1.0))],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.15, 0.35, 1.85), "pole": (0.8, 0.6, -0.2), "w": 1.0}),
              K(0.25, {"t": (0.12, 0.4, 1.95), "pole": (0.8, 0.6, -0.2), "w": 1.0}),
              K(0.35, {"t": S26_IJAYI_CHEST, "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(0.6, {"t": (0.45, 0.8, 0.85), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(1.0, {"t": (0.3, 0.4, 0.9), "pole": (0.8, 0.3, -0.4), "w": 0.95}),
              K(1.43, {"t": (0.15, 0.35, 1.95), "pole": (0.8, 0.6, -0.2), "w": 1.0}),
              K(2.0, {"t": (0.15, 0.35, 1.95), "pole": (0.8, 0.6, -0.2), "w": 1.0}),
              K(2.6, {"t": (0.35, 0.5, 1.1), "pole": (0.8, 0.4, -0.3), "w": 0.95}),
              K(3.2, {"t": (0.35, 0.45, 1.0), "pole": (0.8, 0.4, -0.3), "w": 0.9})],
        "L": [K(0.0, {"t": (0.05, 0.45, 1.6), "pole": (-0.8, 0.6, -0.2), "w": 0.95}),
              K(0.35, {"t": (0.35, 0.7, 1.0), "pole": (-0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.0, {"t": (0.1, 0.4, 0.85), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(1.43, {"t": (0.05, 0.45, 1.7), "pole": (-0.8, 0.6, -0.2), "w": 0.95}),
              K(2.0, {"t": (0.05, 0.45, 1.7), "pole": (-0.8, 0.6, -0.2), "w": 0.95}),
              K(3.2, {"t": (0.2, 0.4, 0.95), "pole": (-0.8, 0.4, -0.3), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(3.2, "grab")],
        "L": [K(0.0, "grab"), K(3.2, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.35, (0.05, 0.15, -0.05), snap=True),
                       K(1.0, (0.02, 0.08, 0)), K(1.43, (0, 0.1, -0.02)),
                       K(3.2, (0, 0.1, 0))]},
}

# ===== S27：何有田掀塌木、甩插大刀喊顺子（蹲→站）
CH_S27_HE_BEAM = {
    "delta": {
        "Spine": [K(0.0, (20, 0, 0)), K(0.45, (25, 0, 0)), K(0.8, (15, 0, 0)),
                  K(1.15, (5, 0, 0)), K(1.55, (10, -15, 0), snap=True),
                  K(1.8, (8, -10, 0)), K(2.1, (12, 25, 0)), K(2.3, (15, 35, 0)),
                  K(2.9, (12, 30, 0)), K(3.7, (10, 20, 0))],
        "Neck": [K(0.0, (10, 0, 0)), K(0.8, (5, 0, 0)), K(1.55, (0, -20, 0)),
                 K(2.3, (0, 30, 0)), K(3.7, (0, 20, 0))],
        "Head": [K(0.0, (8, 0, 0)), K(1.55, (0, -15, 0)), K(2.3, (0, 20, 0)),
                 K(3.7, (0, 15, 0))],
    },
    "gaze": {"head": [K(0.0, S27_BEAM), K(1.5, S27_BEAM),
                      K(1.6, S27_PLAYER), K(2.4, S27_PLAYER), K(3.7, S27_PLAYER)],
             "neckShare": 0.4, "limitsDeg": 75, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.15, 0.45, 0.3), "pole": (0.8, 0.5, -0.4), "w": 0.95}),
              K(0.45, {"t": (0.12, 0.5, 0.28), "pole": (0.8, 0.5, -0.4), "w": 1.0}),
              K(0.8, {"t": (0.12, 0.5, 0.65), "pole": (0.8, 0.5, -0.4), "w": 1.0}),
              K(1.15, {"t": (0.12, 0.55, 0.75), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(1.55, {"t": (0.35, 0.7, 1.1), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(1.8, {"t": (0.3, 0.5, 1.0), "pole": (0.8, 0.4, -0.3), "w": 0.95}),
              K(2.1, {"t": {"rel": "Hips", "off": (0.18, -0.15, 0.15)}, "pole": (0.8, -0.3, -0.4), "w": 0.95}),
              K(2.35, {"t": (-0.5, -0.05, 0.15), "pole": (0.7, -0.3, -0.3), "w": 1.0}, snap=True),
              K(2.6, {"t": (-0.5, -0.05, 0.1), "pole": (0.7, -0.3, -0.3), "w": 1.0}),
              K(3.0, {"t": (-0.3, 0.2, 0.6), "pole": (0.7, -0.2, -0.4), "w": 0.9}),
              K(3.7, {"t": (-0.25, 0.3, 0.7), "pole": (0.7, 0.0, -0.4), "w": 0.85})],
        "L": [K(0.0, {"t": (-0.15, 0.45, 0.3), "pole": (-0.8, 0.5, -0.4), "w": 0.95}),
              K(0.45, {"t": (-0.12, 0.5, 0.28), "pole": (-0.8, 0.5, -0.4), "w": 1.0}),
              K(0.8, {"t": (-0.12, 0.5, 0.65), "pole": (-0.8, 0.5, -0.4), "w": 1.0}),
              K(1.15, {"t": (-0.12, 0.55, 0.75), "pole": (-0.8, 0.5, -0.3), "w": 1.0}),
              K(1.55, {"t": (0.25, 0.7, 1.15), "pole": (-0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(1.8, {"t": (-0.2, 0.4, 0.9), "pole": (-0.8, 0.4, -0.3), "w": 0.9}),
              K(2.9, {"t": (-0.35, 0.5, 1.1), "pole": (-0.8, 0.5, -0.2), "w": 1.0}),
              K(3.2, {"t": (-0.35, 0.55, 1.15), "pole": (-0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(3.7, {"t": (-0.3, 0.4, 0.85), "pole": (-0.8, 0.4, -0.3), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(1.2, "grab"), K(1.6, "relaxed"), K(2.1, "grab"), K(3.7, "relaxed")],
        "L": [K(0.0, "grab"), K(1.6, "relaxed"), K(2.9, "flat"), K(3.7, "flat")],
    },
    "hips": {"shift": [K(0.0, (0, 0, -0.25)), K(0.8, (0, 0.05, -0.2)),
                       K(1.15, (0, 0.15, -0.05)), K(1.55, (0.05, 0.2, -0.02), snap=True),
                       K(2.3, (-0.1, 0.15, -0.05)), K(3.7, (-0.05, 0.1, -0.02))]},
}

# ===== S28：军官负伤捂臂踉跄扑劈（左手全程死捂左上臂）
CH_S28_OFFICER_LUNGE = {
    "delta": {
        "Spine": [K(0.0, (15, 12, -8)), K(0.3, (18, 10, -10)), K(0.6, (14, 15, -8)),
                  K(0.9, (10, 18, -6)), K(1.3, (16, 10, -8)),
                  K(1.6, (20, -10, -5), snap=True), K(1.9, (22, -8, -6)),
                  K(2.3, (16, 0, -8)), K(2.6, (14, 5, -8))],
        "Neck": [K(0.0, (8, 10, -5)), K(0.6, (10, 8, -6)), K(1.3, (6, 12, -4)),
                 K(1.6, (12, -5, -5)), K(2.6, (8, 5, -5))],
        "Head": [K(0.0, (6, 8, -4)), K(1.6, (10, -4, -5)), K(2.6, (6, 4, -4))],
    },
    "gaze": {"head": [K(0.0, S28_PLAYER), K(2.6, S28_PLAYER)],
             "neckShare": 0.4, "limitsDeg": 75, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": {"rel": "LeftArm", "off": (0.05, 0.05, 0.0)}, "pole": (-0.7, 0.3, -0.4), "w": 1.0}),
              K(2.6, {"t": {"rel": "LeftArm", "off": (0.05, 0.05, 0.0)}, "pole": (-0.7, 0.3, -0.4), "w": 1.0})],
        "R": [K(0.0, {"t": (0.3, 0.3, 0.9), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(0.8, {"t": (0.15, 0.35, 1.85), "pole": (0.8, 0.6, -0.2), "w": 1.0}),
              K(1.3, {"t": (0.15, 0.4, 1.95), "pole": (0.8, 0.6, -0.2), "w": 1.0}),
              K(1.6, {"t": (0.45, 0.8, 0.9), "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.9, {"t": (0.4, 0.7, 0.8), "pole": (0.8, 0.5, -0.3), "w": 1.0}),
              K(2.3, {"t": (0.3, 0.5, 1.2), "pole": (0.8, 0.5, -0.2), "w": 0.95}),
              K(2.6, {"t": (0.3, 0.45, 1.0), "pole": (0.8, 0.4, -0.3), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(2.6, "grab")],
        "L": [K(0.0, "grab"), K(2.6, "grab")],
    },
    "hips": {"shift": [K(0.0, (-0.08, 0.05, -0.02)), K(0.4, (-0.05, 0.2, -0.03)),
                       K(0.8, (-0.1, 0.3, -0.04)), K(1.3, (-0.05, 0.45, -0.05)),
                       K(1.6, (0.0, 0.55, -0.08), snap=True), K(2.0, (0.02, 0.5, -0.06)),
                       K(2.6, (0.0, 0.45, -0.05))]},
}

# ===== S29：军官挨大刀后仰翻倒（02g 实玩用；末帧仰躺）
CH_S29_OFFICER_DEATH = {
    "delta": {
        "Spine": [K(0.0, (-12, 15, 0), snap=True), K(0.3, (-18, 20, 0)),
                  K(0.8, (-15, 15, 0)), K(1.5, (-10, 5, 0)), K(2.6, (-8, 0, 0))],
        "Neck": [K(0.0, (-18, 10, 0), snap=True), K(0.3, (-22, 15, 0)),
                 K(1.5, (-15, 5, 0)), K(2.6, (-10, 0, 0))],
        "Head": [K(0.0, (-15, 8, 0), snap=True), K(0.3, (-18, 10, 0)),
                 K(2.6, (-8, 0, 0))],
    },
    "hips": {"shift": [K(0.0, (0, -0.1, 0), snap=True), K(0.5, (0.05, -0.3, -0.1)),
                       K(1.2, (0.1, -0.8, -0.4)), K(2.0, (0.1, -1.2, -0.7)),
                       K(2.6, (0.1, -1.4, -0.85))]},
    "fingers": {
        "R": [K(0.0, "grab"), K(0.4, "relaxed"), K(2.6, "relaxed")],
        "L": [K(0.0, "grab"), K(0.4, "relaxed"), K(2.6, "relaxed")],
    },
}


# ===== S1：幺娃蹲数炮弹（5.8 秒开始数，到 10.85 秒切进洞内，13.1 秒近炮）
CH_S01_YAOWA_COUNT = {
    "delta": {
        "Spine": [K(0.0, (4, 0, 0)), K(4.6, (6, 0, 0)), K(8.0, (4, 0, 0)), K(8.1, (-2, -8, 0)),
                  K(9.5, (-4, -8, 0), snap=True), K(10.45, (10, -4, 0)), K(13.0, (10, -4, 0)),
                  K(13.1, (14, -4, 0), snap=True), K(13.9, (12, -4, 0)), K(14.4, (8, 0, 0)),
                  K(15.0, (6, 0, 0)), K(16.6, (6, 0, 0))],
        "Spine1": [K(0.0, (4, 0, 0)), K(8.1, (-2, -6, 0)), K(10.45, (8, -3, 0)),
                   K(13.1, (12, -3, 0)), K(14.4, (5, 0, 0)), K(16.6, (4, 0, 0))],
        "Neck": [K(0.0, (-8, 0, 0)), K(1.53, (-25, 0, 0)), K(5.7, (-25, 0, 0)),
                 K(6.0, (-16, 0, 0)), K(6.3, (-26, 0, 0), snap=True),
                 K(6.6, (-16, 0, 0)), K(6.9, (-26, 0, 0), snap=True),
                 K(7.2, (-16, 0, 0)), K(7.55, (-26, 0, 0), snap=True),
                 K(8.0, (-22, 0, -8)), K(8.1, (-4, -20, 0)), K(8.52, (4, -14, 0)),
                 K(9.5, (-14, -8, 0), snap=True), K(10.45, (-18, -6, 0)),
                 K(11.02, (-18, -6, 0)), K(11.21, (-30, -4, 0), snap=True),
                 K(11.54, (-16, -5, 0)), K(12.29, (-16, -5, 0)),
                 K(12.43, (-30, -4, 0), snap=True), K(12.71, (-14, -6, 0)),
                 K(13.1, (-20, -8, 0), snap=True), K(13.9, (-18, -6, 0)),
                 K(14.5, (8, -4, 10)), K(14.9, (-6, 0, -10)), K(15.2, (4, 0, 0)),
                 K(16.6, (-6, 0, 0))],
        "Head": [K(0.0, (-6, 0, 0)), K(1.53, (-12, 0, 0)), K(8.0, (-10, 0, -10)),
                 K(8.1, (-2, -14, 0)), K(13.1, (-16, -6, 0), snap=True),
                 K(14.5, (6, 0, 8)), K(14.9, (-4, 0, -8)), K(15.2, (2, 0, 0)), K(16.6, (-4, 0, 0))],
    },
    "gaze": {"head": [K(0.0, (0.1, 0.5, 3.0)), K(8.0, (0.1, 0.5, 3.0)),
                      K(8.1, HE_HEAD_S1), K(8.52, HE_HEAD_S1),
                      K(8.74, (0.2, 0.8, -1.0)), K(8.97, (0.1, 0.5, 3.0)),
                      K(10.45, (0.1, 0.5, 3.0)), K(10.9, (0.3, 0.8, 0.2)),
                      K(11.54, (0.3, 0.8, 0.2)), K(12.19, (0.3, 0.8, 0.2)),
                      K(12.71, (0.3, 0.8, 0.2)), K(13.0, (0.3, 0.8, 0.4)),
                      K(14.4, (0.3, 0.8, 0.4)), K(16.6, (0.3, 0.8, 0.4))],
             "neckShare": 0.35, "limitsDeg": 60, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (0.0, 0.0, 0.0), "pole": (-0.7, 0.0, -0.6), "w": 0.0}),
              K(4.6, {"t": (-0.18, 0.45, 0.95), "pole": (-0.8, 0.2, -0.4), "w": 0.85}),
              K(5.95, {"t": (-0.14, 0.52, 1.0), "pole": (-0.8, 0.2, -0.4), "w": 0.9}, snap=True),
              K(6.5, {"t": (-0.16, 0.5, 1.0), "pole": (-0.8, 0.2, -0.4), "w": 0.9}),
              K(6.85, {"t": (-0.14, 0.52, 1.0), "pole": (-0.8, 0.2, -0.4), "w": 0.9}, snap=True),
              K(7.25, {"t": (-0.16, 0.5, 1.0), "pole": (-0.8, 0.2, -0.4), "w": 0.9}),
              K(7.55, {"t": (-0.12, 0.54, 1.02), "pole": (-0.8, 0.2, -0.4), "w": 0.95}, snap=True),
              K(8.0, {"t": (-0.18, 0.45, 0.95), "pole": (-0.8, 0.2, -0.4), "w": 0.8}),
              K(10.45, {"t": (-0.2, 0.4, 0.7), "pole": (-0.8, 0.1, -0.5), "w": 0.5}),
              K(13.0, {"t": (-0.2, 0.4, 0.7), "pole": (-0.8, 0.1, -0.5), "w": 0.5}),
              K(13.15, {"t": {"rel": "Head", "off": (-0.1, 0.12, 0.06)}, "pole": (-0.9, 0.3, 0.2), "w": 1.0}, snap=True),
              K(13.9, {"t": {"rel": "Head", "off": (-0.1, 0.12, 0.06)}, "pole": (-0.9, 0.3, 0.2), "w": 1.0}),
              K(14.95, {"t": (-0.35, 0.35, 1.0), "pole": (-0.8, 0.1, -0.3), "w": 0.9}),
              K(15.25, {"t": (-0.32, 0.4, 0.95), "pole": (-0.8, 0.1, -0.3), "w": 0.9}, snap=True),
              K(15.7, {"t": (-0.2, 0.4, 0.7), "pole": (-0.8, 0.1, -0.5), "w": 0.4}),
              K(16.6, {"t": (0.0, 0.0, 0.0), "pole": (-0.7, 0.0, -0.6), "w": 0.0})],
    },
    "fingers": {
        "L": [K(0.0, "relaxed"), K(5.7, "point"), K(8.1, "point"), K(8.21, "relaxed"),
              K(13.1, "flat"), K(13.9, "flat"), K(15.0, "flat"), K(16.0, "relaxed"), K(16.6, "relaxed")],
    },
}


# ===== S2：何有田靠墙打盹被幺娃吵醒扣帽嫌吵
CH_S02_HE_NAP = {
    "delta": {
        "Spine": [K(0.0, (9, 0, -4)), K(9.35, (9, 0, -4)), K(9.46, (4, 8, 0)),
                  K(10.26, (6, 6, 0)), K(10.39, (11, 0, -4)), K(10.9, (13, 0, -4)),
                  K(11.15, (2, 0, 0), snap=True), K(11.41, (6, 2, 0)), K(12.05, (10, 0, -4)),
                  K(12.53, (11, 0, -4)), K(13.1, (14, 0, -2), snap=True), K(13.5, (12, 0, -4)),
                  K(15.1, (12, 0, -4)), K(16.6, (13, 0, -4))],
        "Neck": [K(0.0, (10, -6, 0)), K(9.35, (10, -6, 0)), K(9.42, (-4, 12, 0), snap=True),
                 K(10.01, (0, 10, 0)), K(10.9, (4, 8, 0)), K(12.53, (13, -4, 0)),
                 K(12.62, (16, -4, 0)), K(13.1, (-8, 0, 0), snap=True), K(13.5, (2, 4, 0)),
                 K(15.2, (9, -2, 0)), K(16.6, (13, -4, 0))],
        "Head": [K(0.0, (6, -4, 0)), K(9.35, (6, -4, 0)), K(9.42, (-6, 8, 0), snap=True),
                 K(12.53, (8, -2, 0)), K(13.1, (-10, 0, 0), snap=True), K(13.5, (-4, 2, 0)),
                 K(16.6, (8, -2, 0))],
    },
    "gaze": {"head": [K(0.0, None), K(9.42, YAOWA_HEAD_S2), K(10.2, YAOWA_HEAD_S2),
                      K(11.15, YAOWA_HEAD_S2), K(11.54, None), K(12.81, None), K(16.6, None)],
             "neckShare": 0.4, "limitsDeg": 75, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": {"rel": "LeftArm", "off": (0.0, 0.06, 0.04)}, "pole": (0.8, 0.4, -0.4), "w": 0.95}),
              K(9.42, {"t": {"rel": "LeftArm", "off": (0.0, 0.06, 0.04)}, "pole": (0.8, 0.4, -0.4), "w": 0.95}),
              K(9.53, {"t": (0.35, 0.4, 1.0), "pole": (0.9, 0.3, -0.2), "w": 0.95}, snap=True),
              K(9.75, {"t": (-0.3, 0.85, 1.05), "pole": (0.9, 0.4, -0.2), "w": 1.0}, snap=True),
              K(10.01, {"t": (0.4, 0.5, 0.95), "pole": (0.9, 0.3, -0.3), "w": 0.9}),
              K(10.32, {"t": (-0.55, 1.5, 1.0), "pole": (0.7, 0.6, -0.4), "w": 1.0}, snap=True),
              K(10.52, {"t": (-0.3, 0.9, 0.95), "pole": (0.7, 0.6, -0.4), "w": 0.9}),
              K(10.83, {"t": (-0.55, 1.5, 1.0), "pole": (0.7, 0.6, -0.4), "w": 1.0}, snap=True),
              K(10.92, {"t": (-0.2, 0.7, 0.9), "pole": (0.7, 0.5, -0.4), "w": 0.85}),
              K(11.28, {"t": (0.24, 0.52, 1.02), "pole": (0.95, 0.15, -0.15), "w": 0.9}),
              K(11.6, {"t": {"rel": "Head", "off": (0.11, 0.14, 0.12)}, "pole": (0.7, 0.5, 0.3), "w": 1.0}),
              K(11.86, {"t": {"rel": "Head", "off": (0.11, 0.12, 0.08)}, "pole": (0.7, 0.5, 0.3), "w": 1.0}),
              K(12.05, {"t": {"rel": "Head", "off": (0.10, 0.10, 0.06)}, "pole": (0.7, 0.5, 0.3), "w": 0.95}),
              K(12.77, {"t": {"rel": "LeftArm", "off": (0.0, 0.06, 0.04)}, "pole": (0.8, 0.4, -0.4), "w": 0.95}),
              K(13.0, {"t": {"rel": "LeftArm", "off": (0.0, 0.06, 0.04)}, "pole": (0.8, 0.4, -0.4), "w": 0.9}),
              K(13.15, {"t": (0.1, 0.2, 1.2), "pole": (0.8, 0.4, -0.3), "w": 0.8}, snap=True),
              K(14.6, {"t": {"rel": "Head", "off": (0.11, 0.14, 0.12)}, "pole": (0.7, 0.5, 0.3), "w": 1.0}),
              K(15.0, {"t": {"rel": "Head", "off": (0.10, 0.10, 0.06)}, "pole": (0.7, 0.5, 0.3), "w": 0.95}),
              K(15.4, {"t": {"rel": "LeftArm", "off": (0.0, 0.06, 0.04)}, "pole": (0.8, 0.4, -0.4), "w": 0.95}),
              K(16.6, {"t": {"rel": "LeftArm", "off": (0.0, 0.06, 0.04)}, "pole": (0.8, 0.4, -0.4), "w": 0.95})],
        "L": [K(0.0, {"t": {"rel": "RightArm", "off": (0.0, 0.06, 0.04)}, "pole": (-0.8, 0.4, -0.4), "w": 0.95}),
              K(13.0, {"t": {"rel": "RightArm", "off": (0.0, 0.06, 0.04)}, "pole": (-0.8, 0.4, -0.4), "w": 0.95}),
              K(13.15, {"t": {"rel": "Head", "off": (-0.10, 0.12, 0.08)}, "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(14.6, {"t": {"rel": "RightArm", "off": (0.0, 0.06, 0.04)}, "pole": (-0.8, 0.4, -0.4), "w": 0.95}),
              K(16.6, {"t": {"rel": "RightArm", "off": (0.0, 0.06, 0.04)}, "pole": (-0.8, 0.4, -0.4), "w": 0.95})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(9.56, "flat"), K(10.07, "point"), K(11.02, "point"),
              K(11.6, "grab"), K(12.05, "relaxed"), K(14.6, "grab"), K(15.4, "relaxed"), K(16.6, "relaxed")],
        "L": [K(0.0, "relaxed"), K(16.6, "relaxed")],
    },
}


# ===== S3：刘文财跪弹药箱前抛弹夹
CH_S03_LIU_TOSS = {
    "delta": {
        "Spine": [K(0.0, (10, 0, 0)), K(0.4, (14, 0, 0)), K(1.0, (8, 6, 0)),
                  K(1.8, (10, -4, 0)), K(2.5, (10, 0, 0)), K(3.1, (4, 0, 0)),
                  K(5.7, (4, 6, 0)), K(6.2, (-2, 10, 0)), K(6.5, (2, 12, 0)),
                  K(7.5, (4, 10, 0)), K(8.4, (6, 4, 0)), K(8.8, (8, 0, 0))],
        "Spine1": [K(0.0, (6, 0, 0)), K(0.5, (8, 0, 0)), K(3.1, (3, 0, 0)), K(6.5, (2, 8, 0)),
                   K(8.8, (5, 0, 0))],
        "Neck": [K(0.0, (8, 0, 0)), K(0.9, (-4, 12, 0)), K(1.4, (-2, 10, 0)),
                 K(1.9, (-4, -14, 0)), K(2.4, (0, -10, 0)), K(4.2, (4, 6, 0)),
                 K(4.5, (2, 14, 4)), K(5.5, (4, 14, 2)), K(6.2, (-4, 18, 0), snap=True),
                 K(7.0, (0, 14, 0)), K(8.2, (4, 10, 0)), K(8.8, (6, 6, 0))],
        "Head": [K(0.0, (6, 0, 0)), K(0.9, (-6, 8, 0)), K(4.5, (2, 10, 6)),
                 K(6.2, (-6, 12, 0), snap=True), K(8.8, (4, 4, 0))],
    },
    "gaze": {"head": [K(0.0, S3_BOX_TOP), K(0.7, S3_BOX_TOP), K(0.9, S3_PLAYER_CHEST),
                      K(1.6, S3_PLAYER_CHEST), K(1.8, S3_DONGGUA_CHEST), K(2.2, S3_DONGGUA_CHEST),
                      K(2.4, S3_BOX_TOP), K(3.4, S3_PLAYER_CHEST), K(5.6, S3_PLAYER_CHEST),
                      K(5.9, None), K(6.2, S3_PLAYER_CHEST), K(8.4, S3_PLAYER_CHEST),
                      K(8.6, None), K(8.8, None)],
             "neckShare": 0.4, "pitchMin": -32, "limitsDeg": 65, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.15, 0.4, 0.6), "pole": (0.7, 0.2, -0.6), "w": 0.6}),
              K(0.35, {"t": (0.12, 0.5, 0.35), "pole": (0.7, 0.3, -0.6), "w": 1.0}),
              K(0.55, {"t": (0.15, 0.55, 0.5), "pole": (0.7, 0.3, -0.5), "w": 1.0}),
              K(0.65, {"t": (0.1, 0.35, 0.55), "pole": (0.7, 0.2, -0.5), "w": 1.0}),
              K(0.75, {"t": (0.05, 0.75, 0.9), "pole": (0.7, 0.5, -0.3), "w": 1.0}, snap=True),
              K(0.95, {"t": (0.12, 0.5, 0.4), "pole": (0.7, 0.3, -0.5), "w": 1.0}),
              K(1.05, {"t": (0.15, 0.55, 0.5), "pole": (0.7, 0.3, -0.5), "w": 1.0}),
              K(1.2, {"t": (0.35, 0.9, 0.9), "pole": (0.7, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.5, {"t": (0.2, 0.5, 0.5), "pole": (0.7, 0.3, -0.5), "w": 0.9}),
              K(1.9, {"t": (-0.35, 0.65, 0.95), "pole": (0.8, 0.4, -0.2), "w": 1.0}),
              K(2.1, {"t": (0.4, 0.7, 0.9), "pole": (0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(2.4, {"t": (0.2, 0.45, 0.7), "pole": (0.7, 0.3, -0.5), "w": 0.8}),
              K(2.55, {"t": (0.15, 0.45, 0.5), "pole": (0.6, 0.3, -0.6), "w": 1.0}, snap=True),
              K(3.0, {"t": (0.2, 0.4, 0.45), "pole": (0.6, 0.2, -0.6), "w": 0.8}),
              K(3.4, {"t": (0.28, 0.35, 0.55), "pole": (0.7, 0.1, -0.6), "w": 0.5}),
              K(5.6, {"t": (0.28, 0.35, 0.55), "pole": (0.7, 0.1, -0.6), "w": 0.4}),
              K(6.5, {"t": (0.3, 0.5, 0.8), "pole": (0.8, 0.2, -0.3), "w": 0.9}),
              K(6.8, {"t": (0.45, -0.35, 1.15), "pole": (0.9, 0.0, -0.1), "w": 1.0}, snap=True),
              K(7.2, {"t": (0.4, -0.3, 1.1), "pole": (0.9, 0.0, -0.1), "w": 0.95}),
              K(7.6, {"t": (0.48, -0.38, 1.15), "pole": (0.9, 0.0, -0.1), "w": 1.0}, snap=True),
              K(8.0, {"t": (0.55, 0.6, 0.95), "pole": (0.9, 0.3, -0.3), "w": 1.0}, snap=True),
              K(8.3, {"t": (0.5, 0.55, 0.85), "pole": (0.9, 0.3, -0.4), "w": 0.85}),
              K(8.7, {"t": (0.4, 0.1, 0.55), "pole": (0.8, -0.2, -0.5), "w": 0.9}),
              K(8.8, {"t": (0.42, 0.05, 0.5), "pole": (0.8, -0.2, -0.5), "w": 0.9})],
        "L": [K(0.0, {"t": (-0.15, 0.35, 0.5), "pole": (-0.7, 0.2, -0.6), "w": 0.5}),
              K(0.4, {"t": (-0.12, 0.45, 0.35), "pole": (-0.7, 0.3, -0.6), "w": 0.9}),
              K(0.7, {"t": (-0.15, 0.4, 0.45), "pole": (-0.7, 0.3, -0.6), "w": 0.8}),
              K(2.55, {"t": (-0.12, 0.48, 0.34), "pole": (-0.6, 0.3, -0.6), "w": 1.0}, snap=True),
              K(3.0, {"t": (-0.15, 0.4, 0.45), "pole": (-0.6, 0.2, -0.6), "w": 0.8}),
              K(3.6, {"t": (-0.28, 0.32, 0.5), "pole": (-0.7, 0.1, -0.6), "w": 0.5}),
              K(8.8, {"t": (-0.25, 0.3, 0.5), "pole": (-0.7, 0.1, -0.6), "w": 0.4})],
    },
    "hand": {
        "R": [K(0.5, {"dir": None, "roll": 0, "w": 0.0}),
              K(0.7, {"dir": (0, 0.8, 0.5), "roll": 0, "w": 0.9}),
              K(1.9, {"dir": (0, 1.0, 0.1), "roll": -20, "w": 1.0}),
              K(2.55, {"dir": (0, 0.3, -1.0), "roll": 0, "w": 1.0}),
              K(3.2, {"dir": None, "roll": 0, "w": 0.0}),
              K(6.7, {"dir": (0.3, -0.8, 0.4), "roll": 140, "w": 0.9}),
              K(7.9, {"dir": (0.5, 0.8, 0.2), "roll": 30, "w": 0.9}),
              K(8.6, {"dir": None, "roll": 0, "w": 0.0})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.4, "grab"), K(0.65, "flat"), K(1.0, "grab"),
              K(1.25, "flat"), K(1.6, "relaxed"), K(1.95, "flat"), K(2.6, "flat"),
              K(3.1, "relaxed"), K(6.6, "thumbBack"), K(7.9, "flat"), K(8.5, "grab"), K(8.8, "grab")],
        "L": [K(0.0, "relaxed"), K(0.4, "grab"), K(0.8, "relaxed"), K(2.55, "flat"),
              K(3.2, "relaxed"), K(8.8, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.4, (0, 0.06, 0)), K(1.0, (0, 0.06, 0)),
                       K(2.0, (0, 0.04, 0)), K(3.0, (0, 0, 0)), K(8.8, (0, 0, 0))]},
}


# ===== S4：通信兵冲进洞口报信（枪在右手垂着，左手比划）
CH_S04_RUNNER = {
    "delta": {
        "Spine": [K(0.0, (18, 0, 0)), K(0.3, (22, 0, 0)), K(0.6, (12, 0, 0)),
                  K(1.7, (10, 6, 0)), K(3.2, (14, 4, 0)), K(3.8, (16, 0, 0)),
                  K(4.2, (20, 0, 0)), K(4.6, (22, 0, 0))],
        "Spine1": [K(0.0, (12, 0, 0)), K(0.5, (14, 0, 0)), K(1.0, (8, 4, 0)),
                   K(4.2, (10, 0, 0)), K(4.6, (14, 0, 0))],
        "Neck": [K(0.0, (-14, 0, 0)), K(0.5, (-18, 0, 0)), K(1.0, (-8, 6, 0)),
                 K(1.7, (-6, 10, 0)), K(3.2, (-8, 4, 0)), K(4.0, (-12, 0, 0)), K(4.6, (-10, 0, 0))],
        "Head": [K(0.0, (-10, 0, 0)), K(0.5, (-12, 0, 0)), K(4.6, (-8, 0, 0))],
    },
    "gaze": {"head": [K(0.0, S4_LUO_HEAD), K(3.4, S4_LUO_HEAD), K(4.0, None), K(4.6, None)],
             "neckShare": 0.4, "limitsDeg": 65, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (-0.3, 0.5, 0.75), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(0.3, {"t": (-0.28, 0.45, 0.8), "pole": (-0.8, 0.3, -0.4), "w": 0.9}),
              K(0.7, {"t": (-0.25, 0.5, 0.95), "pole": (-0.8, 0.4, -0.3), "w": 0.9}),
              K(1.0, {"t": (-0.5, -1.1, 1.35), "pole": (-0.9, -0.2, 0.0), "w": 1.0}, snap=True),
              K(1.3, {"t": (-0.45, -1.05, 1.3), "pole": (-0.9, -0.2, 0.0), "w": 0.95}),
              K(1.5, {"t": (-0.52, -1.12, 1.35), "pole": (-0.9, -0.2, 0.0), "w": 1.0}, snap=True),
              K(1.9, {"t": (-0.3, 0.5, 1.3), "pole": (-0.9, 0.5, 0.0), "w": 1.0}),
              K(2.1, {"t": (-0.3, 0.6, 1.0), "pole": (-0.9, 0.5, -0.3), "w": 1.0}, snap=True),
              K(2.5, {"t": (-0.3, 0.5, 1.3), "pole": (-0.9, 0.5, 0.0), "w": 1.0}),
              K(2.7, {"t": (-0.3, 0.6, 1.0), "pole": (-0.9, 0.5, -0.3), "w": 1.0}, snap=True),
              K(3.3, {"t": (0.45, 0.7, 1.15), "pole": (-0.8, 0.6, -0.1), "w": 1.0}),
              K(3.9, {"t": (-0.55, -1.2, 1.2), "pole": (-0.9, -0.1, 0.0), "w": 1.0}),
              K(4.35, {"t": (-0.32, 0.42, 0.72), "pole": (-0.8, 0.2, -0.4), "w": 0.95}),
              K(4.6, {"t": (-0.32, 0.42, 0.72), "pole": (-0.8, 0.2, -0.4), "w": 0.95})],
        "R": [K(0.0, {"t": (0.32, 0.25, 0.55), "pole": (0.8, 0.0, -0.6), "w": 0.55}),
              K(4.4, {"t": (0.32, 0.3, 0.6), "pole": (0.8, 0.1, -0.6), "w": 0.6}),
              K(4.6, {"t": (0.32, 0.3, 0.6), "pole": (0.8, 0.1, -0.6), "w": 0.6})],
    },
    "hand": {
        "R": [K(0.0, {"dir": (0.1, 0.8, -0.5), "roll": -30, "w": 0.6}),
              K(4.6, {"dir": (0.1, 0.8, -0.5), "roll": -30, "w": 0.6})],
    },
    "fingers": {
        "L": [K(0.0, "flat"), K(1.0, "point"), K(1.6, "fist"), K(2.9, "fist"),
              K(3.3, "flat"), K(4.2, "flat"), K(4.6, "relaxed")],
        "R": [K(0.0, "grab"), K(4.6, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0.12, 0)), K(0.3, (0, 0.14, 0)), K(0.7, (0, 0.05, 0)),
                       K(4.6, (0, 0.05, 0))]},
}


# ===== S5：罗班长洞口下令撤退（枪在右手，左手指挥）
CH_S05_LUO_COMMAND = {
    "delta": {
        "Spine": [K(0.0, (6, -10, 0)), K(0.4, (8, -14, 0)), K(0.6, (4, 4, 0)),
                  K(1.0, (4, 8, 0)), K(1.4, (6, -10, 0)), K(2.3, (6, -6, 0)),
                  K(2.5, (2, 10, 0)), K(3.0, (4, 8, 0)), K(3.9, (6, 6, 0)), K(4.0, (6, 6, 0))],
        "Neck": [K(0.0, (0, -18, 0)), K(0.5, (0, -22, 0)), K(0.7, (0, 6, 0)),
                 K(3.9, (0, 10, 0)), K(4.0, (0, -24, 0))],
        "Head": [K(0.0, (0, -10, 0)), K(0.7, (0, 4, 0)), K(4.0, (0, -16, 0))],
    },
    "gaze": {"head": [K(0.0, (0.3, -2.0, 1.0)), K(0.55, (0.3, -2.0, 1.0)),
                      K(0.8, (0.2, 1.5, 0.8)), K(2.4, (0.2, 1.5, 0.8)),
                      K(2.55, S5_PLAYER_CHEST), K(2.9, S5_PLAYER_CHEST),
                      K(3.0, (0.2, -1.8, 0.9)), K(3.85, (0.2, -1.8, 0.9)),
                      K(4.0, S5_YAOWA)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (-0.25, 0.4, 0.85), "pole": (-0.8, 0.3, -0.4), "w": 0.6}),
              K(0.3, {"t": (-0.45, 0.3, 1.15), "pole": (-0.9, 0.4, -0.2), "w": 1.0}),
              K(0.42, {"t": (-0.42, 0.32, 0.7), "pole": (-0.9, 0.4, -0.3), "w": 1.0}, snap=True),
              K(1.2, {"t": (-0.4, 0.35, 2.05), "pole": (-0.9, 0.5, 0.3), "w": 1.0}),
              K(1.6, {"t": (-0.55, -1.1, 1.25), "pole": (-0.9, 0.0, 0.0), "w": 1.0}, snap=True),
              K(1.9, {"t": (-0.4, 0.35, 2.0), "pole": (-0.9, 0.5, 0.3), "w": 1.0}),
              K(2.2, {"t": (-0.55, -1.15, 1.2), "pole": (-0.9, 0.0, 0.0), "w": 1.0}, snap=True),
              K(2.6, {"t": S5_PLAYER_CHEST, "pole": (-0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(2.9, {"t": S5_PLAYER_CHEST, "pole": (-0.8, 0.5, -0.2), "w": 1.0}),
              K(3.2, {"t": (-0.35, -1.3, 1.3), "pole": (-0.9, -0.1, 0.1), "w": 1.0}, snap=True),
              K(3.9, {"t": (-0.35, -1.3, 1.3), "pole": (-0.9, -0.1, 0.1), "w": 1.0}),
              K(4.0, {"t": (-0.35, -1.3, 1.3), "pole": (-0.9, -0.1, 0.1), "w": 1.0})],
        "R": [K(0.0, {"t": (0.3, 0.25, 0.6), "pole": (0.8, 0.0, -0.6), "w": 0.5}),
              K(4.0, {"t": (0.3, 0.25, 0.6), "pole": (0.8, 0.0, -0.6), "w": 0.5})],
    },
    "fingers": {
        "L": [K(0.0, "fist"), K(0.6, "fist"), K(1.2, "flat"), K(2.2, "flat"),
              K(2.6, "point"), K(3.0, "point"), K(3.2, "flat"), K(4.0, "flat")],
        "R": [K(0.0, "grab"), K(4.0, "grab")],
    },
}


# ===== S6：幺娃抢着报名「我去！」蹲→站端枪
CH_S06_YAOWA_VOL = {
    "delta": {
        "Spine": [K(0.0, (8, 0, 0)), K(0.3, (-4, 0, 0)), K(0.7, (6, 4, 0)),
                  K(1.05, (10, 2, 0)), K(1.4, (14, 0, 0))],
        "Neck": [K(0.0, (4, 0, 0)), K(0.3, (-8, 6, 0)), K(0.8, (-4, 8, 0)),
                 K(1.2, (0, 10, 0)), K(1.4, (4, 14, 0))],
        "Head": [K(0.0, (2, 0, 0)), K(0.3, (-6, 4, 0)), K(1.4, (2, 8, 0))],
    },
    "gaze": {"head": [K(0.0, S6_LUO_HEAD), K(1.2, S6_LUO_HEAD), K(1.4, (0.2, -1.5, 0.8))],
             "neckShare": 0.4, "limitsDeg": 65, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (-0.2, 0.3, 0.7), "pole": (-0.8, 0.2, -0.4), "w": 0.4}),
              K(0.26, {"t": (-0.2, 0.25, 1.0), "pole": (-0.8, 0.4, 0.0), "w": 0.9}),
              K(0.4, {"t": (-0.25, 0.15, 2.1), "pole": (-0.8, 0.4, 0.3), "w": 1.0}, snap=True),
              K(0.55, {"t": (-0.25, 0.15, 2.05), "pole": (-0.8, 0.4, 0.3), "w": 1.0}),
              K(0.7, {"t": (-0.2, 0.3, 1.1), "pole": (-0.8, 0.3, -0.2), "w": 0.9}),
              K(0.9, {"t": {"rel": "LeftUpLeg", "off": (-0.15, 0.05, 0.0)}, "pole": (-0.8, 0.3, -0.5), "w": 1.0}, snap=True),
              K(1.0, {"t": (-0.25, 0.25, 0.9), "pole": (-0.8, 0.3, -0.3), "w": 0.9}),
              K(1.2, {"t": {"rel": "LeftUpLeg", "off": (-0.15, 0.08, 0.0)}, "pole": (-0.8, 0.3, -0.5), "w": 1.0}, snap=True),
              K(1.3, {"t": (-0.15, 0.35, 0.75), "pole": (-0.8, 0.3, -0.4), "w": 0.8}),
              K(1.4, {"t": (-0.1, 0.4, 0.7), "pole": (-0.8, 0.3, -0.4), "w": 0.6})],
    },
    "fingers": {
        "L": [K(0.0, "relaxed"), K(0.4, "flat"), K(0.7, "flat"), K(0.9, "relaxed"),
              K(1.4, "relaxed")],
        "R": [K(0.0, "grab"), K(1.4, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.35, (0, 0.05, 0)), K(0.7, (0.05, 0.15, 0)),
                       K(1.4, (0.08, 0.3, 0))]},
}


# ===== S7：罗班长推幺娃出洞回头吼
CH_S07_LUO_SHOVE = {
    "delta": {
        "Spine": [K(0.0, (10, -8, 0)), K(0.4, (14, -10, 0)), K(0.9, (8, -6, 0)),
                  K(1.3, (4, 6, 0)), K(1.9, (6, 8, 0)), K(2.6, (8, 4, 0)), K(2.9, (10, 0, 0))],
        "Neck": [K(0.0, (0, -14, 0)), K(0.9, (0, -10, 0)), K(1.3, (0, 10, 0)),
                 K(2.6, (0, 8, 0)), K(2.9, (0, -6, 0))],
    },
    "gaze": {"head": [K(0.0, (0, 1.5, 1.0)), K(0.9, (0, 1.8, 0.8)),
                      K(1.4, S7_PLAYER), K(1.9, S7_DONGGUA), K(2.3, S7_DONGGUA),
                      K(2.6, (0, 1.5, 0.9)), K(2.9, (0, 1.5, 0.9))],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (-0.15, 0.6, 1.1), "pole": (-0.8, 0.3, -0.3), "w": 0.9}),
              K(0.15, {"t": S7_YAOWA_BACK, "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(0.35, {"t": (0.05, 1.15, 1.25), "pole": (-0.8, 0.4, -0.2), "w": 1.0}),
              K(0.6, {"t": (-0.2, 0.7, 1.3), "pole": (-0.9, 0.4, -0.1), "w": 1.0}),
              K(0.85, {"t": (-0.35, 1.5, 1.35), "pole": (-0.9, 0.4, 0.0), "w": 1.0}, snap=True),
              K(1.1, {"t": (-0.3, 0.7, 1.1), "pole": (-0.9, 0.4, -0.2), "w": 0.95}),
              K(1.35, {"t": (-0.4, 1.7, 1.05), "pole": (-0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(1.6, {"t": (-0.4, 1.7, 1.05), "pole": (-0.8, 0.5, -0.2), "w": 1.0}),
              K(1.85, {"t": (0.2, 1.8, 1.0), "pole": (-0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(2.0, {"t": (0.2, 1.8, 1.0), "pole": (-0.8, 0.5, -0.2), "w": 1.0}),
              K(2.2, {"t": (-0.3, 0.5, 1.4), "pole": (-0.9, 0.5, 0.1), "w": 1.0}),
              K(2.45, {"t": (-0.45, 1.4, 1.2), "pole": (-0.9, 0.5, 0.0), "w": 1.0}, snap=True),
              K(2.6, {"t": (-0.3, 0.45, 1.35), "pole": (-0.9, 0.5, 0.1), "w": 1.0}),
              K(2.85, {"t": (-0.3, 0.35, 0.85), "pole": (-0.9, 0.3, -0.3), "w": 0.7}),
              K(2.9, {"t": (-0.3, 0.35, 0.85), "pole": (-0.9, 0.3, -0.3), "w": 0.7})],
        "R": [K(0.0, {"t": (0.3, 0.25, 0.6), "pole": (0.8, 0.0, -0.6), "w": 0.5}),
              K(2.9, {"t": (0.3, 0.25, 0.6), "pole": (0.8, 0.0, -0.6), "w": 0.5})],
    },
    "fingers": {
        "L": [K(0.0, "flat"), K(1.2, "flat"), K(1.35, "point"), K(2.05, "point"),
              K(2.2, "flat"), K(2.9, "relaxed")],
        "R": [K(0.0, "grab"), K(2.9, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.2, (0, 0.3, 0)), K(0.5, (0, 0.3, 0)),
                       K(1.0, (0, 0, 0)), K(2.9, (0, 0, 0))]},
}


# ===== S8：冬瓜贴顺子压声密谋逃（19 s 长片段）
CH_S08_DONGGUA_WHISPER = {
    "delta": {
        "Spine": [K(0.0, (4, -10, 0)), K(0.4, (2, -14, 0)), K(0.7, (16, 6, 0)),
                  K(2.0, (20, 6, 0)), K(4.5, (18, 6, 0)), K(5.0, (10, 4, 0)),
                  K(7.0, (10, 4, 0)), K(7.9, (12, 6, 0)), K(10.0, (10, 4, 0)),
                  K(11.4, (12, 4, 0)), K(14.0, (10, 4, 0)), K(15.75, (18, 4, 0)),
                  K(16.3, (18, 4, 0)), K(17.5, (6, -8, 0)), K(18.3, (10, 2, 0)), K(19.0, (16, 0, 0))],
        "Spine1": [K(0.0, (3, -6, 0)), K(0.7, (10, 4, 0)), K(4.6, (8, 4, 0)), K(15.75, (8, 4, 0)), K(17.5, (4, -6, 0)), K(19.0, (10, 0, 0))],
        "Neck": [K(0.0, (0, -20, 0)), K(0.4, (-2, -26, 0)), K(0.7, (0, 10, 0)),
                 K(1.3, (4, 10, 0)), K(1.8, (0, 8, 0)), K(3.0, (6, 10, 4)),
                 K(5.5, (4, 10, 0)), K(6.4, (4, 12, -6)), K(7.2, (4, 12, 0)),
                 K(8.4, (2, 10, 0)), K(9.5, (6, 10, 0)), K(11.6, (4, 12, 0)),
                 K(13.0, (4, 10, 0)), K(15.0, (6, 8, 0)), K(16.8, (4, 10, 0)),
                 K(17.3, (0, -18, 0)), K(18.0, (2, 6, 0)), K(19.0, (8, 4, 0))],
        "Head": [K(0.0, (0, -12, 0)), K(0.4, (-2, -18, 0)), K(0.7, (0, 8, 0)),
                 K(1.3, (6, 8, 0)), K(1.8, (0, 6, 0)), K(3.0, (8, 8, 6)),
                 K(6.4, (4, 10, -8)), K(9.5, (8, 8, 0)), K(13.0, (6, 8, 0)),
                 K(15.3, (10, 8, 4)), K(17.3, (0, -14, 0)), K(19.0, (6, 4, 0))],
    },
    "gaze": {"head": [K(0.0, S8_HOLE), K(0.55, S8_HOLE), K(0.8, S8_PLAYER_FACE),
                      K(4.6, S8_PLAYER_FACE), K(5.0, S8_PLAYER_FACE),
                      K(5.2, (-0.3, 0.6, 0.7)), K(6.2, (-0.3, 0.6, 0.7)),
                      K(6.5, S8_PLAYER_FACE), K(17.0, S8_PLAYER_FACE),
                      K(17.4, S8_HOLE), K(18.2, S8_HOLE), K(18.5, S8_PLAYER_FACE),
                      K(19.0, S8_PLAYER_FACE)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.2, 0.35, 0.5), "pole": (0.7, 0.1, -0.6), "w": 0.5}),
              K(0.6, {"t": (0.15, 0.4, 0.6), "pole": (0.7, 0.2, -0.5), "w": 0.8}),
              K(0.75, {"t": S8_PLAYER_FOREARM, "pole": (0.7, 0.3, -0.5), "w": 1.0}, snap=True),
              K(1.4, {"t": S8_PLAYER_FOREARM_W, "pole": (0.7, 0.3, -0.5), "w": 1.0}),
              K(2.5, {"t": S8_PLAYER_FOREARM_W, "pole": (0.7, 0.3, -0.5), "w": 1.0}),
              K(4.4, {"t": S8_PLAYER_FOREARM_W, "pole": (0.7, 0.3, -0.5), "w": 1.0}),
              K(5.0, {"t": (0.15, 0.4, 0.7), "pole": (0.7, 0.2, -0.5), "w": 0.9}),
              K(5.3, {"t": (0.1, 0.45, 0.85), "pole": (0.7, 0.3, -0.4), "w": 0.9}),
              K(7.9, {"t": (0.1, 0.4, 1.05), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(8.3, {"t": (0.12, 0.42, 1.1), "pole": (0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(8.8, {"t": (-0.05, 0.55, 1.1), "pole": (0.8, 0.4, -0.2), "w": 1.0}),
              K(9.1, {"t": (0.15, 0.55, 1.1), "pole": (0.8, 0.4, -0.2), "w": 1.0}),
              K(9.4, {"t": (-0.05, 0.55, 1.1), "pole": (0.8, 0.4, -0.2), "w": 1.0}),
              K(9.9, {"t": (0.1, 0.55, 0.85), "pole": (0.8, 0.4, -0.4), "w": 1.0}, snap=True),
              K(10.3, {"t": (0.05, 0.55, 1.05), "pole": (0.8, 0.4, -0.4), "w": 1.0}),
              K(11.0, {"t": (0.12, 0.9, 0.95), "pole": (0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(11.4, {"t": (0.15, 0.45, 0.85), "pole": (0.8, 0.3, -0.4), "w": 1.0}),
              K(11.5, {"t": (0.1, 0.28, 1.1), "pole": (0.8, 0.4, -0.4), "w": 1.0}, snap=True),
              K(11.9, {"t": (0.15, 0.45, 0.85), "pole": (0.8, 0.3, -0.4), "w": 1.0}),
              K(12.0, {"t": (0.1, 0.28, 1.1), "pole": (0.8, 0.4, -0.4), "w": 1.0}, snap=True),
              K(12.6, {"t": (0.35, 0.55, 0.85), "pole": (0.8, 0.3, -0.4), "w": 1.0}),
              K(13.4, {"t": (0.35, 0.55, 0.85), "pole": (0.8, 0.3, -0.4), "w": 1.0}),
              K(13.8, {"t": (0.2, 0.5, 0.95), "pole": (0.8, 0.4, -0.3), "w": 1.0}),
              K(14.4, {"t": (0.15, 0.85, 0.95), "pole": (0.8, 0.5, -0.2), "w": 1.0}),
              K(14.7, {"t": (0.15, 0.5, 0.9), "pole": (0.8, 0.4, -0.3), "w": 0.95}),
              K(15.0, {"t": (0.15, 0.45, 0.8), "pole": (0.7, 0.3, -0.5), "w": 0.9}),
              K(15.75, {"t": S8_PLAYER_CHEST_FRONT, "pole": (0.7, 0.3, -0.4), "w": 1.0}, snap=True),
              K(16.2, {"t": (0.15, 0.4, 0.75), "pole": (0.7, 0.3, -0.5), "w": 0.8}),
              K(19.0, {"t": (0.2, 0.4, 0.6), "pole": (0.7, 0.2, -0.6), "w": 0.7})],
        "L": [K(0.0, {"t": (-0.15, 0.3, 0.5), "pole": (-0.7, 0.1, -0.6), "w": 0.4}),
              K(2.1, {"t": (-0.2, 0.35, 0.75), "pole": (-0.7, 0.3, -0.5), "w": 0.8}),
              K(2.5, {"t": (-0.1, 0.45, 0.85), "pole": (-0.7, 0.3, -0.5), "w": 0.85}),
              K(2.9, {"t": (0.05, 0.45, 0.75), "pole": (-0.7, 0.3, -0.5), "w": 0.85}),
              K(3.2, {"t": (-0.15, 0.5, 0.7), "pole": (-0.7, 0.3, -0.5), "w": 0.9}),
              K(3.5, {"t": (-0.35, 0.55, 0.72), "pole": (-0.7, 0.3, -0.5), "w": 0.9}),
              K(4.0, {"t": (-0.2, 0.35, 0.6), "pole": (-0.7, 0.2, -0.5), "w": 0.7}),
              K(6.1, {"t": (-0.25, 0.45, 0.8), "pole": (-0.7, 0.3, -0.4), "w": 0.8}),
              K(6.5, {"t": (-0.05, 0.5, 0.85), "pole": (-0.7, 0.3, -0.4), "w": 0.85}),
              K(7.0, {"t": (-0.2, 0.35, 0.6), "pole": (-0.7, 0.2, -0.5), "w": 0.6}),
              K(9.9, {"t": (-0.05, 0.5, 0.85), "pole": (-0.7, 0.3, -0.4), "w": 0.9}),
              K(10.3, {"t": (-0.05, 0.55, 1.0), "pole": (-0.7, 0.4, -0.4), "w": 1.0}),
              K(11.0, {"t": (-0.12, 0.9, 0.9), "pole": (-0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(11.5, {"t": (-0.2, 0.4, 0.6), "pole": (-0.7, 0.2, -0.5), "w": 0.7}),
              K(19.0, {"t": (-0.2, 0.35, 0.55), "pole": (-0.7, 0.2, -0.5), "w": 0.5})],
    },
    "hand": {
        "R": [K(0.75, {"dir": (0.3, 0.9, 0.1), "roll": 20, "w": 0.9}),
              K(12.6, {"dir": (0.2, 0.6, 0.7), "roll": 0, "w": 1.0}),
              K(13.8, {"dir": (0, 1.0, 0.1), "roll": 0, "w": 1.0}),
              K(15.0, {"dir": None, "roll": 0, "w": 0.0})],
        "L": [K(2.1, {"dir": (0, 0.9, 0.3), "roll": 0, "w": 0.8}),
              K(4.0, {"dir": None, "roll": 0, "w": 0.0})],
    },
    "fingers": {
        "R": [K(0.0, "relaxed"), K(0.7, "grab"), K(4.5, "grab"), K(5.0, "relaxed"),
              K(7.9, "fist"), K(8.7, "point"), K(9.9, "flat"), K(10.3, "grab"),
              K(11.0, "flat"), K(11.3, "fist"), K(12.4, "flat"), K(13.8, "flat"),
              K(15.0, "flat"), K(16.0, "relaxed"), K(19.0, "relaxed")],
        "L": [K(0.0, "relaxed"), K(2.1, "flat"), K(4.0, "relaxed"), K(6.1, "flat"),
              K(7.0, "relaxed"), K(19.0, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.5, (0, 0.1, 0)), K(0.75, (-0.02, 0.105, -0.015)),
                       K(4.6, (-0.02, 0.105, -0.015)), K(5.2, (0, 0.12, 0)), K(15.0, (0, 0.12, 0)),
                       K(15.75, (0, 0.08, 0)), K(16.3, (0, 0.08, 0)), K(17.0, (0, 0.1, 0)),
                       K(18.5, (0, 0.08, 0.03)), K(19.0, (0, 0.12, 0.08))]},
}


# ===== S9：冬瓜洞口催促→听啸抱头扑地
CH_S09_DONGGUA_DIVE = {
    "delta": {
        "Spine": [K(0.0, (8, 0, 0)), K(0.6, (8, 4, 0)), K(1.4, (6, 0, 0)),
                  K(1.8, (2, 0, 0)), K(2.2, (4, 0, 0)), K(2.5, (16, 0, 0)),
                  K(2.9, (30, 0, 0)), K(3.1, (34, 0, 0))],
        "Neck": [K(0.0, (0, 8, 0)), K(0.6, (-4, 10, 0)), K(1.2, (-10, 6, 0)),
                 K(1.5, (-16, 4, 0)), K(1.8, (-24, 0, 0), snap=True), K(2.1, (-22, 0, 0)),
                 K(2.4, (8, 0, 0)), K(2.9, (18, 0, 0)), K(3.1, (20, 0, 0))],
        "Head": [K(0.0, (0, 6, 0)), K(1.5, (-14, 4, 0)), K(1.8, (-18, 0, 0), snap=True),
                 K(2.4, (10, 0, 0)), K(3.1, (14, 0, 0))],
    },
    "gaze": {"head": [K(0.0, S9_PLAYER), K(1.2, S9_PLAYER), K(1.5, (0.2, 0.4, 3.0)),
                      K(1.8, (0.2, 0.4, 3.0)), K(2.1, None), K(3.1, None)],
             "neckShare": 0.4, "limitsDeg": 70, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (-0.25, 0.4, 0.8), "pole": (-0.8, 0.3, -0.4), "w": 0.7}),
              K(0.15, {"t": (-0.4, 0.9, 1.3), "pole": (-0.9, 0.5, 0.0), "w": 1.0}, snap=True),
              K(0.4, {"t": (-0.2, 0.6, 1.1), "pole": (-0.9, 0.5, -0.1), "w": 1.0}),
              K(0.6, {"t": (-0.45, 0.95, 1.3), "pole": (-0.9, 0.5, 0.0), "w": 1.0}, snap=True),
              K(0.85, {"t": (-0.2, 0.4, 1.0), "pole": (-0.9, 0.4, -0.2), "w": 0.95}),
              K(1.1, {"t": (-0.1, 0.35, 1.9), "pole": (-0.8, 0.4, 0.3), "w": 1.0}, snap=True),
              K(1.7, {"t": (-0.1, 0.35, 1.95), "pole": (-0.8, 0.4, 0.3), "w": 1.0}),
              K(2.3, {"t": (-0.15, 0.2, 1.6), "pole": (-0.9, 0.4, 0.3), "w": 1.0}),
              K(2.6, {"t": (-0.18, 0.15, 0.9), "pole": (-0.9, 0.5, 0.5), "w": 1.0}),
              K(3.0, {"t": (-0.2, 0.1, 0.5), "pole": (-0.9, 0.6, 0.6), "w": 1.0}),
              K(3.1, {"t": (-0.2, 0.1, 0.45), "pole": (-0.9, 0.6, 0.6), "w": 1.0})],
        "R": [K(0.0, {"t": (0.3, 0.3, 0.6), "pole": (0.8, 0.1, -0.5), "w": 0.5}),
              K(1.7, {"t": (0.3, 0.3, 0.6), "pole": (0.8, 0.1, -0.5), "w": 0.5}),
              K(2.3, {"t": (0.15, 0.2, 1.55), "pole": (0.9, 0.4, 0.3), "w": 1.0}),
              K(2.6, {"t": (0.18, 0.15, 0.9), "pole": (0.9, 0.5, 0.5), "w": 1.0}),
              K(3.0, {"t": (0.2, 0.1, 0.5), "pole": (0.9, 0.6, 0.6), "w": 1.0}),
              K(3.1, {"t": (0.2, 0.1, 0.45), "pole": (0.9, 0.6, 0.6), "w": 1.0})],
    },
    "fingers": {
        "L": [K(0.0, "flat"), K(0.9, "point"), K(1.8, "point"), K(2.2, "flat"),
              K(2.6, "relaxed"), K(3.1, "relaxed")],
        "R": [K(0.0, "grab"), K(2.0, "grab"), K(2.5, "relaxed"), K(3.1, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(1.8, (0, 0, 0)), K(2.2, (0, 0.25, -0.1)),
                       K(2.6, (0, 0.7, -0.4)), K(3.0, (0, 1.1, -0.85)),
                       K(3.1, (0, 1.15, -0.9))]},
}


# ===== S10：日兵丙投弹后「清了」手势
CH_S10_IJABING_SIGNAL = {
    "delta": {
        "Spine": [K(0.0, (4, -6, 0)), K(0.3, (2, -14, 0)), K(0.8, (0, -18, 0)),
                  K(1.3, (4, -10, 0))],
        "Neck": [K(0.0, (0, -10, 0)), K(0.4, (0, -16, 0)), K(1.0, (0, -18, 0)),
                 K(1.3, (0, -14, 0))],
    },
    "gaze": {"head": [K(0.0, (0, 1.5, 1.0)), K(0.4, (0.3, -2.0, 0.8)),
                      K(1.0, (0.3, -2.0, 0.8)), K(1.3, (0, 1.5, 1.0))],
             "neckShare": 0.4, "limitsDeg": 58, "weight": 1.0},
    "ik": {
        "L": [K(0.0, {"t": (-0.2, 0.3, 0.8), "pole": (-0.8, 0.3, -0.3), "w": 0.6}),
              K(0.25, {"t": (-0.35, 0.2, 2.0), "pole": (-0.8, 0.3, 0.4), "w": 1.0}, snap=True),
              K(0.55, {"t": (-0.4, -0.1, 1.95), "pole": (-0.8, 0.2, 0.4), "w": 1.0}),
              K(0.8, {"t": (-0.45, -0.4, 1.8), "pole": (-0.8, 0.2, 0.4), "w": 1.0}, snap=True),
              K(1.1, {"t": (-0.3, 0.2, 1.4), "pole": (-0.8, 0.3, 0.2), "w": 0.8}),
              K(1.3, {"t": (-0.25, 0.3, 1.0), "pole": (-0.8, 0.3, -0.2), "w": 0.6})],
        "R": [K(0.0, {"t": (0.3, 0.3, 0.65), "pole": (0.8, 0.1, -0.5), "w": 0.5}),
              K(1.3, {"t": (0.3, 0.3, 0.65), "pole": (0.8, 0.1, -0.5), "w": 0.5})],
    },
    "fingers": {
        "L": [K(0.0, "relaxed"), K(0.25, "flat"), K(1.0, "flat"), K(1.3, "relaxed")],
        "R": [K(0.0, "grab"), K(1.3, "grab")],
    },
}


# ===== S11：国军伤兵趴泥里挣扎被捅
CH_S11_WOUNDED = {
    "delta": {
        "Spine": [K(0.0, (-6, 0, 0)), K(0.5, (-10, 4, 0)), K(0.9, (-12, 0, 0)),
                  K(1.0, (4, 0, 0), snap=True), K(1.3, (6, 0, 0)),
                  K(1.41, (-14, 0, 0), snap=True), K(1.6, (-16, 0, 0)),
                  K(1.9, (-10, 0, 0)), K(2.1, (-12, 0, 0), snap=True),
                  K(2.4, (-6, 0, 0)), K(2.6, (4, 0, 4)), K(3.0, (6, 0, 6)), K(3.4, (6, 0, 6))],
        "Neck": [K(0.0, (-14, 0, 0)), K(0.9, (-18, 0, 0)), K(1.0, (-6, 0, 0), snap=True),
                 K(1.3, (-10, 0, 0)), K(1.41, (-22, 0, 0), snap=True), K(1.6, (-24, 0, 0)),
                 K(2.0, (-16, 0, 0)), K(2.5, (4, 0, 14)), K(3.0, (8, 0, 18)), K(3.4, (10, 0, 20))],
        "Head": [K(0.0, (-8, 0, 0)), K(1.41, (-14, 0, 0), snap=True), K(1.6, (-16, 0, 0)),
                 K(2.5, (4, 0, 10)), K(3.4, (8, 0, 14))],
    },
    "ik": {
        "R": [K(0.0, {"t": (0.25, 0.5, 0.3), "pole": (0.8, 0.5, -0.2), "w": 0.9}),
              K(0.4, {"t": (0.2, 0.8, 0.28), "pole": (0.8, 0.5, -0.1), "w": 1.0}),
              K(0.8, {"t": (0.15, 1.0, 0.25), "pole": (0.8, 0.5, 0.0), "w": 1.0}, snap=True),
              K(1.0, {"t": (0.3, 0.6, 0.2), "pole": (0.8, 0.5, -0.2), "w": 1.0}, snap=True),
              K(1.41, {"t": (0.5, 0.7, 0.35), "pole": (0.9, 0.5, 0.1), "w": 1.0}, snap=True),
              K(1.7, {"t": (0.55, 0.75, 0.3), "pole": (0.9, 0.5, 0.1), "w": 1.0}),
              K(2.1, {"t": (0.5, 0.65, 0.1), "pole": (0.9, 0.5, 0.1), "w": 1.0}),
              K(2.5, {"t": (0.45, 0.55, 0.02), "pole": (0.9, 0.5, 0.1), "w": 1.0}),
              K(3.0, {"t": (0.45, 0.55, 0.02), "pole": (0.9, 0.5, 0.1), "w": 1.0}),
              K(3.4, {"t": (0.45, 0.55, 0.02), "pole": (0.9, 0.5, 0.1), "w": 1.0})],
        "L": [K(0.0, {"t": (-0.25, 0.4, 0.3), "pole": (-0.8, 0.5, -0.2), "w": 0.8}),
              K(0.6, {"t": (-0.2, 0.65, 0.28), "pole": (-0.8, 0.5, -0.1), "w": 0.9}),
              K(1.0, {"t": (-0.3, 0.5, 0.2), "pole": (-0.8, 0.5, -0.2), "w": 0.9}, snap=True),
              K(1.41, {"t": (-0.5, 0.6, 0.3), "pole": (-0.9, 0.5, 0.1), "w": 1.0}, snap=True),
              K(2.1, {"t": (-0.45, 0.55, 0.1), "pole": (-0.9, 0.5, 0.1), "w": 1.0}),
              K(2.5, {"t": (-0.45, 0.5, 0.02), "pole": (-0.9, 0.5, 0.1), "w": 1.0}),
              K(3.0, {"t": (-0.45, 0.5, 0.02), "pole": (-0.9, 0.5, 0.1), "w": 1.0}),
              K(3.4, {"t": (-0.45, 0.5, 0.02), "pole": (-0.9, 0.5, 0.1), "w": 1.0})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(0.8, "grab"), K(1.0, "flat"), K(1.6, "flat"),
              K(2.6, "relaxed"), K(3.4, "relaxed")],
        "L": [K(0.0, "grab"), K(1.0, "flat"), K(2.6, "relaxed"), K(3.4, "relaxed")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.9, (0, 0.1, 0.02)), K(1.0, (0, 0.02, -0.03), snap=True),
                       K(1.41, (0, 0.05, 0.02), snap=True), K(2.4, (0, 0.05, -0.02)),
                       K(3.4, (0, 0.05, -0.03))]},
}


# ===== S12：日兵甲踩住伤兵补刺
CH_S12_IJAYI_STAB = {
    "delta": {
        "Spine": [K(0.0, (5, 4, 0)), K(0.6, (-8, 6, 0)), K(1.0, (-12, 6, 0)),
                  K(1.2, (-12, 8, 0)), K(1.41, (-10, 6, 0), snap=True), K(1.7, (-10, 6, 0)),
                  K(2.0, (-8, 4, 0)), K(2.4, (-6, 0, 0)), K(3.0, (3, -6, 0)),
                  K(3.4, (6, -8, 0)), K(3.8, (2, -4, 0)), K(4.8, (3, 0, 0))],
        "Spine1": [K(0.0, (4, 3, 0)), K(1.41, (-8, 4, 0), snap=True), K(1.8, (-8, 4, 0)),
                   K(2.4, (-5, 0, 0)), K(4.8, (3, 0, 0))],
        "Neck": [K(0.0, (4, 8, 0)), K(1.0, (8, 10, 0)), K(1.41, (12, 8, 0), snap=True),
                 K(2.0, (10, 8, 0)), K(2.8, (4, 4, 0)), K(3.0, (2, -12, 0)),
                 K(3.15, (14, -14, 0), snap=True), K(3.5, (6, -10, 0)),
                 K(3.9, (-2, -6, 0)), K(4.8, (0, 0, 0))],
        "Head": [K(0.0, (2, 6, 0)), K(3.0, (0, -8, 0)), K(3.15, (8, -10, 0), snap=True),
                 K(4.8, (0, 0, 0))],
    },
    "gaze": {"head": [K(0.0, S12_STAB_POINT), K(2.6, S12_STAB_POINT),
                      K(3.0, (0.3, 0.6, 0.2)), K(3.6, (0.3, 0.6, 0.2)),
                      K(3.9, S12_STAB_POINT), K(4.8, (0.2, 1.5, 1.0))],
             "neckShare": 0.4, "limitsDeg": 60, "weight": 1.0},
    "ik": {
        "R": [K(0.0, {"t": (0.28, 0.35, 0.7), "pole": (0.8, 0.2, -0.5), "w": 0.7}),
              K(0.6, {"t": (0.25, 0.4, 0.95), "pole": (0.8, 0.3, -0.4), "w": 1.0}),
              K(1.0, {"t": (0.22, 0.42, 1.0), "pole": (0.8, 0.3, -0.3), "w": 1.0}),
              K(1.41, {"t": (0.28, 0.5, 0.55), "pole": (0.8, 0.5, -0.4), "w": 1.0}, snap=True),
              K(1.7, {"t": (0.28, 0.5, 0.52), "pole": (0.8, 0.5, -0.4), "w": 1.0}),
              K(1.9, {"t": (0.3, 0.5, 0.5), "pole": (0.8, 0.5, -0.4), "w": 1.0}, snap=True),
              K(2.1, {"t": (0.25, 0.45, 0.8), "pole": (0.8, 0.4, -0.4), "w": 1.0}),
              K(2.3, {"t": (0.26, 0.4, 0.95), "pole": (0.8, 0.3, -0.4), "w": 1.0}, snap=True),
              K(2.5, {"t": (0.3, 0.45, 0.9), "pole": (0.8, 0.4, -0.3), "w": 0.95}),
              K(2.65, {"t": (0.4, 0.5, 0.9), "pole": (0.8, 0.4, -0.3), "w": 0.95}, snap=True),
              K(3.0, {"t": (0.3, 0.4, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(4.0, {"t": (0.26, 0.4, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.9}),
              K(4.8, {"t": (0.26, 0.4, 0.85), "pole": (0.8, 0.3, -0.4), "w": 0.9})],
        "L": [K(0.0, {"t": (-0.1, 0.45, 0.85), "pole": (-0.8, 0.3, -0.4), "w": 0.7}),
              K(0.6, {"t": (-0.05, 0.55, 0.9), "pole": (-0.8, 0.4, -0.3), "w": 1.0}),
              K(1.0, {"t": (-0.02, 0.58, 0.88), "pole": (-0.8, 0.4, -0.2), "w": 1.0}),
              K(1.41, {"t": (0.05, 0.62, 0.5), "pole": (-0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(1.9, {"t": (0.08, 0.62, 0.48), "pole": (-0.8, 0.5, -0.3), "w": 1.0}, snap=True),
              K(2.3, {"t": (-0.02, 0.55, 0.85), "pole": (-0.8, 0.4, -0.3), "w": 1.0}, snap=True),
              K(3.0, {"t": (-0.05, 0.5, 0.85), "pole": (-0.8, 0.4, -0.3), "w": 0.9}),
              K(4.8, {"t": (-0.05, 0.5, 0.85), "pole": (-0.8, 0.4, -0.3), "w": 0.9})],
    },
    "fingers": {
        "R": [K(0.0, "grab"), K(4.8, "grab")],
        "L": [K(0.0, "grab"), K(4.8, "grab")],
    },
    "hips": {"shift": [K(0.0, (0, 0, 0)), K(0.6, (0, 0.15, -0.02)), K(0.9, (0, 0.2, -0.05)),
                       K(1.41, (0, 0.3, -0.18), snap=True), K(1.8, (0, 0.32, -0.2)),
                       K(2.1, (0, 0.25, -0.08)), K(2.4, (0, 0.18, -0.04)),
                       K(4.8, (0, 0.15, 0))]},
}


CLIP_SPECS = [
    {
        "name": "DongguaNudgePack", "base": "KneelingIdle_V1", "duration": 5.8, "loop": False,
        "ref": {"fbx": "Talking_V2", "weight": 0.3, "from": 0.0, "rate": 1.0},
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜推肩偷瞥努嘴藏短褂",
        "note": "v3：推肩两次、遭震傻了摊手、偷瞥洞口罗班长、努嘴指包平掌下摁、拇指朝后戳班长、双前臂搭膝（交互时保持姿势）",
        "channels": CH_DONGGUA_NUDGE,
        "posture": "kneel",
        "checks": {"contacts": [(0.5, "RightHand", SHOULDER_NEAR, 0.06), (0.85, "RightHand", SHOULDER_NEAR, 0.06)],
                   "gazeAt": [2.6], "snapWindows": [(4.2, 4.4), (4.7, 4.8), (5.35, 5.45)]},
    },
    {
        "name": "InterpreterInterrogateSlap", "base": "NeutralIdle_V1", "duration": 11.2, "loop": False,
        "ref": {"fbx": "StandingArguing_V1", "from": 0.0, "rate": 1.0,
                "weights": [(0.0, 0.0), (0.8, 0.0), (1.2, 0.35), (4.5, 0.35), (5.0, 0.0),
                            (8.6, 0.0), (9.0, 0.35), (11.1, 0.35), (11.2, 0.0)]},
        "category": "手势与说话", "hold": "空手", "label": "开场·汉奸翻译哈腰揪领抹血抽耳光",
        "note": "v3：哈腰→跨步双手揪领→拽摇审问→拍脸→被啐擦脸→反手耳光→哈腰告状摊手",
        "channels": CH_INTERP_SLAP,
        "posture": "stand",
        "checks": {"allowLean": [(0.0, 0.95, 60.0), (4.3, 5.3, 35.0), (7.5, 8.4, 45.0), (8.5, 11.2, 60.0)],
                   "allowHead": [(0.0, 4.3, (-45, 40))],
                   "snapWindows": [(2.55, 2.7), (2.9, 3.05), (3.25, 3.4), (4.9, 5.0), (5.15, 5.3), (5.45, 5.6), (5.75, 5.85), (8.25, 8.4)],
                   "contacts": [(0.75, "LeftHand", D_COLLAR_L, 0.06), (0.75, "RightHand", D_COLLAR_R, 0.06),
                                (3.5, "RightHand", (0.3, 0.85, 1.0), 0.06), (8.12, "RightHand", (0.4, 0.9, 1.08), 0.06)],
                   "gazeAt": [2.0]},
    },
    {
        "name": "DongguaSpitDefiant", "base": "KneelingIdle_V1", "duration": 11.6, "loop": False,
        "category": "受击", "hold": "空手", "label": "开场·冬瓜跪泥啐血挨抽硬顶瞪眼",
        "note": "v3：双手反绑握拳、被拽鞭甩、蓄力猛啐、骂点三次头前戳、挨耳光头猛甩、死瞪粗喘",
        "channels": CH_DONGGUA_SPIT,
        "posture": "kneel",
        "checks": {"allowLean": [(0.6, 2.4, 45.0), (4.3, 5.5, 50.0), (7.8, 8.6, 45.0)],
                   "allowKnee": [(0.3, 11.6)]},
    },

    # ===== 第二批 S1–S12（Spec_Phase2.md A/B 节）
    {
        "name": "YaowaCountShells", "base": "RifleKneelIdle_V1", "duration": 16.6, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·幺娃蹲壕数炮弹缩头护帽",
        "note": "v3：仰头数「七八九」食指点枪托、被何有田吼缩头、13.1 秒近炮护帽抖土拍土",
        "channels": CH_S01_YAOWA_COUNT,
        "posture": "squat",
        "checks": {"contacts": [(13.3, "LeftHand", {"rel": "Head", "off": (-0.1, 0.12, 0.06)}, 0.06)], "gazeAt": [8.21],
                   "allowLean": [(9.42, 14.6, 60.0), (15.1, 16.6, 60.0)],
                   "allowHead": [(9.42, 14.6, (-45, 40)), (14.6, 16.6, (-45, 40))],
                   "snapWindows": [(13.15, 13.3), (13.6, 14.3), (14.5, 14.6), (15.0, 15.3)]},
    },
    {
        "name": "HeNapGrumble", "base": "SittingDazed_V1", "duration": 16.6, "loop": False,
        "blend_relative_targets": True, "arm_step_deg": 24,
        "base_map": [(0.0, 0.0), (9.25, 1.5), (16.6, 2.15)],  # 保留落座呼吸，醒来和扣帽由上层手势带动
        "category": "坐", "hold": "空手", "label": "开场·何有田抱胸打盹扣帽嫌吵",
        "note": "v3：抱胸打盹→被吵醒反手扇+戳两下→捏帽檐盖眼→13.1 秒近炮一激灵再拉帽檐瘫回",
        "channels": CH_S02_HE_NAP,
        "posture": "sit",
        "checks": {"contacts": [(11.89, "RightHand", {"rel": "Head", "off": (0.12, 0.1, 0.08)}, 0.06), (15.0, "RightHand", {"rel": "Head", "off": (0.1, 0.1, 0.08)}, 0.06)],
                   "allowHead": [(0.0, 16.6, (-90, 40))],
                   "allowLean": [(0.0, 16.6, 30.0)],
                   "snapWindows": [(9.42, 11.15), (13.15, 13.3), (13.5, 14.4), (14.5, 16.6)]},
    },
    {
        "name": "LiuTossClips", "base": "KneelingIdle_V1", "duration": 8.8, "loop": False,
        "ref": {"fbx": "Talking_V1", "from": 0.0, "rate": 1.0,
                "weights": [(0.0, 0.0), (5.9, 0.0), (6.2, 0.3), (8.4, 0.3), (8.8, 0.0)]},
        "category": "手势与说话", "hold": "空手", "label": "开场·刘文财跪弹药箱抛两夹盖箱嫌少",
        "note": "v3：摸箱→抛顺子→抛冬瓜→平掌横切按箱盖→斜眼→拇指朝后 戳洞口→外甩→摸枪",
        "channels": CH_S03_LIU_TOSS,
        "posture": "sit",
        "checks": {"contacts": [(2.55, "RightHand", (0.15, 0.45, 0.5), 0.05)], "gazeAt": [6.5],
                   "allowHead": [(0.2, 0.5, (-45, 40))],
                   "snapWindows": [(2.25, 2.35), (6.9, 7.1), (7.25, 7.4), (7.75, 7.9), (8.15, 8.3)]},
    },
    {
        "name": "RunnerBreachReport", "base": "RifleIdle_V1", "duration": 4.6, "loop": False,
        "ref": {"fbx": "Yelling_V1", "from": 0.0, "rate": 1.0,
                "bones": ["Spine", "Spine1", "Spine2", "Neck", "Head",
                          "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand"],
                "weights": [(0.0, 0.4), (4.2, 0.4), (4.6, 0.0)]},
        "category": "手势与说话", "hold": "端枪", "label": "开场·通信兵冲进洞口嘶喊东头破了",
        "note": "v3：冲入刹住→冲罗嘶喊→指东×2→砸拳×2→扫指后沟→撑膝喘",
        "channels": CH_S04_RUNNER,
        "posture": "stand",
        "checks": {"snapWindows": [(0.7, 0.9), (1.2, 1.3), (1.7, 1.9), (2.25, 2.35), (2.8, 3.0), (3.15, 3.3), (3.45, 3.65), (3.8, 4.0), (4.15, 4.55)]},
    },
    {
        "name": "LuoCommandRetreat", "base": "RifleIdle_V1", "duration": 4.0, "loop": False,
        "ref": {"fbx": "Yelling_V1", "from": 0.0, "rate": 1.0,
                "weights": [(0.0, 0.0), (1.1, 0.0), (1.4, 0.3), (3.9, 0.3), (4.0, 0.0)]},
        "category": "手势与说话", "hold": "端枪", "label": "开场·罗班长洞口下令全往后沟撤",
        "note": "v3：砸拳骂→过头挥+扫指后沟×2→指顺子→甩臂指西定住→转头看幺娃",
        "channels": CH_S05_LUO_COMMAND,
        "posture": "stand",
        "checks": {"allowLean": [(0.0, 0.6, 45.0)],
                   "snapWindows": [(1.3, 1.5), (1.7, 1.9), (2.0, 2.1), (2.3, 2.5), (2.7, 2.9), (3.3, 3.5), (3.65, 3.8), (3.95, 4.05)]},
    },
    {
        "name": "YaowaVolunteer", "base": "RifleKneelToStand_V1", "duration": 1.4, "loop": False,
        "loop_base": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·幺娃抢着报名举手拍腿起跑",
        "note": "v3：蹲姿弹起→左手高举「我去！」→拍左大腿两下→前倾起跑",
        "channels": CH_S06_YAOWA_VOL,
        "posture": "stand",
        "checks": {"allowLean": [(1.2, 1.4, 50.0)],
                   "contacts": [(0.9, "LeftHand", {"rel": "LeftUpLeg", "off": (-0.15, 0.05, 0.0)}, 0.06), (1.2, "LeftHand", {"rel": "LeftUpLeg", "off": (-0.15, 0.08, 0.0)}, 0.06)],
                   "snapWindows": [(0.4, 0.55), (0.85, 1.25), (1.3, 1.4)]},
    },
    {
        "name": "LuoShoveBeckon", "base": "RifleIdle_V1", "duration": 2.9, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·罗班长推幺娃出洞回头吼人",
        "note": "v3：推幺娃背→甩手轰走→根键转回指顺子冬瓜→大幅招两下→转身走",
        "channels": CH_S07_LUO_SHOVE,
        "posture": "stand",
        "checks": {"contacts": [(0.15, "LeftHand", S7_YAOWA_BACK, 0.06)]},
    },
    {
        "name": "DongguaWhisper", "base": "KneelingIdle_V1", "duration": 19.0, "loop": False,
        "ref": {"fbx": "Talking_V2", "from": 0.0, "rate": 1.0,
                "weights": [(0.0, 0.0), (0.7, 0.25), (4.6, 0.25), (5.0, 0.0),
                            (7.9, 0.0), (8.2, 0.25), (14.7, 0.25), (15.0, 0.0),
                            (19.0, 0.0)]},
        "category": "手势与说话", "hold": "空手", "label": "开场·冬瓜贴顺子攥臂密谋逃四川",
        "note": "v3：瞟洞口→攥顺子前臂→画圈比「乱」「溜」→松手→攥拳/摆手/被捆外推/捶胸/摊手/船滑/拍肩→起身",
        "channels": CH_S08_DONGGUA_WHISPER,
        "posture": "kneel",
        "checks": {"allowLean": [(18.0, 19.0, 50.0)],
                   "allowKnee": [(15.0, 19.0), (0.0, 1.0)],
                   "contacts": [(1.0, "RightHand", S8_PLAYER_FOREARM_W, 0.08), (2.5, "RightHand", S8_PLAYER_FOREARM_W, 0.10),
                                (15.8, "RightHand", S8_PLAYER_CHEST_FRONT, 0.08)],
                   "snapWindows": [(0.85, 4.5), (16.0, 19.0)],
                   "gazeAt": [0.4, 17.8]},
    },
    {
        "name": "DongguaDiveBlast", "base": "CrouchToProne_V1", "duration": 3.1, "loop": False,
        "loop_base": False,
        "base_map": [(0.0, 0.0), (2.3, 0.0), (3.1, None)],  # 蹲姿保持到 2.3 s，扑地段压进 2.3–3.1 s
        "category": "受击", "hold": "端枪", "label": "开场·冬瓜洞口催促听啸抱头扑地",
        "note": "v3：回身招手×2→指天急喊→听啸僵住→转身抱头前扑着地（底 CrouchToProne 压进后 0.7 s）",
        "channels": CH_S09_DONGGUA_DIVE,
        "posture": "crouch",
        "checks": {"allowLean": [(0.0, 3.1, 95.0)], "allowHead": [(1.7, 3.1, (-75, 40))],
                   "allowHeadYaw": [(0.0, 3.1, 90.0)], "postureAt": [(2.4, 3.1, "prone")],
                   "snapWindows": [(0.85, 0.95), (1.25, 1.35), (1.5, 1.6), (1.95, 2.05), (2.2, 2.3), (2.45, 3.1)]},
    },
    {
        "name": "IjaBingSignalClear", "base": "RifleIdle_V1", "duration": 1.3, "loop": False,
        "category": "手势与说话", "hold": "端枪", "label": "开场·日兵丙投弹后挥臂喊清了",
        "note": "v3：左臂高举平掌向后一摆、头扭回后方喊",
        "channels": CH_S10_IJABING_SIGNAL,
        "posture": "stand",
        "checks": {"allowHeadYaw": [(0.4, 1.3, 90.0)], "snapWindows": [(0.5, 0.85), (1.0, 1.15)]},
    },
    {
        "name": "WoundedNraBayoneted", "base": "Crawling_V1", "duration": 3.4, "loop": False,
        "loop_base": False,
        "category": "受击", "hold": "空手", "label": "开场·国军伤兵爬泥挣扎被踩捅抽搐",
        "note": "v3：往前爬右手够→被踩压平→反弓抽搐衰减→软下头歪不动",
        "channels": CH_S11_WOUNDED,
        "posture": "prone",
    },
    {
        "name": "IjaYiKillWounded", "base": "BayonetStab_V1", "duration": 4.8, "loop": False,
        "loop_base": False,
        "category": "刺刀专项", "hold": "端枪", "label": "开场·日兵甲踩背补刺甩血啐尸",
        "note": "v3：踩上伤兵背→提枪刺刀朝下→下扎压住一拧→蹬背拔出→甩血→扭头啐→收枪",
        "channels": CH_S12_IJAYI_STAB,
        "posture": "stand",
        "checks": {"allowLean": [(0.5, 2.4, 40.0)], "allowHead": [(0.9, 2.4, (-48, 40))],
                   "contacts": [(1.45, "RightHand", (0.26, 0.52, 0.7), 0.06)], "snapWindows": [(1.55, 1.65)]},
    },
    # ===== C：审问场前段 =====
    {
        "name": "OfficerOrderInterrogate", "base": "Idle_V1", "duration": 3.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·军官背手令审问两指挑冬瓜",
        "note": "v3：左手按左胯（刀鞘位）→看翻译→右手两指挑冬瓜→右手背回腰后，转头慢扫沟",
        "channels": CH_S13_OFFICER_ORDER,
        "posture": "stand",
        "checks": {"snapWindows": [(0.7, 1.0), (1.35, 3.6)]},
    },
    {
        "name": "OfficerHandsBehindIdle", "base": "Idle_V1", "duration": 4.0, "loop": True,
        "category": "站立待机", "hold": "空手", "label": "开场·军官背手待机微转（审问场循环）",
        "note": "v3：左手按左胯、右手背腰后握左腕附近，身体微摆头小转，首尾无缝",
        "channels": CH_S14_OFFICER_IDLE,
        "posture": "stand",
    },
    {
        "name": "OfficerOrderStab", "base": "Idle_V1", "duration": 3.0, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·军官看表转身招新兵指冬瓜",
        "note": "v3：低头看左腕表→猛扭头看丁、右手招手×2→甩指向冬瓜定住",
        "channels": CH_S15_OFFICER_STAB,
        "posture": "stand",
        "checks": {"snapWindows": [(0.05, 0.15), (0.45, 0.6), (0.95, 1.1), (1.35, 1.5), (1.8, 1.95), (2.9, 3.0)]},
    },
    {
        "name": "IjaYiJeer", "base": "RifleIdle_V1", "duration": 3.4, "loop": False,
        "ref": {"fbx": "Talking_V2", "from": 0.0, "rate": 1.0,
                "weights": [(0.0, 0.15), (0.4, 0.3), (1.6, 0.3), (2.0, 0.15), (3.4, 0.0)]},
        "category": "手势与说话", "hold": "端枪", "label": "开场·老兵乙嗤笑歪头拿枪送新兵",
        "note": "v3：歪头笑看丁→枪往前送两下→转看冬瓜→偏头看军官",
        "channels": CH_S16_IJAYI_JEER,
        "posture": "stand",
        "checks": {"snapWindows": [(0.55, 0.65), (0.85, 0.95), (1.25, 1.35)]},
    },
    {
        "name": "OfficerSlapRecruit", "base": "Idle_V1", "duration": 5.7, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·军官反手爆抽钢盔揪领贴脸吼推回",
        "note": "v3：反手横甩抽钢盔→左手揪领拽近贴脸爆喝→右手戳骂×2→双手推回指冬瓜",
        "channels": CH_S17_OFFICER_SLAP,
        "posture": "stand",
        "checks": {"contacts": [(0.8, "RightHand", (0.34, -0.25, 1.25), 0.12),
                               (1.05, "LeftHand", (0.28, -0.22, 1.05), 0.26)],
                   "allowHeadYaw": [(4.9, 5.4, 80.0)],
                   "snapWindows": [(0.75, 0.85), (0.95, 1.1), (1.45, 1.55), (1.8, 1.95), (2.3, 2.45), (2.9, 3.0), (4.4, 4.55), (4.9, 5.05), (5.15, 5.3), (5.55, 5.65)]},
    },
    {
        "name": "OfficerBarkBelly", "base": "Idle_V1", "duration": 2.0, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·军官压掌砸腹位指冬瓜肚子",
        "note": "v3：平掌虚按→砸向腹位→指冬瓜肚皮定住（交互时保持）",
        "channels": CH_S18_OFFICER_BARK,
        "posture": "stand",
        "checks": {"allowHeadYaw": [(0.0, 2.0, 80.0)],
                   "snapWindows": [(0.35, 0.5), (1.55, 1.65), (1.9, 2.0)]},
    },
    {
        "name": "RecruitTremble", "base": "RifleIdle_V1", "duration": 7.8, "loop": False,
        "category": "站立待机", "hold": "端枪", "label": "开场·新兵丁发抖被抽被揪领被推上前",
        "note": "v3：全程小颤端枪→被抽钢盔偏头→被揪领随拽前倾→被推踉跄端枪挪向冬瓜",
        "channels": CH_S19_DING_TREMBLE,
        "posture": "stand",
        "checks": {"allowHeadYaw": [(0.0, 7.8, 80.0)],
                   "snapWindows": [(3.25, 3.4), (7.15, 7.35)]},
    },
    {
        "name": "RecruitDoubleStab", "base": "RifleIdle_V1", "duration": 7.2, "loop": False,
        "category": "刺刀专项", "hold": "端枪", "label": "开场·新兵丁闭眼乱冲两刺扎肩扎腹",
        "note": "v3：弓身前冲扎冬瓜左肩→退回→收枪再看军官点头→再冲扎腹→退发抖",
        "channels": CH_S20_DING_STAB,
        "posture": "stand",
        "checks": {"allowLean": [(0.4, 1.5, 45.0), (3.6, 4.4, 45.0)], "allowHead": [(0.5, 1.0, (-48, 40)), (3.7, 4.7, (-48, 40))],
                   "allowHeadYaw": [(2.2, 3.2, 80.0), (6.4, 7.2, 80.0)],
                   "contacts": [(0.67, "RightHand", S20_SHOULDER_L, 0.24)],
                   "snapWindows": [(0.6, 0.72), (2.0, 2.15), (3.7, 3.85), (4.8, 4.95), (6.6, 6.9)]},
    },
    {
        "name": "DongguaStabbedCollapse", "base": "KneelingIdle_V1", "duration": 6.0, "loop": False,
        "category": "受击", "hold": "空手", "label": "开场·冬瓜挨两刀痛苦喘息塌进泥侧躺",
        "note": "v3：反绑跪→左肩捅后仰→腹刀对折→侧瘫倒地仰面喘气（末帧侧躺 clipHold）",
        "channels": CH_S21_DONGGUA_COLLAPSE,
        "posture": "kneel",
        "checks": {"allowLean": [(0.3, 6.0, 95.0)], "allowHead": [(0.3, 6.0, (-75, 50))],
                   "allowHeadYaw": [(0.0, 6.0, 90.0)], "allowKnee": [(4.9, 6.0)],
                   "postureAt": [(4.9, 6.0, "prone")],
                   "snapWindows": [(0.6, 0.72), (2.2, 2.35), (3.7, 3.85), (5.0, 5.9)]},
    },
    {
        "name": "DongguaCaptiveKneelIdle", "base": "KneelingIdle_V1", "duration": 4.0, "loop": True,
        "category": "蹲与跪", "hold": "空手", "label": "开场·冬瓜反绑跪姿喘息待机（循环）",
        "note": "v3：双手反绑腰后，重喘起伏，倔头偶尔一瞟，首尾无缝",
        "channels": CH_S22_DONGGUA_CAPTIVE,
        "posture": "kneel",
    },
    {
        "name": "IjaYiFindSlapPlayer", "base": "RifleKneelIdle_V1", "duration": 4.0, "loop": False,
        "category": "受击", "hold": "端枪", "label": "开场·老兵乙踩手揪领反手扇顺子挂枪收脚",
        "note": "v3：踩住顺子右手→弯腰揪领口拉近→反手耳光→扭头骂→放手直身收脚",
        "channels": CH_S23_IJAYI_SLAP,
        "posture": "kneel",
        "checks": {"contacts": [(1.2, "LeftHand", S23_PLAYER_COLLAR, 0.08),
                               (1.65, "RightHand", S23_PLAYER_FACE, 0.12)],
                   "allowLean": [(0.25, 0.45, 40.0), (0.4, 2.1, 55.0), (2.1, 3.7, 30.0)],
                   "allowHead": [(0.5, 1.6, (-55, 40))], "allowHeadYaw": [(0.9, 1.7, 80.0), (2.2, 3.7, 85.0)],
                   "snapWindows": [(0.25, 0.35), (0.55, 0.65), (0.8, 0.9), (1.15, 1.25), (1.6, 1.7), (1.75, 1.95), (2.1, 2.2), (3.65, 3.75), (3.9, 4.0)]},
    },
    {
        "name": "InterpreterEagerOffer", "base": "Idle_V1", "duration": 1.6, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·翻译凑前平掌指刀锋被打断赔笑退回",
        "note": "v3：凑前半步摊右手平掌往刀锋比划→军官挥手打断→慌忙收回赔笑哈腰退开",
        "channels": CH_S24_INTERP_EAGER,
        "posture": "stand",
        "checks": {"allowLean": [(0.2, 0.9, 45.0)], "allowHead": [(0.0, 0.2, (-45, 40)), (0.85, 0.95, (-45, 40))],
                   "snapWindows": [(0.85, 0.95)]},
    },
    {
        "name": "OfficerWipePoint", "base": "Idle_V1", "duration": 7.07, "loop": False,
        "ref": {"fbx": "StandingReactLargeFromLeft_V1", "from": -4.0, "rate": 1.0,
                "weights": [(0.0, 0.0), (4.0, 0.0), (4.15, 0.55), (6.0, 0.35), (7.07, 0.3)]},
        "category": "手势与说话", "hold": "空手", "label": "开场·军官挥手打断擦指冷指顺子挨爆踉跄",
        "note": "v3：平掌向翻译挥→掏手帕擦右手指×2→丢→直指顺子定住→近爆两度歪斜→左手抓左臂稳住",
        "channels": CH_S25_OFFICER_WIPE,
        "posture": "stand",
        "checks": {"allowLean": [(4.0, 6.5, 50.0)], "allowHead": [(4.0, 7.07, (-48, 40))],
                   "allowHeadYaw": [(0.0, 0.95, 80.0)],
                   "snapWindows": [(0.1, 0.25), (0.5, 0.6), (0.75, 0.85), (2.05, 2.15), (2.3, 2.45), (2.6, 2.7), (2.85, 2.95), (3.15, 3.35), (3.45, 3.65), (4.0, 4.15), (4.3, 4.45), (4.65, 4.75), (6.75, 6.9)]},
    },
    {
        "name": "LuoDadaoSlash", "base": "GreatSwordIdle_V1", "duration": 3.2, "loop": False,
        "loop_base": False,
        "category": "近战", "hold": "拿着别的", "label": "开场·罗班长大刀劈老兵乙高举定住",
        "note": "v3：站定呼吸→全力下劈劈进胸膛→拔刀+二次举高→收了再举呼应 02g 起手",
        "channels": CH_S26_LUO_SLASH,
        "posture": "stand",
        "checks": {"allowLean": [(0.25, 0.85, 50.0)],
                   "contacts": [(0.35, "RightHand", S26_IJAYI_CHEST, 0.24)],
                   "snapWindows": [(0.3, 0.4), (0.55, 0.7), (0.85, 1.0), (1.35, 1.5), (1.65, 1.75), (1.85, 2.0), (2.15, 3.2)]},
    },
    {
        "name": "HeLiftBeamTossDadao", "base": "PickingUpObject_V1", "duration": 3.7, "loop": False,
        "category": "手势与说话", "hold": "空手", "label": "开场·何有田掀塌木抽大刀甩给顺子",
        "note": "v3：蹲姿双手抠进塌木下沿→起身掀掀翻→右手抓刀柄抽出连鞘甩给顺子→大喊眼神接住",
        "channels": CH_S27_HE_BEAM,
        "posture": "crouch",
        "checks": {"allowLean": [(0.0, 1.2, 55.0), (1.8, 2.3, 30.0)], "allowHead": [(0.0, 1.2, (-48, 40))],
                   "allowHeadYaw": [(1.5, 3.7, 85.0)],
                   "snapWindows": [(1.5, 1.6), (1.9, 2.25), (2.3, 2.4), (3.15, 3.25), (3.35, 3.5)]},
    },
    {
        "name": "OfficerWoundedLunge", "base": "GreatSwordIdle_V1", "duration": 2.6, "loop": False,
        "category": "近战", "hold": "拿着别的", "label": "开场·军官负伤捂臂踉跄前扑高劈（02g）",
        "note": "v3：左手死捂左上臂伤→踉跄前扑刀举过头→全力下劈刀砸半空收回，满身血手抖",
        "channels": CH_S28_OFFICER_LUNGE,
        "posture": "stand",
        "checks": {"allowLean": [(0.0, 2.6, 55.0)], "allowHead": [(0.0, 2.6, (-48, 40))],
                   "snapWindows": [(0.3, 0.55), (0.7, 0.85), (0.95, 1.15), (1.25, 1.4), (1.55, 1.65), (1.8, 1.9), (2.05, 2.15), (2.35, 2.5)]},
    },
    {
        "name": "OfficerChoppedDeath", "base": "FallingBackDeath_V1", "duration": 2.6, "loop": False,
        "category": "死亡", "hold": "空手", "label": "开场·军官挨大刀后仰翻倒仰面静止（02g）",
        "note": "v3：劈中后仰甩头连退→后仰翻倒→仰躺松手静止（末帧躺平 clipHold）",
        "channels": CH_S29_OFFICER_DEATH,
        "posture": "stand",
        "checks": {"allowLean": [(0.0, 2.6, 95.0)], "allowHead": [(0.0, 2.6, (-80, 80))],
                   "allowHeadYaw": [(0.0, 2.6, 180.0)], "allowKnee": [(0.3, 2.6)],
                   "postureAt": [(0.35, 2.6, "prone")], "snapWindows": [(0.0, 0.1), (0.4, 0.6), (0.9, 1.0), (2.5, 2.6)]},
    },
]


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    only = None
    if "--only" in argv:
        i = argv.index("--only")
        names = []
        for a in argv[i + 1:]:
            if a.startswith("--"):
                break
            names.extend(a.split(","))
        only = {n.strip() for n in names if n.strip()}
    chan_filter = None
    if "--chan" in argv:
        i = argv.index("--chan")
        chan_filter = set()
        for a in argv[i + 1:]:
            if a.startswith("--"):
                break
            chan_filter.update(a.split(","))
        chan_filter.discard("")
    specs = [s for s in CLIP_SPECS if only is None or s["name"] in only]
    if chan_filter is not None:
        import copy
        specs = [dict(s, channels={k: v for k, v in copy.deepcopy(s.get("channels", {})).items()
                                   if k in chan_filter}) for s in specs]
    if "--noref" in argv:
        specs = [dict(s, ref=None) for s in specs]
    if only is not None:
        missing = only - {s["name"] for s in specs}
        if missing:
            raise SystemExit(f"--only 未匹配片段: {sorted(missing)}")
    results = []
    for spec in specs:
        results.append(apply_and_export(spec))
    os.makedirs(os.path.dirname(REPORT_PATH), exist_ok=True)
    with open(REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump({"schema": "tengxian-opening-clips-bake/3", "count": len(results), "clips": results}, f, ensure_ascii=False, indent=2)
    print(f"[OpeningBake v3] ALL {len(results)} CLIPS BAKED -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
