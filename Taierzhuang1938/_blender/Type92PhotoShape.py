"""Photo-matched exterior artwork. Shapes are closed presentation meshes."""
import math

import bmesh
from mathutils import Vector

from TzmCore import Box, Transform

PHOTO_SCALE = 1.099 / 570
REAR_SOLE_LIFT = .0025


def Along(pixel):
    # Match separation in the side photograph to the game envelope.
    return .198 - (pixel - 50) * PHOTO_SCALE


def Up(pixel):
    return .035 + (70 - pixel) * PHOTO_SCALE


def PhotographPosition(point):
    return 50 + (.198 - point.z) / PHOTO_SCALE, 70 + (.035 - point.y) / PHOTO_SCALE


def AddBox(exterior, name, surface, width, top, bottom, fore, aft, edge, x=0, *, refine=None):
    depth = abs(aft - fore)
    height = top - bottom
    rounding = min(edge, min(width, height, depth) * .24)
    part = Box(width, height, depth, bevel=rounding, segments=3 if rounding > .0033 else 2)
    Transform(part, x=x, y=(top + bottom) * .5, z=(aft + fore) * .5)
    part.verts.index_update()
    points = [v.co.copy() for v in part.verts]
    if refine is not None:
        for point in points:
            refine(point)
    result = exterior.Mesh(name, "body", surface, points,
                           [tuple(v.index for v in face.verts) for face in part.faces])
    part.free()
    return result


def PhotoBox(exterior, name, surface, left, right, top, bottom, width, edge, x=0, *, refine=None):
    return AddBox(exterior, name, surface, width, Up(top), Up(bottom),
                  Along(right), Along(left), edge, x, refine=refine)


def AddRoundCastingRecess(points, faces, face):
    corners = [points[index] for index in face]
    center = sum(corners, Vector((0, 0, 0))) / 4
    normal = ((corners[1] - corners[0]).cross(corners[3] - corners[0])
              + (corners[3] - corners[2]).cross(corners[1] - corners[2])).normalized()
    # Keep the metal around the lip on the same plane as the cast flank.
    corners = [point - normal * (point - center).dot(normal) for point in corners]
    for index, point in zip(face, corners, strict=True):
        points[index] = point
    across = ((corners[1] - corners[0]).length + (corners[2] - corners[3]).length) * .5
    vertical = ((corners[3] - corners[0]).length + (corners[2] - corners[1]).length) * .5
    radius = .0053
    steps = 4
    count = 4 * steps
    rim = []
    for index in range(count):
        angle = math.tau * index / count - math.pi * .75
        u = .55 + radius * math.cos(angle) / across
        v = .38 + radius * math.sin(angle) / vertical
        rim.append(corners[0].lerp(corners[1], u).lerp(corners[3].lerp(corners[2], u), v))
    lip = len(points)
    points.extend(rim)
    points.extend(point - normal * .0045 for point in rim)
    for edge, corner in enumerate(face):
        following = (edge + 1) % 4
        arc = tuple(lip + k % count for k in range((edge + 1) * steps, edge * steps - 1, -1))
        faces.append((corner, face[following], *arc))
    for index in range(count):
        nextIndex = (index + 1) % count
        faces.append((lip + index, lip + nextIndex, lip + count + nextIndex, lip + count + index))
    faces.append(tuple(range(lip + count, lip + 2 * count)))


def AddRings(exterior, name, surface, rings, *, caps=True, recessedFace=None, roundRecesses=()):
    count = len(rings[0])
    points = [vertex for ring in rings for vertex in ring]
    faces = []
    for n in range(len(rings) - 1):
        for i in range(count):
            j = (i + 1) % count
            a, b = n * count, (n + 1) * count
            face = (a + i, a + j, b + j, b + i)
            if (n, i) in roundRecesses:
                AddRoundCastingRecess(points, faces, face)
            elif recessedFace is not None and (n, i) == recessedFace:
                vertices = [points[index] for index in face]
                center = sum(vertices, Vector((0, 0, 0))) / 4
                mouth = [center.lerp(vertex, .76) for vertex in vertices]
                lip = len(points)
                points.extend(mouth)
                points.extend(vertex + Vector((0, 0, -.009)) for vertex in mouth)
                for edge, corner in enumerate(face):
                    following = (edge + 1) % 4
                    faces.append((corner, face[following], lip + following, lip + edge))
                    faces.append((lip + edge, lip + following, lip + 4 + following, lip + 4 + edge))
                faces.append(tuple(range(lip + 4, lip + 8)))
            else:
                faces.append(face)
    if caps:
        faces.append(tuple(range(count - 1, -1, -1)))
        faces.append(tuple((len(rings) - 1) * count + i for i in range(count)))
    return exterior.Mesh(name, "body", surface, points, faces)


def RoundedRectangle(halfWidth, bottom, top, radius, z):
    radius = min(radius, halfWidth, (top - bottom) * .5)
    centers = ((halfWidth - radius, top - radius), (-halfWidth + radius, top - radius),
               (-halfWidth + radius, bottom + radius), (halfWidth - radius, bottom + radius))
    return [Vector((x + radius * math.cos((corner + i / 5) * math.pi / 2),
                    y + radius * math.sin((corner + i / 5) * math.pi / 2), z))
            for corner, (x, y) in enumerate(centers) for i in range(6)]


def Housing(exterior, name, surface, stations, *, refine=None, roofInset=None):
    """A visible, capped casting with continuous corner reflections."""
    rings = []
    for pixel, top, bottom, width, rounding in reversed(stations):
        roof = Up(top)
        z = Along(pixel)
        ring = RoundedRectangle(width, Up(bottom), roof, rounding, z)
        if roofInset is not None:
            span = ring[5].x
            depth = roofInset(pixel)
            ring[6:6] = [Vector((fraction * span, roof - dip, z))
                         for fraction, dip in ((.79, 0), (.67, depth), (-.67, depth), (-.79, 0))]
        rings.append(ring)
    if refine is not None:
        for ring in rings:
            for point in ring:
                refine(point)
    return AddRings(exterior, name, surface, rings)


def AlongAxis(exterior, name, surface, start, end, profile, *, sides=22, flatten=1, roll=0,
              upperSweep=None, sectionAdjustments=None, recessDepths=None):
    start, end = Vector(start), Vector(end)
    axis = (end - start).normalized()
    wide = axis.cross(Vector((0, 1, 0)))
    if wide.length_squared < .001:
        wide = axis.cross(Vector((1, 0, 0)))
    wide.normalize()
    tall = axis.cross(wide)
    if roll:
        cosine, sine = math.cos(roll), math.sin(roll)
        wide, tall = cosine * wide + sine * tall, cosine * tall - sine * wide
    rings = []
    for index, (fraction, radius) in enumerate(profile):
        center = start.lerp(end, fraction)
        if upperSweep is not None:
            sweepStart, shift, scale = upperSweep
            weight = max(0, (fraction - sweepStart) / (1 - sweepStart))
            center += weight * Vector(shift)
            radius *= 1 + weight * (scale - 1)
        ringSide, ringUp = wide, tall
        if sectionAdjustments is not None:
            offsetX, offsetY, offsetZ, width, height, *shear = sectionAdjustments[index]
            center += Vector((offsetX, offsetY, offsetZ))
            ringSide = wide * width
            ringUp = tall * height
            if shear:
                widthAcross, heightAcross = shear
                ringSide += tall * widthAcross
                ringUp += wide * heightAcross
        rings.append([center + radius * (math.cos(math.tau * i / sides) * ringSide
                      + math.sin(math.tau * i / sides) * ringUp * flatten) for i in range(sides)])
    if recessDepths is not None:
        # Shallow closed backs give each visible steel rim an interior in close shots.
        def Inset(ring, inward):
            center = sum(ring, Vector((0, 0, 0))) / len(ring)
            mouth = [center.lerp(point, .83) for point in ring]
            back = [center.lerp(point, .68) + inward for point in ring]
            return mouth, back

        startDepth, endDepth = recessDepths
        if startDepth is not None:
            mouth, back = Inset(rings[0], axis * startDepth)
            rings[:0] = [back, mouth]
        if endDepth is not None:
            mouth, back = Inset(rings[-1], -axis * endDepth)
            rings.extend((mouth, back))
    return AddRings(exterior, name, surface, rings)


def Shaft(exterior, name, surface, start, end, radius, sides=24, *, tipAdjustment=None):
    profile = ((0, radius * .80), (.10, radius), (.90, radius), (1, radius * .80))
    adjustment = None
    if tipAdjustment is not None:
        offsetY, offsetZ, taper = tipAdjustment
        adjustment = []
        for fraction, _ in profile:
            weight = fraction ** 1.5
            scale = 1 + taper * weight
            adjustment.append((0, offsetY * weight, offsetZ * weight, scale, scale))
    return AlongAxis(exterior, name, surface, start, end, profile, sides=sides, sectionAdjustments=adjustment)


def CircularPhoto(exterior, name, surface, stations, *, center=70, sides=28):
    return exterior.Profile(name, "body", surface,
                            [(Along(pixel), height * (1.099 / 570)) for pixel, height in reversed(stations)],
                            sides=sides, y=Up(center))


def ThinSidePlate(exterior, name, surface, outline, x, thickness, *, xSlope=0, anchorY=0, edgeBevel=0):
    # Keep the ornament solid behind its perimeter.
    winding = sum(y * nextZ - z * nextY for (y,z), (nextY,nextZ)
                  in zip(outline, outline[1:] + outline[:1]))
    if winding < 0:
        outline = tuple(reversed(outline))
    points = [Vector((side + xSlope * (y - anchorY), y, z))
              for side in (x - thickness * .5, x + thickness * .5) for y, z in outline]
    count = len(outline)
    faces = [tuple(range(count - 1, -1, -1)), tuple(i + count for i in range(count))]
    for i in range(count):
        j = (i + 1) % count
        faces.append((i, j, j + count, i + count))
    obj = exterior.Mesh(name, "body", surface, points, faces, edgeBevel=edgeBevel)
    return obj


def PhotographedSideRelief(exterior, name, surface, outline, back, face):
    """Shallow, closed relief on the photographed side of the game shell."""
    winding = sum(u * nextV - v * nextU for (u, v), (nextU, nextV)
                  in zip(outline, outline[1:] + outline[:1]))
    outward = math.copysign(1, face - back)
    if winding * outward > 0:
        outline = outline[::-1]
    centerU = sum(u for u, _ in outline) / len(outline)
    centerV = sum(v for _, v in outline) / len(outline)
    rings = [
        [Vector((depth, Up(centerV + (v - centerV) * scale),
                 Along(centerU + (u - centerU) * scale))) for u, v in outline]
        for depth, scale in ((back, 1), (face - outward * .0011, 1), (face, .975))
    ]
    AddRings(exterior, name, surface, rings)


def PhotographedSideRibbon(exterior, name, surface, stations, back, face):
    outline = tuple((u, top) for u, top, _ in stations)
    outline += tuple((u, bottom) for u, _, bottom in reversed(stations))
    PhotographedSideRelief(exterior, name, surface, outline, back, face)


def RebuildPhotographedReceiverRelief(exterior):
    # The seams at the receiver heel curl and change height where they meet the bridge.
    ribs = (
        ((68.1,56.4,60.3),(74.2,56.15,60.0),(101,56.3,60.1),(128,56.6,60.2),
         (135.7,56.7,60.8),(139.4,57.6,61.7),(146,57.4,61.5),(153.3,58.1,61.7)),
        ((68.8,66.8,69.8),(76.4,65.6,68.1),(106,65.5,68.4),(132,65.1,67.5),
         (138.3,64.2,67.8),(145.7,64.5,67.9),(154.2,64.6,68.6)),
        ((68.4,78.7,81.8),(76,77.7,80.0),(107,77.0,80.1),(132.8,77.1,80.2),
         (138.2,78.2,82.6),(144.5,77.0,80.4),(153.3,77.0,80.3)),
        ((68.4,89.7,92.3),(77.2,89.3,92.5),(96,87.7,91.3),(111,88.2,91.9),
         (132,87.1,90.8),(139,88.1,92.1),(147.3,88.6,92.8),(153.7,89.4,92.7)),
    )
    for index, stations in enumerate(ribs):
        PhotographedSideRibbon(exterior, f"FarLongExteriorBead{index}", "RailSteel", stations, .034, .0439)
    PhotographedSideRelief(exterior, "FarVerticalBridge", "ContactSteel", (
        (151.2,53.7),(158.4,53.9),(160.1,58.4),(159.2,70.3),(158.3,78.3),
        (159.6,89.1),(157.9,98.9),(151.7,99.9),(150.4,93.2),(151.0,79.6),
        (149.7,70.0),(150.5,57.8),
    ), .035, .0464)

    # Trace the outer cheek and the two shallow, irregular ledges visible in the side photograph.
    # The darkest area is a backed surface on the game exterior.
    PhotographedSideRelief(exterior, "FarExteriorCheek", "ReceiverSteel", (
        (164.6,60.1),(167.8,55.3),(176.3,53.8),(207.8,52.9),(217.8,53.7),
        (223.5,56.0),(225.1,60.3),(226.7,66.8),(226.3,75.1),(227,82.7),
        (224.1,88.0),(218,90.3),(180,90.1),(171.4,87.0),(166.8,82.5),
        (164.8,74.3),(164.4,67.5),
    ), .034, .05085)
    PhotographedSideRibbon(exterior, "FarInsetUpperLip", "RailSteel", (
        (174.8,65.9,69.9),(180.7,65.1,69.4),(187.5,64.8,70.0),
        (199.0,65.1,69.2),(210.5,65.2,69.0),(219.7,66.2,70.4),(223.8,67.1,70.2),
    ), .045, .0536)
    PhotographedSideRibbon(exterior, "FarInsetLowerLip", "ContactSteel", (
        (174.5,81.4,85.1),(180.4,80.8,85.6),(188.3,79.6,86.7),
        (198.4,81.0,85.1),(205.7,80.0,85.7),(212.0,79.4,86.4),
        (219.5,80.6,86.1),(225.1,82.0,85.3),
    ), .0446, .0531)
    PhotographedSideRelief(exterior, "FarInsetShadow", "RecessSteel", (
        (184.7,77.1),(186.7,74.4),(189.9,73.6),(191.6,74.8),(192.4,76.7),
        (197.2,77.3),(198.1,73.6),(202.2,72.5),(207.7,72.5),(211.4,73.8),
        (212.6,75.4),(212.2,78.1),(208.2,79.5),(202.7,79.8),(198.4,79.2),
        (192.7,79.9),(187.4,79.8),(184.8,79.1),
    ), .0458, .05145)


def RebuildArchiveNearReceiverRelief(exterior):
    # AWM 026540 shows a stepped top ledge, a short shelf below the front
    # shoulder and a long lower ledge. The profile is rectified to the game shell.
    PhotographedSideRelief(exterior, "NearUpperCastingLedge", "RailSteel", (
        (153.3,57.1),(145.9,55.2),(130.2,56.0),(116.5,56.8),(110.1,57.9),
        (109.1,56.8),(107.7,58.9),(108.2,61.8),(96.7,63.1),(87.4,62.6),
        (77.9,63.2),(68.6,63.8),(67.5,66.3),(68.7,69.8),(76.0,69.1),
        (86.8,69.2),(95.5,68.2),(106.7,67.7),(111.5,67.3),(114.5,64.6),
        (126.8,64.2),(140.6,64.3),(152.2,63.2),
    ), -.033, -.0472)
    PhotographedSideRelief(exterior, "NearShoulderShelf", "RailSteel", (
        (151.7,70.0),(145.4,70.6),(138.6,71.7),(137.0,73.6),
        (138.3,77.5),(144.4,76.4),(150.1,76.2),
    ), -.033, -.0456)
    PhotographedSideRelief(exterior, "NearLowerCastingLedge", "ContactSteel", (
        (119.7,94.7),(118.4,92.3),(113.3,91.7),(102.8,92.1),
        (92.2,92.9),(82.3,93.3),(72.8,94.2),(70.8,95.4),(72.3,99.3),
        (74.7,98.3),(82.6,97.8),(93.2,96.7),(102.9,96.2),(113.3,95.2),(118.7,97.8),
    ), -.033, -.0459)


def WoodHandleEndpoints(side):
    return Vector((side * .050, Up(104), Along(57))), Vector((side * .107, -.110, .228))


def RebuildHandleJunction(exterior, side, label, heel, handle):
    # The rear photograph shows a curved outer casting above a short collar.
    # This artwork follows the existing wood root and receiver attachment.
    root = Vector((side * .023, Up(105), Along(57)))
    profile = ((0,.0128),(.19,.0153),(.34,.0149),(.57,.0121),
               (.75,.0128),(.91,.0150),(1,.0134))
    sections = ((0,0,0,1,1), (0,.0004,.0024,1,1), (0,-.0007,.0044,1,1),
                (0,-.0024,.0047,1,1), (0,-.0034,.0037,1,1),
                (0,-.0018,.0023,1,1), (0,0,0,1,1))
    AlongAxis(exterior, label + "HandleJoint", "ContactSteel", root, heel, profile,
              sides=26, flatten=.90, sectionAdjustments=sections)

    gripAxis = handle - heel
    collar = ((0,.0115),(.17,.0137),(.32,.0152),(.77,.0154),(.91,.0158),(1,.0145))
    AlongAxis(exterior, label + "HandleFerrule", "RailSteel",
              heel - gripAxis * .035, heel + gripAxis * .148, collar, sides=30, flatten=.90)


def RefineReceiverStep(exterior):
    # The side photograph shows a low run between two breaks in the receiver roof.
    silhouette = ((131, 50.22), (135, 51.15), (141.9, 51.22), (143.55, 53.18),
                  (158.8, 53.14), (160, 50.84), (162.7, 48.28), (165.2, 47.10))
    sections = {
        "LongReceiverCasting": (142, 143.6, 158.5, 159.6),
        "DarkTopInset": (142, 143.6),
        "TopInsetShoulder": (143.6,),
        "NearRaisedTopRail": (131, 142, 143.6),
        "FarRaisedTopRail": (131, 142, 143.6),
        "RoundedUpperCover": (158.5, 159.6),
    }

    def RoofHeight(pixel):
        if not silhouette[0][0] <= pixel <= silhouette[-1][0]:
            return None
        for (left, low), (right, high) in zip(silhouette, silhouette[1:]):
            if pixel <= right:
                return Up(low + (high - low) * (pixel - left) / (right - left))
        return None

    for name, cuts in sections.items():
        obj = exterior.collection.objects[name]
        # Fresh exterior objects are unrotated. Their origin just carries the original pivot.
        origin = obj.location.copy()
        mesh = bmesh.new()
        mesh.from_mesh(obj.data)
        for pixel in cuts:
            bmesh.ops.bisect_plane(mesh, geom=list(mesh.verts) + list(mesh.edges) + list(mesh.faces),
                                  plane_co=Vector((0, -Along(pixel), 0)) - origin,
                                  plane_no=Vector((0, 1, 0)), dist=.000002)
        rings = {}
        for vertex in mesh.verts:
            point = vertex.co + origin
            rings.setdefault(round(point.y, 6), []).append((vertex, point))

        for ring in rings.values():
            pixel = 50 + (.198 + ring[0][1].y) / PHOTO_SCALE
            limit = RoofHeight(pixel)
            if limit is None:
                continue
            top = max(point.z for _, point in ring)
            bottom = min(point.z for _, point in ring)
            if not bottom < limit < top or top - bottom < .0003:
                continue
            base = max(bottom, limit - .013)
            taper = (limit - base) / (top - base)
            for vertex, point in ring:
                if point.z > base:
                    vertex.co.z = base + (point.z - base) * taper - origin.z

        mesh.normal_update()
        mesh.to_mesh(obj.data)
        mesh.free()
        for polygon in obj.data.polygons:
            polygon.use_smooth = True
        obj.data.set_sharp_from_angle(angle=math.radians(47))


def RebuildBody(exterior):
    def ExteriorRoofInset(pixel):
        fade = max(0, min(1, (pixel - 63) / 10, (156 - pixel) / 10))
        return .0037 * fade

    Housing(exterior, "LongReceiverCasting", "ReceiverSteel", (
        (54, 54, 103, .030, .006), (58, 51, 104, .042, .006),
        (63, 51, 104, .042, .006), (73, 51, 104, .042, .006),
        (79, 51, 104, .042, .006), (86, 51, 101, .038, .006),
        (146, 51, 101, .038, .006), (154, 53, 100, .040, .006),
        (156, 52.866667, 100.133333, .0402, .006066667),
        (184, 51, 102, .043, .007), (221, 53, 101, .040, .007),
        (236, 58, 99, .035, .008), (245, 62, 96, .031, .009),
    ), roofInset=ExteriorRoofInset)
    def RaiseCoverShoulder(point):
        u, v = PhotographPosition(point)
        forward = min(1, max(0, (u - 209) / 22))
        roof = min(1, max(0, (67 - v) / 18))
        lift = 2.295699 * forward * roof
        # The photographed outer cap rises before it meets the rounded front.
        leadingEdge = min(1, max(0, (u - 225) / 10))
        upperFace = min(1, max(0, (65 - (v - lift)) / 12))
        point.y += PHOTO_SCALE * (lift + 2.151559 * leadingEdge * upperFace)
        # The adjacent shoulder has a shallow dip on the photograph.
        _, liftedV = PhotographPosition(point)
        shoulder = max(0, min((u - 211) / 7, (226 - u) / 8))
        aboveEdge = min(1, max(0, (63 - liftedV) / 14))
        point.y -= PHOTO_SCALE * .941 * shoulder * aboveEdge

    Housing(exterior, "RoundedUpperCover", "CollarSteel", (
        (155, 54, 76, .038, .006), (162, 48, 82, .046, .012),
        (171, 47, 84, .049, .016), (218, 48, 84, .049, .017),
        (226, 50, 82, .047, .015), (235, 56, 77, .038, .011),
    ), refine=RaiseCoverShoulder)
    # The heel rounds into a skirt with a short dip visible in the side photograph.
    def ShapeHeelBottom(point):
        u, v = PhotographPosition(point)
        heel = max(0, min((u - 58) / 8, (75 - u) / 9))
        lowerEdge = min(1, max(0, (v - 106) / 11))
        point.y -= PHOTO_SCALE * .5 * heel * lowerEdge
        # The back-oblique photograph exposes the inner shoulders beside the
        # grips. Narrow the lower heel in x while retaining the side profile.
        aft = min(1, max(0, (76 - u) / 16))
        underShell = min(1, max(0, (v - 98) / 20))
        point.x *= 1 - .29 * aft * underShell

    Housing(exterior, "RoundedRearPlate", "ContactSteel", (
        (49, 53, 110, .026, .010), (51, 48, 116, .031, .012),
        (58, 47, 116.8, .036, .011),
        (60.25, 47.478, 119.614, .036, .011), (63.65, 48.201, 120.023, .036, .011),
        (66, 48.7, 115.8, .036, .011),
        (70, 50.8, 114.8, .034, .010), (75, 50.5, 110.6, .030, .008),
        (77.5, 51.1, 107, .027, .007), (84, 51.4, 106.7, .025, .006),
        (87, 54, 103.2, .021, .0045),
    ), refine=ShapeHeelBottom)
    # The lower rail deepens around the visible lug and turns up at the front.
    Housing(exterior, "BottomContinuousRail", "RailSteel", (
        (76, 95.8, 100.4, .036, .0028), (78, 94.55, 102, .040, .0035),
        (100, 94.55, 103.411, .040, .0035), (108, 94.55, 101.723, .040, .0035),
        (119, 94.55, 101.922, .040, .0035), (181, 94.55, 101.8, .040, .0035),
        (188.8, 94.55, 105.5, .040, .0038),
        (202, 94.55, 104.65, .040, .0038), (208, 94.55, 102.5, .040, .0035),
        (215, 94.55, 101.5, .040, .0035), (218, 94.55, 102.35, .040, .0035),
        (221, 94.55, 100.6, .040, .0035), (227, 94.55, 100.5, .040, .0034),
        (229, 95.0, 98.6, .038, .0026),
    ))
    railDrop = 1.12
    PhotoBox(exterior, "DarkTopInset", "RecessSteel", 67, 156, 52.7, 55.0 + railDrop, .038, .0015)
    PhotoBox(exterior, "TopInsetShoulder", "ContactSteel", 142, 156, 49.9 + railDrop, 54.9 + railDrop, .057, .002)
    for side in (-1, 1):
        label = "Near" if side < 0 else "Far"
        PhotoBox(exterior, label + "RaisedTopRail", "RailSteel", 66, 149, 48.9 + railDrop, 55.0 + railDrop,
                 .015, .0025, side * .027)
        PhotoBox(exterior, label + "RoundedTopRailEnd", "PolishedSteel", 64, 72, 49.3 + railDrop, 54.6 + railDrop,
                 .017, .002, side * .027)
    def ShapeRearLug(point):
        _, v = PhotographPosition(point)
        bottom = min(1, max(0, (v - 102) / 12))
        centerZ = Along(91)
        point.z = centerZ + (point.z - centerZ) * 1.120285
        point.y -= PHOTO_SCALE * .762604 * bottom

    PhotoBox(exterior, "LowerRearLug", "ContactSteel", 85, 97, 100, 118, .033, .004, refine=ShapeRearLug)
    def ShapeShoulderLug(point):
        u, v = PhotographPosition(point)
        height = min(1, max(0, (v - 98) / 17))
        side = (u - 195.532821) / 6
        # The edge under the rear corner drops farther in the side photograph.
        u += height * (.470 - 1.197 * max(0, -side))
        v += height * (.458 - .800 * side)
        point.z, point.y = Along(u), Up(v)

    PhotoBox(exterior, "LowerShoulderLug", "ContactSteel", 189.532821, 201.532821, 98, 115, .038, .005,
             refine=ShapeShoulderLug)
    crestZ = Along(201.449)
    crestWidth = .715
    crestRadius = .012 * crestWidth
    # The oblique photograph separates the cap from its lower rim. Keep the
    # longitudinal envelope taken from the paired gun's side photograph.
    capProfile = ((0,.80),(.10,1),(.40,1),(.47,1),(.53,1),(.66,1),(.90,1),(1,.80))
    capWidths = (.88,1,1,.99,.74,1,1,.96)
    AlongAxis(exterior, "RoundedTopCoverMark", "ContactSteel", (-.010,Up(49.794),crestZ),
              (-.010,Up(44.124),crestZ),
              tuple((height, width * crestRadius) for height, width in capProfile),
              sides=28, flatten=1 / crestWidth,
              sectionAdjustments=tuple((0, 0, 0, 1, width) for width in capWidths))

    def NarrowRearCrest(point):
        u, v = PhotographPosition(point)
        shoulder = min(1, max(0, (52 - v) / 8.5)) ** .821509
        point.z -= PHOTO_SCALE * shoulder * (3.154624 - .851114 * (u - 59.5))
        point.y -= PHOTO_SCALE * shoulder * 1.000055

    PhotoBox(exterior, "RearSilhouetteCrest", "ContactSteel", 54, 65, 43.5, 52, .025, .0036, -.012,
             refine=NarrowRearCrest)
    for side in (-1, 1):
        sideName = "Near" if side < 0 else "Far"
        if side > 0:
            RebuildPhotographedReceiverRelief(exterior)
        else:
            RebuildArchiveNearReceiverRelief(exterior)
            PhotoBox(exterior, "NearVerticalBridge", "ContactSteel", 150, 160, 53, 101, .010, .0022, -.041)
            PhotoBox(exterior, "NearDarkExteriorInset", "RecessSteel", 167, 225, 61, 88, .0075, .003, -.049)
            PhotoBox(exterior, "NearInsetUpperLip", "RailSteel", 166, 226, 57, 63, .009, .0027, -.049)
            PhotoBox(exterior, "NearInsetLowerLip", "RailSteel", 168, 225, 83.2, 90, .010, .0023, -.049)
            PhotoBox(exterior, "NearInsetSquare", "ContactSteel", 188, 211, 66, 78, .010, .0023, -.053)
        for n, (pixel, vertical) in enumerate(((75, 66), (75, 92), (155, 88), (195, 58), (222, 86))):
            outer = side * (.044 if pixel < 160 else .053)
            Shaft(exterior,f"{sideName}SurfaceStud{n}","PolishedSteel",
                  (side*.031, Up(vertical), Along(pixel)),(outer, Up(vertical), Along(pixel)),.0048,18)
        heel, handle = WoodHandleEndpoints(side)
        RebuildHandleJunction(exterior, side, sideName, heel, handle)
        # The photographed grip swells toward its free end before rounding off.
        gripProfile = (
            (0.000000, 0.010000), (0.070000, 0.014000), (0.260000, 0.015744),
            (0.550000, 0.015436), (0.700000, 0.017312), (0.830000, 0.018720),
            (0.910000, 0.016857), (0.955000, 0.009346), (1.000000, 0.005000),
        )
        AlongAxis(exterior, sideName + "WoodHandle", sideName + "HandleWood", heel, handle, gripProfile,
                  sides=30, flatten=.88)


def RebuildFront(exterior):
    # The lower outline rises where the wide sleeve meets the fine cooling ribs.
    PhotoEnvelope(exterior, "CoolingSleeveCore", "FinSteel", (
        (226, 66.98, 87.86), (234, 61.76, 93.07), (246, 58.63, 96.20),
        (278, 59.15, 95.68), (300, 58.21, 96.62), (353, 57.38, 97.46),
        (371.8, 57.38, 97.46), (373, 57.38, 97.46), (378.5, 57.38, 97.46),
        (380, 57.38, 97.46), (382.2, 57.38, 97.46), (385.8, 57.38, 97.46),
        (387, 57.38, 97.46), (394.5, 57.38, 97.46),
        (398.5, 57.38, 97.46), (401, 57.38, 97.46), (409, 58.32, 96.52), (415, 61.03, 93.80),
        (445, 62.58, 92.21), (451, 61.99, 79.12),
    ), sides=20, verticalBias=0, lowerLift={
        371.8: .45, 373: -5.1, 378.5: -4.9, 380: -1.8, 382.2: -.95,
        385.8: -.95, 387: -2.65, 394.5: -2.75, 398.5: -.80, 401: -.60, 451: .124638,
    })
    def LowerCastingEdge(point):
        u, v = PhotographPosition(point)
        tip = min(1, max(0, (u - 268) / 26))
        underside = min(1, max(0, (v - 88) / 8))
        point.y -= PHOTO_SCALE * 2.375 * tip * underside

    Housing(exterior, "LowerFrontCasting", "FrontCastingSteel", (
        (224, 62, 99, .036, .006), (233, 61, 99, .042, .005),
        (268, 64, 99, .041, .005), (294, 70, 96, .036, .006),
    ), refine=LowerCastingEdge)
    # Tooth cadence traced from the silhouette. The repeated lip geometry is visible in game.
    ridgePeaks = (
        (248,48,98),(254.5,49,98),(261.5,50,97),(267.5,50,98),(274,50,98),
        (280.5,50,98),(286.5,51,98),(294,50,98),(300.5,51,97),(307.5,51,97),
        (314,51,97),(321,51,99),(327,51,99),(334,51,99),(340.5,51,99),
        (347.5,52,99),(353.5,51,99),(360,51,99),(367,51,99),(373,51,100),
        (380,51,99),(386.5,51,100),(392.5,51,100),(399.5,51,99),(405.8,51,99),
    )
    # Axial offset and width correction from the visible gaps in the side photograph.
    lipFit = {
        0: (0, .14), 6: (.50, .07), 8: (.50, -.25), 11: (-.50, -.25),
        12: (.30, -.13), 15: (-.50, 0), 23: (-.30, .14),
    }
    for index, (pixel, top, bottom) in enumerate(ridgePeaks):
        # Preserve the individual tooth heights while aligning the row's outer bevels.
        pixel += .584 + .086 * (index - 12) / 12
        outer = (bottom - top) * .5 * 1.011
        outline = ((pixel-1.726,17.5),(pixel-1.363,outer-2),(pixel-.820,outer),
                   (pixel+.565,outer),(pixel+1.214,outer-2),(pixel+1.662,17.5))
        if index in lipFit:
            shift, widthCorrection = lipFit[index]
            middle = (outline[0][0] + outline[-1][0]) * .5
            outline = tuple((middle + shift + (u - middle) * (1 + widthCorrection), radius)
                            for u, radius in outline)
        CircularPhoto(exterior, f"MainCoolingLip{index:02d}", "FinSteel", outline,
                      center=(top + bottom) * .5 + .435, sides=24)
    PhotoEnvelope(exterior, "SmoothForwardShoulder", "ShoulderSteel", (
        (409.71, 57.99, 87.72), (413.71, 58.90, 87.65),
        (419.50, 58.90, 87.65), (422.50, 57.06, 88.65), (435.71, 57.06, 88.65),
        (443.71, 57.99, 87.61), (448.71, 59.84, 85.80), (451.71, 63.56, 79.31),
        (455.71, 66.72, 78.97),
    ), sides=36, verticalBias=0, lowerLift={451.71: .994880})
    Housing(exterior, "LowerShoulderBead", "ContactSteel", (
        (410.5,86.04,96.90,.020,.003),(437.5,86.04,97.93,.021,.003),
        (447.1,86.48,97.69,.018,.003),
        (450.963049,88.20,95.80,.017,.003),(453.689907,89.29,92.55,.013,.003),
    ))
    sightZ = Along(412.84)
    sightY = Up(45.99)
    def ShapeForwardFoot(point):
        u, v = PhotographPosition(point)
        height = min(1, max(0, (v - 46.90) / 17.10))
        forward = max(0, (u - 411.34) / 5.5)
        waist = (4 * height * (1 - height)) ** 1.6
        # Taper the exposed flank into the shoulder below its rounded hood.
        u -= waist * (1.457 + 2.259 * forward) + 1.568 * height
        v += .369 * (1 - height) ** 1.5 * forward
        point.z, point.y = Along(u), Up(v)

    PhotoBox(exterior, "ForwardSightFoot", "ContactSteel", 405.84, 416.84, 46.90, 64, .029, .003,
             refine=ShapeForwardFoot)
    Shaft(exterior, "RoundedForwardSightOutline", "ContactSteel",
          (-.010,sightY,sightZ), (.010,sightY,sightZ), .01130, 28)
    for side in (-1, 1):
        label = "Near" if side < 0 else "Far"
        Shaft(exterior, label + "ShadedSightMark", "RecessSteel",
              (side*.0096,sightY,sightZ), (side*.0107,sightY,sightZ), .00540, 20)
    CircularPhoto(exterior,"ForwardSmoothCore","FinSteel",
                  ((448.5,4.7),(452.5,5.6),(546.5,5.6),(552.5,6.5)),center=70.96,sides=24)
    # The fine ribs have a wider lip than the first trace, while their pitch is regular.
    for index in range(36):
        u = 454.721 + 2.55536 * index
        CircularPhoto(exterior, f"SmallCoolingLip{index:02d}", "FinSteel",
                      ((u-1.168,5.332),(u-.559,7.269),(u+.403,7.269),(u+1.083,5.332)),
                      center=70.829, sides=18)
    PhotoEnvelope(exterior,"FrontRing","ContactSteel",(
        (544,64,77),(547,61.795,78.147),(549,61.658,79.245),(553,61.479,79.374),(557,62.581,78.301),
        (561,63.275,77.361),(563,63.888,76.481),(564.2,65.355,75.032),(565,67,74),
    ),sides=20)
    PhotoEnvelope(exterior,"CappedFrontSilhouette","CollarSteel",(
        (562.5,65.5,76),(565,66.899,74.083),(570,66.698,74.248),(575,65.647,75.29),(580,64.596,75.332),
        (585,64.544,76.375),(590,63.537,77.383),(595,63.597,77.341),(600,62.657,78.3),(605,61.717,79.258),
        (610,60.671,79.314),(615,60.573,79.421),(617,62.646,78.351),(618.6,64.705,76.294),(620,72.5,73.5),
    ),sides=32)


def RefineCoolingLower(exterior):
    # Match the small break in the lower outline without retopologizing the upper sleeve.
    profile = ((298.8, 0), (300, 1.5), (319.4, 1.7), (320.5, 0))
    sleeve = ((278, 95.68), (300, 96.62), (353, 97.46))

    def HeightAt(u, stations):
        for (left, lo), (right, hi) in zip(stations, stations[1:]):
            if u <= right:
                return lo + (hi - lo) * (u - left) / (right - left)
        return stations[-1][1]

    def PhotoRow(point):
        return 70 + (.035 - point.z) / PHOTO_SCALE

    obj = exterior.collection.objects["CoolingSleeveCore"]
    origin = obj.location.copy()
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    for pixel in (298.8, 319.4, 320.5):
        planeY = -Along(pixel)
        faces = []
        for face in mesh.faces:
            points = [vertex.co + origin for vertex in face.verts]
            depths = [point.y for point in points]
            if min(depths) < planeY < max(depths) and sum(PhotoRow(point) for point in points) / len(points) > 91:
                faces.append(face)
        vertices = {vertex for face in faces for vertex in face.verts}
        edges = {edge for face in faces for edge in face.edges}
        bmesh.ops.bisect_plane(mesh, geom=list(vertices) + list(edges) + faces,
                              plane_co=Vector((0, planeY, 0)) - origin,
                              plane_no=Vector((0, 1, 0)), dist=.000002)

    for vertex in mesh.verts:
        point = vertex.co + origin
        u = 50 + (.198 + point.y) / PHOTO_SCALE
        if profile[0][0] - .00001 <= u <= profile[-1][0] + .00001:
            rise = HeightAt(u, profile)
            bottom = HeightAt(u, sleeve)
            weight = min(1, max(0, (PhotoRow(point) - 90) / (bottom - 90)))
            vertex.co.z += PHOTO_SCALE * rise * weight
    mesh.normal_update()
    mesh.to_mesh(obj.data)
    mesh.free()
    for polygon in obj.data.polygons:
        polygon.use_smooth = True
    obj.data.set_sharp_from_angle(angle=math.radians(47))

    for index, rise in ((8, 1.36), (9, 1.52), (10, 1.42), (11, .60)):
        obj = exterior.collection.objects[f"MainCoolingLip{index:02d}"]
        vertices = obj.data.vertices
        bottom = min(vertex.co.z for vertex in vertices)
        center = (bottom + max(vertex.co.z for vertex in vertices)) * .5
        for vertex in vertices:
            weight = max(0, (center - vertex.co.z) / (center - bottom))
            vertex.co.z += PHOTO_SCALE * rise * weight
        obj.data.update()
        obj.data.set_sharp_from_angle(angle=math.radians(47))


def PhotoEnvelope(exterior, name, surface, stations, *, sides, verticalBias=.58, lowerLift=None):
    rings = []
    for pixel, top, bottom in reversed(stations):
        radius = (bottom - top) * PHOTO_SCALE * .5
        center = Up((top + bottom) * .5 + verticalBias)
        lift = lowerLift.get(pixel, 0) * PHOTO_SCALE if lowerLift else 0
        ring = []
        for index in range(sides):
            angle = math.tau * index / sides
            height = math.sin(angle)
            ring.append(Vector((radius * math.cos(angle),
                                center + radius * height + lift * max(0, -height), Along(pixel))))
        rings.append(ring)
    return AddRings(exterior,name,surface,rings)


STAND_FOOT_PROFILES = {
    "Near": {
        "ends": (1.030632, 0.955075),
        "centerOffset": (0.000000, -0.000044, 0.000671),
        "sleeve": (
            (0.000000, 0.021198), (0.062283, 0.024911), (0.576742, 0.023562),
            (0.836469, 0.023865), (0.961522, 0.023933), (1.000000, 0.020598),
        ),
        "neck": (
            (0.000000, 0.013000), (0.140000, 0.020209), (0.410000, 0.019007),
            (0.710000, 0.015927), (1.000000, 0.012000),
        ),
        "neckSections": (
            (0.000000, 0.000000, 0.000000, 1.000000, 1.000000), (0.000000, 0.001419, -0.002965, 1.000000, 1.000000),
            (0.000000, 0.002845, -0.005870, 1.000000, 1.000000), (0.000000, 0.002405, -0.004754, 1.000000, 1.000000),
            (0.000000, -0.000044, 0.000671, 1.000000, 1.000000),
        ),
        "legSections": (
            (0.000000, -0.000000, 0.000000, 1.000000, 1.000000), (0.000000, -0.000000, 0.000000, 1.000000, 1.000000),
            (0.000000, -0.000000, 0.000000, 1.000000, 1.000000), (0.000000, 0.000000, 0.000000, 1.000000, 1.000000),
            (0.000000, -0.001634, 0.000953, 1.071092, 1.071092), (0.000000, -0.000801, 0.000467, 1.084526, 1.084526),
            (0.000000, -0.000000, 0.000000, 1.029325, 1.029325),
        ),
    },
    "Far": {
        "ends": (0.836195, 0.733999),
        "centerOffset": (0.000000, 0.002072, -0.005586),
        "sleeve": (
            (0.000000, 0.010737), (0.063905, 0.012731), (0.588637, 0.012846),
            (0.841064, 0.012728), (0.962603, 0.012633), (1.000000, 0.010838),
        ),
        "neck": (
            (0.000000, 0.013000), (0.140000, 0.026303), (0.410000, 0.023881),
            (0.710000, 0.019649), (1.000000, 0.012000),
        ),
        "sleeveSections": (
            (0.000006, 0.000190, -0.000471, 0.976998, 0.976998),
            (0.000022, 0.000113, -0.000393, 0.984958, 0.984958),
            (0.000125, -0.000112, -0.000513, 1.004244, 1.004244),
            (0.000050, 0.000032, -0.000384, 1.005258, 1.005258),
            (0.000017, 0.000151, -0.000444, 1.008094, 1.008094),
            (0.000008, 0.000251, -0.000621, 1.012039, 1.012039),
        ),
        "neckSections": (
            (0.000000, 0.000000, 0.000000, 1.000000, 1.000000), (0.000000, -0.000279, 0.000173, 1.000000, 1.000000),
            (0.000000, -0.000294, -0.000371, 1.000000, 1.000000), (0.000000, 0.000498, -0.002332, 1.000000, 1.000000),
            (0.000000, 0.002072, -0.005586, 1.000000, 1.000000),
        ),
        "legSections": (
            (0.000000, -0.000000, 0.000000, 1.000000, 1.000000), (-0.000107, -0.000129, -0.000001, 1.004318, 1.004318),
            (-0.000165, -0.000200, -0.000002, 1.002731, 1.002731), (-0.000155, -0.000040, -0.000196, 0.860442, 0.860442),
            (-0.002798, -0.005714, -0.001026, 0.578365, 0.578365), (-0.003627, -0.005817, -0.000140, 0.730057, 0.730057),
            (0.000000, -0.000000, 0.000000, 0.953939, 0.953939),
        ),
    },
}


def OffsetExposedRingEdge(obj, sides, sectionWeights, direction, depth, falloff):
    direction = Vector(direction).normalized()
    for ring, influence in sectionWeights:
        vertices = obj.data.vertices[ring * sides:(ring + 1) * sides]
        center = sum((vertex.co for vertex in vertices), Vector((0, 0, 0))) / sides
        exposed = [max(0, (vertex.co - center).dot(direction)) for vertex in vertices]
        outer = max(exposed)
        for vertex, amount in zip(vertices, exposed, strict=True):
            vertex.co += direction * (depth * influence * (amount / outer) ** falloff)
    obj.data.update()


def FitTripodSurfaceEdge(obj, center, cameraAxes, offset, baseFade=None):
    center = Vector(center)
    horizontal, vertical = map(Vector, cameraAxes)
    displacement = Vector(offset)
    for vertex in obj.data.vertices:
        position = vertex.co + obj.location
        delta = position - center
        weight = math.exp(-.5 * (delta.dot(horizontal) ** 2 + delta.dot(vertical) ** 2))
        if baseFade is not None:
            base, blendHeight = baseFade
            weight *= min(1, max(0, (position.z - base) / blendHeight))
        vertex.co += displacement * weight
    obj.data.update()


def RefineCentralTripodEnd(obj, sides):
    # The rounded end has a flatter side and a slightly fuller lower rim in the side photograph.
    crossWidth = Vector((.999994, .000649, -.003364))
    crossDepth = Vector((0, .981883, .189488))
    photoRight = Vector((.003248, .981880, .189476))
    centerShift = Vector((-.000618, -.001206, -.000107))
    for ring, shapeWeight, edgeWeight in ((0, 1, 0), (1, .59, 1), (2, .08, .45)):
        vertices = obj.data.vertices[ring * sides:(ring + 1) * sides]
        center = sum((vertex.co for vertex in vertices), Vector((0, 0, 0))) / sides
        radial = [vertex.co - center for vertex in vertices]
        exposed = [max(0, -offset.dot(photoRight)) for offset in radial]
        outer = max(exposed)
        for vertex, offset, amount in zip(vertices, radial, exposed, strict=True):
            section = centerShift - .114466 * offset.dot(crossWidth) * crossWidth
            section += .064517 * offset.dot(crossDepth) * crossDepth
            vertex.co += shapeWeight * section + .001168 * edgeWeight * (amount / outer) ** 1.12 * photoRight
    obj.data.update()


def RefineFootNeckSections(obj, sides, sections):
    # Shape the three exposed cross-sections between the seated end rings.
    rings = [obj.data.vertices[i * sides:(i + 1) * sides] for i in range(5)]
    centers = [sum((vertex.co for vertex in ring), Vector((0, 0, 0))) / sides for ring in rings]
    axis = (centers[-1] - centers[0]).normalized()
    across = axis.cross(Vector((0, 0, 1))).normalized()
    upright = axis.cross(across)
    for index, (acrossScale, upScale, acrossShift, upShift) in enumerate(sections, start=1):
        for vertex in rings[index]:
            radial = vertex.co - centers[index]
            vertex.co += (acrossShift + acrossScale * radial.dot(across)) * across
            vertex.co += (upShift + upScale * radial.dot(upright)) * upright
    obj.data.update()


def RefineFarFootNeck(obj, sides):
    # Fit the two exposed arcs in the detached tripod photograph.
    center = Vector((.25339, .391858, -.431420))
    horizontal = Vector((22.147851, 83.572711, 10.998686))
    vertical = Vector((-73.831045, 37.955108, -94.729216))
    upperOffset = Vector((.00001153, -.00006295, .00002525))
    lowerOffset = Vector((.00020025, -.00010294, .00025693))
    for ring, blend in ((1, .78), (2, 1), (3, .64)):
        vertices = obj.data.vertices[ring * sides:(ring + 1) * sides]
        for vertex in vertices:
            delta = vertex.co + obj.location - center
            u = delta.dot(horizontal)
            v = delta.dot(vertical)
            upper = math.exp(-.5 * (((11 * u - 9) / 9.5) ** 2 + (v + 2.8) ** 2))
            lower = math.exp(-.5 * (u ** 2 + v ** 2))
            vertex.co += blend * (upperOffset * upper + lowerOffset * lower)
    sections = (
        (0.09974104, -0.05939371, -0.00187954, 0.00089206),
        (0.02424547, -0.11123500, -0.00097944, 0.00308423),
        (-0.06370122, -0.12807466, 0.00030422, 0.00434783),
    )
    RefineFootNeckSections(obj, sides, sections)


def RefineNearFootCuff(obj, sides):
    # Continue the two visible curves where the sleeve meets the leg.
    vertices = obj.data.vertices
    center = sum((vertex.co for vertex in vertices), Vector((0, 0, 0))) / len(vertices)
    photoRight = Vector((81.8601, 652.8835, -2.2462))
    photoDown = Vector((-135.4539, 60.1123, -661.8562))
    upperOffset = Vector((0, -.00121095, .00214275))
    lowerOffset = Vector((0, -.00098058, .00075253))
    for vertex in vertices:
        delta = vertex.co - center
        u = 533.16643 + delta.dot(photoRight)
        v = 331.36295 + delta.dot(photoDown)
        upper = math.exp(-.5 * (((u - 502) / 5.3) ** 2 + ((v - 315) / 7.1) ** 2))
        lower = math.exp(-.5 * (((u - 502) / 7.4) ** 2 + ((v - 346) / 4.4) ** 2))
        vertex.co += upper * upperOffset + lower * lowerOffset

    # Set the two sides of the lip back together at the photographed break.
    shoulderStep = sum(
        (vertices[3 * sides + column].co - vertices[2 * sides + column].co for column in range(sides)),
        Vector((0, 0, 0)),
    ) / sides
    for column, retreat in ((12, .17), (13, .88), (14, .87), (15, .20)):
        for ring in (1, 2):
            vertices[ring * sides + column].co += retreat * shoulderStep

    # The oblique photograph also shows a short recess in the inner lip.
    for column, relief in ((20, .10), (21, .78), (0, .62), (1, .12)):
        inner = vertices[sides + column]
        inner.co = inner.co.lerp(vertices[2 * sides + column].co, relief)
    obj.data.update()


def StandCuff(exterior, name, foot, contact):
    foot, contact = Vector(foot), Vector(contact)
    # The far sleeve projects narrower and steeper than the near sleeve
    # in the detached stand photograph. Keep the modeled leg contacts fixed.
    axis, halfWidth, roll = (
        ((-.495844, .009789, .868356), .055317, 7.9289) if name == "Near"
        else ((-.011285, -.374851, .927016), .036323, 1.1833)
    )
    adjustment = STAND_FOOT_PROFILES[name]
    extent = Vector(axis).normalized() * halfWidth
    middle = contact + Vector(adjustment["centerOffset"])
    ends = (middle - extent * adjustment["ends"][0], middle + extent * adjustment["ends"][1])
    finish = "NearCuffSteel" if name == "Near" else "TripodSteel"
    # The far neck sits close behind its outer lip in the assembled game pose.
    # End that recess ahead of the neck so the exterior does not show through.
    outerRecess = .014 if name == "Near" else .0034
    cuffSides = 22
    cuff = AlongAxis(exterior, name + "FootCuff", finish, *ends, adjustment["sleeve"],
                     sides=cuffSides, flatten=.91, roll=math.radians(roll),
                     sectionAdjustments=adjustment.get("sleeveSections"), recessDepths=(.014, outerRecess))
    if name == "Near":
        RefineNearFootCuff(cuff, cuffSides)
    neckStart = foot + Vector((0,.001,0) if name == "Near" else (-.00232,.001,.00136))
    neckSides = 22
    neck = AlongAxis(exterior, name + "FootNeck", "TripodSteel", neckStart, contact, adjustment["neck"],
                     sides=neckSides, flatten=.87, sectionAdjustments=adjustment["neckSections"])
    if name == "Far":
        # The exposed curve tucks inward above the far sole in the detached view.
        OffsetExposedRingEdge(neck, neckSides, ((1, .77), (2, 1), (3, .61)),
                              (-.707729, .691336, -.145516), -.000434, 1.22)
        RefineFarFootNeck(neck, neckSides)
    else:
        # Shape the flare into the sole while retaining both existing joints.
        RefineFootNeckSections(neck, neckSides, (
            (-0.03469335, 0.24402251, 0.00159123, 0.00532987),
            (0.04611366, 0.16912138, -0.00031382, 0.00400416),
            (0.11570569, 0.03246385, -0.00221782, 0.00124116),
        ))


FORE_FOOT_OUTLINE = (
    (-.49,-.97),(.13,-1),(.68,-.86),(.96,-.54),(1,-.04),(.94,.46),
    (.66,.79),(.25,1),(-.28,.94),(-.73,.70),(-.94,.34),(-.96,-.22),(-.80,-.66),
)
REAR_FOOT_OUTLINE = (
    (-.65,-1),(.65,-1),(.72,-.83),(.91,.54),(1,.84),(.92,1),
    (-.92,1),(-1,.84),(-.91,.54),(-.72,-.83),
)


def RefineFootRim(rings, x, z, radiusX, ground, adjustment):
    """Shape the visible sole perimeter about its fixed footprint."""
    yaw, insideScale, outsideScale, toeScale, shear, height, *rimScales = adjustment
    angle = math.radians(yaw)
    cosine, sine = math.cos(angle), math.sin(angle)
    refined = []
    for ring in rings:
        points = []
        for point in ring:
            width, depth = point.x - x, point.z - z
            width = width * (insideScale if width < 0 else outsideScale) + shear * depth
            if depth < 0:
                depth *= toeScale
            phase = math.atan2(depth / .038, width / .032) % math.tau * 4 / math.tau
            sector = int(phase) % 4
            blend = phase - int(phase)
            rim = (1 - blend) * rimScales[sector] + blend * rimScales[(sector + 1) % 4]
            points.append(((cosine * width - sine * depth) * rim,
                           ground + (point.y - ground) * height,
                           (sine * width + cosine * depth) * rim))
        refined.append(points)

    if x:
        outward = math.copysign(1, x)
        widthScale = radiusX / max(outward * width for ring in refined for width, _, _ in ring)
        depthScale = 1
    else:
        widthScale = 1
        depthScale = (.255 - z) / max(depth for ring in refined for _, _, depth in ring)

    return [[Vector((x + width * widthScale, y, z + (depth * depthScale if depth > 0 else depth)))
             for width, y, depth in ring] for ring in refined]


def TuneFarFootOutline(rings, x, z, radiusX, ground, profile):
    radial = profile[:8]
    upperFlare, sideFlare = profile[8:]
    for ring in rings:
        for point in ring:
            width, depth = point.x - x, point.z - z
            angle = math.atan2(depth / .038, width / .032) % math.tau
            sample = angle * len(radial) / math.tau
            index, blend = int(sample) % len(radial), sample % 1
            height = min(1, max(0, (point.y - ground) / .0145))
            taper = 1 + (1 - blend) * radial[index] + blend * radial[(index + 1) % len(radial)]
            taper += height * (upperFlare + sideFlare * math.cos(angle))
            point.x, point.z = x + width * taper, z + depth * taper

    extent = radiusX / max(point.x - x for ring in rings for point in ring)
    for ring in rings:
        for point in ring:
            point.x = x + (point.x - x) * extent


def FitFootArc(point, centerX, centerZ, azimuth, amplitude, shoulder):
    offsetX = point.x - centerX
    offsetZ = point.z - centerZ
    relative = math.atan2(offsetZ / .038, offsetX / .032) - azimuth
    arc = max(0, math.cos(relative))
    flank = max(0, math.cos(relative + .50))
    scale = 1 + amplitude * arc ** 4 + shoulder * flank ** 5
    point.x = centerX + offsetX * scale
    point.z = centerZ + offsetZ * scale


def KeepRearSoleExtent(rings, centerZ):
    extent = (.255 - centerZ) / max(point.z - centerZ for ring in rings for point in ring)
    for ring in rings:
        for point in ring:
            if point.z > centerZ:
                point.z = centerZ + (point.z - centerZ) * extent


def RefineRearPlatePerimeter(rings, centerZ):
    # The outer heel corners sit at different depths in the paired tripod photo.
    # Keep the rear extent and turn the unsupported flange inward toward the casting.
    centerX = .008
    cosine, sine = math.cos(-.058021), math.sin(-.058021)
    for ring in rings:
        for point in ring:
            rear = min(1, max(0, (point.z - .202) / .053))
            near = min(1, max(0, (.009 - point.x) / .021))
            far = min(1, max(0, (point.x - .007) / .025))
            width = point.x - centerX + .004475 - .007965 * near - .008238 * far
            width -= .003335 * (1 - rear) * (near - far)
            depth = point.z - centerZ - rear * (.017480 * far ** 1.6 + .011759 * near ** 1.5)
            point.x = centerX + cosine * width - sine * depth
            point.z = centerZ + sine * width + cosine * depth
            point.y -= .000056 * far * rear
    KeepRearSoleExtent(rings, centerZ)


def RefineRearPlateCorners(rings):
    # The far heel curves back into the shoe on the paired tripod photograph.
    points = [point for ring in rings for point in ring]
    centerZ = sum(point.z for point in points) / len(points)
    photoRight = Vector((20.872026546, 308.278181788, -756.220134091))
    photoDown = Vector((-781.941700323, -121.023691146, -30.211785902))
    for point in points:
        u = point.dot(photoRight) + 376.361833928
        v = point.dot(photoDown) + 138.060786085
        crown = math.exp(-.5 * (((u - 63) / 11) ** 2 + ((v - 166) / 8.2) ** 2))
        bottom = math.exp(-.5 * (((u - 61) / 9.2) ** 2 + ((v - 195) / 4.7) ** 2))
        point.x += crown * (-0.001398048) + bottom * (0.002613413)
        point.z += crown * (-0.005215658) + bottom * (-0.003583290)
    KeepRearSoleExtent(rings, centerZ)


def RefineRearSpur(rings):
    # Blend the lower face into the seated top ring and keep every ring height.
    for ring, weight in zip(rings[:3], (1.0, .66, .22), strict=True):
        center = sum(ring, Vector((0, 0, 0))) / len(ring)
        for point in ring:
            x = point.x + weight * (-0.004203864)
            z = point.z + weight * (-0.002082075)
            point.x = x + weight * 0.373669311 * (x - center.x)
            point.z = z + weight * 0.373669311 * (z - center.z)


def RoundNearFootPerimeter(rings):
    # The cast sole has a continuous rim. Shape each bevel ring without lifting it.
    points = [point for ring in rings for point in ring]
    center = sum(points, Vector((0, 0, 0))) / len(points)
    outerEdge = min(point.x for point in points)
    rounded = []
    for ring in rings:
        columns = len(ring)
        perimeter = []
        for index, start in enumerate(ring):
            prior = ring[index - 1]
            end = ring[(index + 1) % columns]
            following = ring[(index + 2) % columns]
            for t in (0, .25, .50, .75):
                chord = start.lerp(end, t)
                arc = .5 * (2 * start + (end - prior) * t
                            + (2 * prior - 5 * start + 4 * end - following) * t ** 2
                            + (-prior + 3 * start - 3 * end + following) * t ** 3)
                point = chord.lerp(arc, .68452575)
                point.y = chord.y
                depth = point.z - center.z
                point.x -= .000677095 * abs(depth) / .045
                point.z = center.z + depth * (.93449297 if depth > 0 else 1.02878417) + .00309402
                perimeter.append(point)
        rounded.append(perimeter)

    widthScale = (outerEdge - center.x) / (min(point.x for ring in rounded for point in ring) - center.x)
    for ring in rounded:
        for point in ring:
            point.x = center.x + (point.x - center.x) * widthScale
    return rounded


def FootPad(exterior, name, x, z, rx, rz, outline, profile, adjustment=None, rearPerimeter=None,
            outlineRefit=None):
    # The photograph shows three different presented soles. Fit each outline
    # around its contact point and retain the planted height and outer span.
    yaw, toe, heel, taper = profile
    cosine, sine = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    layers = ((-.43235, .81, 0), (-.429, 1, 0), (-.4228, 1, .001), (-.418, .76, .004))
    rings = []
    for y, scale, offset in layers:
        ring = []
        for px, pz in reversed(outline):
            depth = scale * rz * pz * (toe if pz < 0 else heel)
            width = scale * rx * px * (1 + taper * max(-1, min(1, depth / .044)))
            ring.append((cosine * width - sine * depth, sine * width + cosine * depth))
        rings.append(ring)
    if x:
        outward = math.copysign(1, x)
        widthScale = rx / max(outward * width for ring in rings for width, _ in ring)
        depthScale = 1
    else:
        widthScale = 1
        depthScale = min((.255 - z - offset) / depth for ring, (_, _, offset) in zip(rings, layers)
                         for _, depth in ring if depth > 0)
    worldRings = [
        [Vector((x + widthScale * width, y, z + offset + (depthScale * depth if depth > 0 else depth)))
         for width, depth in ring]
        for ring, (y, _, offset) in zip(rings, layers)
    ]
    if adjustment is not None:
        worldRings = RefineFootRim(worldRings, x, z, rx, layers[0][0], adjustment)
    if rearPerimeter is not None:
        # The rear casting has two pronounced corners along an otherwise flat sole.
        # Refine its plan view and restore the rear extent without lifting the sole.
        for ring in worldRings:
            for point in ring:
                phase = math.atan2((point.z - z) / .038, point.x / .032) % math.tau
                sample = phase * len(rearPerimeter) / math.tau
                blend = sample % 1
                index = int(sample) % len(rearPerimeter)
                scale = (1 - blend) * rearPerimeter[index] + blend * rearPerimeter[(index + 1) % len(rearPerimeter)]
                point.x *= scale
                point.z = z + (point.z - z) * scale
        KeepRearSoleExtent(worldRings, z)
        for ring in worldRings:
            for point in ring:
                FitFootArc(point, 0, z, 2.655117, -.011030, -.055119)
        KeepRearSoleExtent(worldRings, z)
        # The rear plate sits above a small cast spur. Its point retains the
        # original planted height, and the plate keeps its rear extent.
        for ring in worldRings:
            for point in ring:
                point.x = .767 * point.x + .00793
                if point.z < z:
                    point.z = z + (point.z - z) * .827
                point.y = -.42650 + (point.y + .43235) * .67
                # Refine the edge and lift the plate clear of the planted spur.
                width = point.x - .00793
                rear = max(0, min(1, (point.z - z) / .037))
                point.x += width * (-.0246 + .0325 * rear) + .00096
                point.y += REAR_SOLE_LIFT - .0163 * width - .00162 * rear
                point.z -= .057 * min(0, point.z - z)
        RefineRearPlatePerimeter(worldRings, z)
        RefineRearPlateCorners(worldRings)
    if outlineRefit is not None:
        TuneFarFootOutline(worldRings, x, z, rx, layers[0][0], outlineRefit)
    if name == "NearFlatFoot":
        worldRings = RoundNearFootPerimeter(worldRings)
    AddRings(exterior, name, "FootPlateSteel", worldRings)


def RearFootHousing(exterior):
    # The heel casting has bevels around a raised, offset roof.
    outline = ((-.70,-1),(.70,-1),(1,-.70),(1,.70),(.70,1),(-.70,1),(-1,.70),(-1,-.70))
    profile = ((0,.81),(.14,1),(.62,1),(.88,1.04035),(1,.83228))
    rings = [
        [Vector((-.01306 * height + .02334 * width * x,
                 -.425 + height * (.04653 + .00190 * z),
                 .218 - .01248 * height + .02990 * width * z))
         for x, z in reversed(outline)]
        for height, width in profile
    ]
    def FitCasting(point):
        y = -.423 + .901 * (point.y + .423)
        soleBlend = max(0, min(1, (-.407 - y) / .018))
        return Vector((-.008 + .946 * (point.x + .008) - .00030,
                       y + REAR_SOLE_LIFT * soleBlend,
                       .218 + 1.050 * (point.z - .218) + .00150))

    # Refine the slope of the roof while retaining its joint with the sole.
    for ring in rings:
        for point in ring:
            height = min(1, max(0, (point.y + .425) / .0484))
            influence = height ** 1.4
            point.x += influence * (.000959 - .064458 * (point.x + .01306))
            point.y += influence * .000085
            point.z += influence * (-.003805 + .179790 * (point.z - .20552))
            height = min(1, max(0, (point.y + .425) / .0485))
            waist = 4 * height * (1 - height)
            crown = height ** 1.6
            pitch = min(1, max(-1, (point.z - .202) / .024))
            point.x += -0.001659 * crown + 0.000714 * waist
            point.y += -0.001222 * crown + 0.005295 * waist + 0.003700 * crown * pitch
            point.z += 0.001295 * crown + 0.000060 * waist
            roofWeight = min(1, max(0, (point.y + .424) / .045))
            point.z += roofWeight * .029 * (point.z - .204)
            tubeFlank = min(1, max(0, (.207 - point.z) / .020))
            faceHeight = min(1, max(0, (point.y + .421) / .033))
            point.y -= .001292 * tubeFlank * faceHeight
            FitFootArc(point, -.010, .205, 1.789733, -.077646, .059853)
    rings = [[FitCasting(point) for point in ring] for ring in rings]
    for ring in rings:
        for point in ring:
            saddle = max(0, min(1, (.215 - point.z) / .025))
            roof = max(0, min(1, (point.y + .424) / .045))
            point.y -= .00043 * saddle * roof ** 2
    AddRings(exterior, "RearFootUpperShoe", "RearShoeSteel", rings, recessedFace=(1, 2),
             roundRecesses=((1, 0), (1, 4)))
    spurOutline = ((-.75,-1),(.75,-1),(1,-.3),(.75,1),(-.75,1),(-1,-.3))
    spurProfile = ((-.43235,.229,.0035,.004),(-.430,.228,.0045,.005),
                   (-.423,.225,.0055,.009),(-.420,.224,.006,.010))
    spur = []
    for y, z, width, along in spurProfile:
        height = (y + .43235) / .01235
        centerX = -.00803 - .00394 * (1 - height)
        spur.append([Vector((centerX + x * width, y + REAR_SOLE_LIFT * height,
                             z - .00377 + depth * along * .9835)) for x, depth in reversed(spurOutline)])
    RefineRearSpur(spur)
    AddRings(exterior, "RearFootSpur", "FootPlateSteel", spur)
    Shaft(exterior, "RearShoeTopButton", "RearShoeSteel", FitCasting(Vector((-.015,-.382,.204))),
          FitCasting(Vector((-.015,-.372,.204))), .0067, 20)
    Shaft(exterior, "RearShoeTopTab", "RearShoeSteel", FitCasting(Vector((-.022,-.384,.212))),
          FitCasting(Vector((-.022,-.371,.212))), .0036, 16)


def ForkEar(exterior, name, x, centerY, centerZ, radiusScale=1, *, halfThickness=.010, steps=20,
            openingOffset=(0, 0), outline=(0, 0, 1, 1)):
    # The exposed head has a rounded crown and a visible light gap in the
    # side photograph. Thin rolled edges carry this shape in grazing light.
    offsetY, offsetZ, stretchY, stretchZ = outline
    points = []
    for offset, inner in ((-halfThickness,False),(-halfThickness,True),
                          (halfThickness,True),(halfThickness,False)):
        for i in range(steps):
            angle=math.tau*i/steps
            dy,dz=math.cos(angle),math.sin(angle)
            if inner:
                points.append(Vector((x + offset, centerY + openingOffset[0] + radiusScale*.0072*dy,
                                      centerZ + openingOffset[1] + radiusScale*.006*dz)))
            else:
                reach=.018 if dy>=0 else .023
                points.append(Vector((x + offset, centerY + offsetY + stretchY * radiusScale * reach * dy,
                                      centerZ + offsetZ + stretchZ * radiusScale * (.0145 * dz + .005 * min(0, dy)))))
    faces = []
    for ring in range(4):
        follow=(ring+1)%4
        for idx in range(steps):
            after=(idx+1)%steps
            faces.append((ring*steps+idx, follow*steps+idx, follow*steps+after, ring*steps+after))
    return exterior.Mesh(name,"body","ContactSteel",points,faces)


def WheelRim(exterior, center, horizontal, up, scale):
    center = Vector(center)
    axis = up.cross(horizontal).normalized()
    rings = []
    majors, minors = 56, 8
    for i in range(majors):
        phase = math.tau * i / majors
        radial = math.cos(phase)*up + math.sin(phase)*horizontal
        ringCenter = center + .040 * scale * radial
        rings.append([ringCenter + .0038 * scale * (math.cos(math.tau*j/minors)*radial
                      - math.sin(math.tau*j/minors)*axis) for j in range(minors)])
    AddRings(exterior,"TripodContinuousWheel","TripodSteel",rings + rings[:1],caps=False)


def WheelSpoke(exterior, name, center, radial, normal, scale):
    # The reference shows a broad front face and rounded edges into the rim.
    across = normal.cross(radial).normalized()
    outline = ((-.76,-1),(.76,-1),(1,-.64),(1,.64),
               (.76,1),(-.76,1),(-1,.64),(-1,-.64))
    profile = ((0,.0054,.0023),(.20,.00625,.0027),(.52,.0055,.0023),
               (.82,.00585,.0021),(.95,.0069,.00235),(1,.00625,.00215))
    rings = []
    for fraction, width, thickness in profile:
        station = center + scale * (-.001 + .0403 * fraction) * radial
        rings.append([station + scale * (width * u * across + thickness * v * normal)
                      for u, v in outline])
    AddRings(exterior, name, "TripodSteel", rings)


def RebuildTripod(exterior):
    hub=(0,-.216,-.246)
    # The detached stand shows a long, offset lower casting with a rounded
    # end below the collar. An intermediate section follows the shallow waist
    # visible between the rounded end and the wider shoulder of the casting.
    castSections = (
        (-0.000776, -0.001012, 0.002988, 0.981894, 1.022764), (-0.001369, -0.000899, 0.002888, 0.980810, 0.982743),
        (-0.001390, -0.000726, 0.005246, 0.977843, 0.915680), (-0.001425, -0.000357, 0.006434, 0.973846, 0.963994),
        (-0.000510, -0.000087, 0.005987, 0.983037, 0.976519),
        (-0.000275, -0.000000, -0.000091, 1.005835, 0.983274), (-0.000074, -0.000000, -0.000024, 1.001571, 0.995497),
        (0.000000, -0.000000, 0.000000, 1.000000, 1.000000),
    )
    castStart = Vector((0,-.3521,-.2858))
    castEnd = Vector((0,-.121,-.247))
    castSweep = Vector((0,-.00970,.00711))
    shoulderSections = ((.815,.0358),(.835,.0323),(.895,.0303))

    def ShoulderSection(fraction):
        weight = (fraction - .74) / (.93 - .74)
        return tuple(lower + weight * (upper - lower)
                     for lower, upper in zip(castSections[5], castSections[6], strict=True))

    def ShoulderCenter(fraction):
        offset = Vector(ShoulderSection(fraction)[:3])
        return castStart.lerp(castEnd, fraction) + (fraction - .43) / .57 * castSweep + offset

    centralSides = 25
    centralBody = AlongAxis(exterior, "TripodCentralBody", "TripodSteel", castStart, castEnd,
                            ((0,.015),(.065,.024),(.2225,.026),(.38,.028),(.53,.040),(.74,.040),
                             *shoulderSections,(.93,.030),(1,.023)),
                            sides=centralSides, upperSweep=(.43, castSweep, 1.00277),
                            sectionAdjustments=(*castSections[:6],
                                                *(ShoulderSection(t) for t, _ in shoulderSections),
                                                *castSections[6:]))
    RefineCentralTripodEnd(centralBody, centralSides)
    # The photographed upper collar has an exposed lip above the sloping cast shoulder.
    AlongAxis(exterior, "TripodSaddleCollar", "ContactSteel",
              ShoulderCenter(.826), ShoulderCenter(.926),
              ((0,.0342),(.12,.03475),(.30,.0338),(.63,.0328),(.84,.0315),(1,.0282)),
              sides=32)
    Shaft(exterior,"TripodCenterCollar","ContactSteel",(0,-.210,-.247),(0,-.177,-.247),.043,32)
    AlongAxis(exterior, "TripodUpperStem", "TripodSteel", (0,-.166,-.247), (0,-.053,-.228),
              ((0,.0184),(.10,.023),(.90,.023),(1,.0184)), sides=30,
              upperSweep=(.12, (0, 0.00313, -0.00290), 1))
    for side,label in ((-1,"Near"),(1,"Far")):
        x=side*.029
        # The cast flank rises from the exposed rear collar to the top
        # cheek. Rounded changes of slope follow the visible side outline.
        silhouette=(
            (-.219,-.134),(-.201,-.131),(-.180,-.132),(-.166,-.139),(-.147,-.157),
            (-.122,-.179),(-.103,-.197),(-.087,-.205),(-.092,-.213),(-.122,-.222),
            (-.150,-.210),(-.174,-.195),(-.197,-.177),(-.216,-.156),(-.225,-.139),
        )
        if side > 0:
            # The far cheek stops below the diagonal stay in the detached view.
            silhouette = (
                (-0.22116, -0.14019), (-0.20874, -0.13703), (-0.19503, -0.13778),
                (-0.18534, -0.14056), (-0.17363, -0.15848), (-0.16110, -0.18119),
                (-0.14578, -0.19834), (-0.13210, -0.20520), (-0.13530, -0.21320),
                (-0.15460, -0.22210), (-0.17250, -0.21010), (-0.18800, -0.19510),
                (-0.20270, -0.17700), (-0.21710, -0.15600), (-0.22500, -0.13900),
            )
        cheek = ThinSidePlate(exterior, label + "RisingTripodCheek", "TripodSteel", silhouette, x,
                              .01875 if side > 0 else .019, edgeBevel=.00115)
        if side > 0:
            # Ease the photographed ridge inward above its base.
            FitTripodSurfaceEdge(cheek, (.029, .137130, -.201956),
                                 ((-1.831177, 54.519254, 16.089363), (-44.342078, 16.690733, -59.606474)),
                                 (0, .004913, .002462), (-.216, .025))
        bridge = (
            (-0.268877, -0.153161), (-0.264877, -0.131161), (-0.218738, -0.132571),
            (-0.206968, -0.165948), (-0.201000, -0.215000), (-0.231000, -0.240000),
            (-0.242958, -0.218930), (-0.253274, -0.168812),
        )
        if side > 0:
            bridge = (
                (-0.269983, -0.155377), (-0.265983, -0.133377), (-0.219196, -0.141389),
                (-0.207200, -0.178309), (-0.201300, -0.228000), (-0.231100, -0.244300),
                (-0.242999, -0.219313), (-0.253989, -0.170244),
            )
        ThinSidePlate(exterior, label + "TripodHeelBridge", "TripodSteel", bridge, x*.71, .022, edgeBevel=.00085)
        webBase = (0.02750, -0.18285, -0.15170) if side > 0 else (x,-.207,-.146)
        webTop = (0.02750, -0.10268, -0.20056) if side > 0 else (x,-.107,-.198)
        Shaft(exterior, label + "TripodWebEdge", "ContactSteel", webBase, webTop,
              0.00224 if side > 0 else .0062, 20, tipAdjustment=(-0.000004, 0.000857, -0.391029) if side > 0 else None)
        if side > 0:
            leaf = (
                (-0.124980, -0.223806), (-0.102709, -0.208507), (-0.056861, -0.193813),
                (-0.042792, -0.202249), (-0.038856, -0.219031), (-0.056377, -0.221301),
                (-0.093817, -0.225113), (-0.113806, -0.231734),
            )
            earX, earY, earZ = (0.028915, -0.043476, -0.207888)
            earOpeningOffset = (-0.000092, -0.000282)
            earScale = 0.972600
            earOutline = (-0.000180, -0.001168, 0.923336, 0.926683)
        else:
            leaf = (
                (-0.125185, -0.222083), (-0.106717, -0.201651), (-0.077429, -0.193447),
                (-0.066446, -0.201240), (-0.056200, -0.213271), (-0.069295, -0.216568),
                (-0.097577, -0.222716), (-0.113996, -0.230670),
            )
            earX, earY, earZ = (-0.029000, -0.044035, -0.205357)
            earOpeningOffset = (-0.000656, 0.001036)
            earScale = 0.993891
            earOutline = (-0.001049, -0.000908, 0.998801, 0.969120)
        ThinSidePlate(exterior, label + "TripodForkLeaf", "TripodSteel", leaf, x, .016, edgeBevel=.00085)
        ForkEar(exterior, label + "UpperSaddleEar", earX, earY, earZ, earScale,
                openingOffset=earOpeningOffset, outline=earOutline)
        if side < 0:
            Shaft(exterior, "NearTripodDiagonalStay", "ContactSteel", (x,-.099,-.246), (x,-.061,-.191), .0055, 18,
                  tipAdjustment=(0.000640, -0.008136, -0.222427))
        else:
            # Fit the exposed tip to the detached tripod photograph, retaining the lower contact.
            staySections = (
                (0.000000, 0.000000, 0.000000, 1.000000, 1.000000),
                (0.000034, -0.000009, 0.000090, 1.000084, 1.000084),
                (0.001961, -0.000512, 0.005272, 1.004894, 1.004894),
                (0.002383, -0.000622, 0.006407, 1.005948, 1.005948),
            )
            AlongAxis(exterior, "FarTripodDiagonalStay", "ContactSteel", (x,-.099,-.246), (x,-.061,-.191),
                      ((0,.0044),(.10,.0055),(.90,.0055),(1,.0044)), sides=18, sectionAdjustments=staySections)
    # The separate small cast eye is visible above the rear shoulder.
    ForkEar(exterior,"TripodCastEye",.03379,-.17804,-.13321,.5463,halfThickness=.004,steps=16)
    # The curved crown follows the photographed light gap and meets the underside of the body.
    crown = (
        (-0.029443, -0.188312), (-0.020500, -0.191343), (-0.022945, -0.209763),
        (-0.025108, -0.231213), (-0.030212, -0.242678), (-0.042295, -0.251213),
        (-0.056170, -0.255366), (-0.081733, -0.260177), (-0.105810, -0.262980),
        (-0.130370, -0.264490), (-0.149120, -0.264500), (-0.151420, -0.256090),
        (-0.139980, -0.250410), (-0.112000, -0.247930), (-0.085282, -0.245211),
        (-0.060232, -0.243247), (-0.044649, -0.240957), (-0.032672, -0.236277),
        (-0.027436, -0.229214), (-0.030321, -0.220484), (-0.034912, -0.215109),
        (-0.034179, -0.192190),
    )
    ThinSidePlate(exterior, "TripodSaddleCrown", "TripodSteel", crown, 0.02833, 0.00547)
    def OpenSaddleShoulder(point):
        weight = min(1, max(0, (point.z + .223) / .02675))
        point.y += 0.000472 * weight
        point.z += -0.004056 * weight

    AddBox(exterior, "TripodSaddleLower", "TripodSteel", 0.058675, -0.04938,
           -0.08138, -0.25340, -0.19625, .009, refine=OpenSaddleShoulder)
    # The archive and oblique stand photo show a stepped outer rim and a dark, closed recess.
    AlongAxis(exterior, "NearSaddleSideShell", "TripodSteel",
              (-.022, -.081, -.219), (-.074, -.084, -.222),
              ((0, .0145), (.10, .0182), (.19, .0182), (.25, .0198),
               (.35, .0198), (.40, .0216), (.69, .0222), (.91, .0230),
               (.97, .0230), (1, .0220)), sides=36, recessDepths=(None, .014))
    crossCastingSections = (
        (0.000527, -0.004310, 0.008100, 1.258744, 1.005005), (0.000527, -0.004310, 0.008100, 1.258744, 1.005005),
        (-0.000087, -0.000021, 0.000272, 0.996423, 1.000915), (-0.000087, -0.000021, 0.000272, 0.996423, 1.000915),
    )
    AlongAxis(exterior, "TripodCrossHub", "TripodSteel", (-.070,hub[1],hub[2]), (.070,hub[1],hub[2]),
              ((0,.0296),(.10,.037),(.90,.037),(1,.0296)), sides=34, sectionAdjustments=crossCastingSections)
    for side,label in ((-1,"Near"),(1,"Far")):
        foot=(side*.25339,-.422,-.403 if side<0 else -.383)
        contact=(-.23650,-.37223,-.40076) if side<0 else (.24139,-.381,-.375)
        # The far tube ends lower at the neck in the detached-stand view.
        # Both heel plates keep their contact points.
        legTop = (-.04408,-.230,-.27201) if side < 0 else (.045,-.24109,-.27206)
        legBottom = (-.24366,-.37223,-.38464) if side < 0 else (.24139,-.40278,-.37535)
        radiusScale = 1.178 if side < 0 else 1.19561
        # Keep stand contacts fixed while matching the photographed taper of the tubes.
        profile = ((0,.021),(.09,.022),(.17,.017),(.42,.014959184),(.66,.013),(.92,.013),(1,.011))
        legSections = STAND_FOOT_PROFILES[label]["legSections"]
        if side < 0:
            # The near leg has a more defined sweep directly under the casting.
            profile = ((0,.021),(.09,.022),(.17,.017),(.28,.016102041),(.35,.015530612),
                       (.42,.014959184),(.66,.013),(.92,.013),(1,.011))
            legSections = (
                (0.000000, -0.000000, 0.000000, 1.000000, 1.000000), (0.001629, 0.001300, -0.002906, 0.905235, 0.905235),
                (0.002618, 0.002263, -0.005010, 0.833924, 0.833924), (0.002228, 0.001729, -0.003876, 0.855686, 0.855686),
                (0.001462, 0.001389, -0.003045, 0.870099, 0.870099), (0.000511, 0.001132, -0.002334, 0.901550, 0.901550),
                (0.000191, -0.001211, 0.000081, 1.096854, 1.096854), (0.000022, -0.000751, 0.000365, 1.149187, 1.149187),
                (0.000000, -0.000000, 0.000000, 1.029325, 1.029325),
            )
        AlongAxis(exterior, label + "TaperedStandLeg", "TripodSteel", legTop, legBottom,
                  tuple((station, radius * radiusScale) for station, radius in profile), sides=28,
                  sectionAdjustments=legSections)
        sleeveEnd = Vector(legTop).lerp(Vector(legBottom),.15)
        if side < 0:
            sleeveSections = (
                (0.000000, 0.000000, -0.000000, 1.000000, 1.000000), (0.000187, 0.000000, -0.000040, 0.982641, 0.982641),
                (0.001414, 0.000000, -0.000303, 0.868724, 0.868724), (0.001505, 0.000000, -0.000322, 0.860313, 0.860313),
            )
            sleeveProfile = tuple((f, r * radiusScale) for f, r in ((0,.0192),(.10,.024),(.90,.024),(1,.0192)))
            AlongAxis(exterior, label + "UpperLegSleeve", "TripodSteel", legTop, sleeveEnd,
                      sleeveProfile, sides=26, sectionAdjustments=sleeveSections)
        else:
            Shaft(exterior, label + "UpperLegSleeve", "TripodSteel", legTop, sleeveEnd, .024 * radiusScale, 26)
        footprint = FORE_FOOT_OUTLINE if side > 0 else tuple(((-px),pz) for px,pz in reversed(FORE_FOOT_OUTLINE))
        padProfile = (15.901, 1.3648, 1.3467, -.1523) if side < 0 else (31.146, .7205, 1.3601, .1661)
        farRim = (-0.028938, 0.996580, 0.695600, 0.991655, 0.429616, 1.001630,
                  0.783137, 1.059383, 0.995465, 0.826925)
        nearRim = (17.166858, 0.990796, 1.166032, 1.030508, 0.047625, 0.960086,
                   1.049961, 1.157192, 1.041326, 1.012891)
        farOutline = (
            -0.145124, -0.024351, -0.089549, -0.017719, -0.054615,
            -0.030804, -0.040062, -0.035062, 0.079456, 0.046175,
        )
        FootPad(exterior, label + "FlatFoot", foot[0], foot[2], .028, .034, footprint, padProfile,
                adjustment=farRim if side > 0 else nearRim,
                outlineRefit=farOutline if side > 0 else None)
        StandCuff(exterior,label,foot,contact)
        Shaft(exterior,label+"FootFastener","ContactSteel",(foot[0],-.420,foot[2]),(foot[0],-.410,foot[2]),.008,18)
    foot=(-.00229,-.41245,.22495)
    # Match the slightly elliptical rear tube and the collar at the heel casting.
    rearSupportProfile = (
        (0.000000, 0.024000), (0.080000, 0.019746), (0.150000, 0.016667),
        (0.430000, 0.014374), (0.720000, 0.011999), (0.870000, 0.014604),
        (0.940000, 0.020578), (1.000000, 0.021250),
    )
    # The final rings narrow inside the heel casting so they leave its broad face clear.
    rearSupportSections = (
        (0.000000, 0.000000, 0.000000, 1.000000, 1.000000, -0.000000, -0.000000),
        (0.000882, -0.000219, -0.000724, 0.989536, 0.970907, 0.003977, 0.003993),
        (0.001654, -0.000453, -0.001285, 0.980289, 0.944984, 0.007483, 0.007537),
        (0.001234, -0.001090, -0.001838, 1.021557, 1.023988, 0.004932, 0.005082),
        (0.000383, -0.000177, -0.001779, 1.065681, 1.148483, -0.002838, -0.003013),
        (0.000074, -0.000948, -0.000261, 0.937289, 1.082694, -0.018005, -0.019006),
        (0.000034, -0.001155, -0.000245, 0.518169, 0.932921, -0.007260, -0.004485),
        (0.000000, 0.000000, 0.000000, 0.990993, 0.983084, -0.000000, -0.000000),
    )
    rearSides = 30
    rearStart = Vector((-.0102,-.2386,-.2125))
    rearEnd = Vector(foot)
    rearSupport = AlongAxis(exterior, "LongRearSupport", "TripodSteel", rearStart, rearEnd,
                           rearSupportProfile, sides=rearSides, sectionAdjustments=rearSupportSections)
    # Extend the exposed underside toward the outline in the detached-stand photograph.
    OffsetExposedRingEdge(rearSupport, rearSides, ((4, .17), (5, 1.0)),
                          (-.986470, .044833, -.157693), .000797, .86)
    AlongAxis(exterior, "RearFootTubeCollar", "RearShoeSteel",
              rearStart.lerp(rearEnd, .820), rearStart.lerp(rearEnd, .97),
              ((0,.0130),(.055,.0153),(.125,.0155),(.80,.0186),(1,.0176)),
              sides=30, flatten=.91)
    rearRim = (-1.0, .91, .96, 1.08, -.06, 1.0, 1, 1, 1, 1)
    rearPerimeter = (1.00, .98, 1.05, .96, 1.04, 1.00, 1.02, .99)
    FootPad(exterior, "RearFootPlate", 0, .218, .035, .036, REAR_FOOT_OUTLINE, (2.5, .91, .81, 0),
            adjustment=rearRim, rearPerimeter=rearPerimeter)
    RearFootHousing(exterior)
    # Keep the hub fixed and follow the slight cant visible around the rim.
    wheel = Vector((-.01349,-.19098,-.32875))
    wheelSide = Vector((-0.998915, -0.041909, -0.020289)).normalized()
    wheelUp = Vector((-0.042599, 0.998483, 0.034875)).normalized()
    wheelScale = 1.040892
    wheelBoss = Shaft(exterior,"TripodWheelBoss","ContactSteel",(0,-.198,-.268),wheel,.010,22)
    FitTripodSurfaceEdge(wheelBoss, (-.006, .313537, -.183764),
                         ((2.655385, 75.571015, 17.498347), (-47.560437, 20.110595, -70.388728)),
                         (-.000952, -.000569, -.001581))
    WheelRim(exterior, wheel, wheelSide, wheelUp, wheelScale)
    wheelNormal = wheelUp.cross(wheelSide).normalized()
    for i in range(4):
        phase=math.tau*i/4
        spoke = (math.cos(phase) * wheelUp + math.sin(phase) * wheelSide).normalized()
        WheelSpoke(exterior, f"WheelSpoke{i}", wheel, spoke, wheelNormal, wheelScale)
    AlongAxis(exterior, "TripodWheelFace", "ContactSteel",
              wheel + .0044 * wheelNormal, wheel - .0056 * wheelNormal,
              ((0,.0062),(.15,.0085),(.37,.0085),(.44,.0061),
               (.59,.0061),(.65,.0072),(.84,.0072),(1,.0057)), sides=28)
    # The short worn grip sits behind the rim at the level of its center in the photograph.
    gripJoint = Vector((0.004687, -0.195127, -0.332938))
    gripEnd = Vector((0.015297, -0.195063, -0.365842))
    gripStart = gripJoint - .001 * (gripEnd - gripJoint).normalized()
    # The exposed root flares into the center casting and narrows toward the grip.
    gripRootProfile = (
        (0.000000, 0.003398), (0.090000, 0.003952), (0.220000, 0.010640),
        (0.410000, 0.003959), (0.620000, 0.004280), (0.900000, 0.003923),
        (1.000000, 0.003138),
    )
    gripRootSections = (
        (0.000000, -0.000000, 0.000000, 1.000000, 1.000000), (0.000000, -0.000279, 0.000107, 1.000000, 1.000000),
        (0.000000, -0.001560, 0.000596, 1.000000, 1.000000), (0.000000, -0.004380, 0.001674, 1.000000, 1.000000),
        (0.000000, -0.004957, 0.001895, 1.000000, 1.000000), (0.000000, -0.000685, 0.000262, 1.000000, 1.000000),
        (0.000000, -0.000000, 0.000000, 1.000000, 1.000000),
    )
    AlongAxis(exterior, "TripodHandleRoot", "TripodSteel", (0,-.183,-.281), gripJoint,
              gripRootProfile, sides=18, sectionAdjustments=gripRootSections)
    Shaft(exterior, "TripodOuterHandle", "TripodGripSteel", gripStart, gripEnd, 0.003252, 20)
    # The rear grip reads as a flat, tapered casting in the detached photograph.
    grip = (
        (-0.17727, -0.08043), (-0.17173, -0.07957), (-0.16939, -0.08240),
        (-0.17024, -0.08799), (-0.17305, -0.09106), (-0.17481, -0.09646),
        (-0.17774, -0.10251), (-0.18322, -0.10654), (-0.19554, -0.11158),
        (-0.20518, -0.11599), (-0.21175, -0.11696), (-0.21834, -0.12142),
        (-0.22720, -0.11946), (-0.25021, -0.12306), (-0.25452, -0.11525),
        (-0.22349, -0.10271), (-0.20639, -0.09432), (-0.19292, -0.08749),
    )
    handle = ThinSidePlate(exterior, "TripodRearHandle", "TripodSteel", grip, -.023, .00946,
                           xSlope=-.09794, anchorY=-.249)
    shoe = Shaft(exterior,"TripodRearHandleShoe","ContactSteel",(-.009,-.273,-.114),(-.023,-.249,-.116),.011,20)
    # Shape the visible edges above the two seated bases.
    FitTripodSurfaceEdge(handle, (-.023, .088960, -.235437),
                         ((-3.169991, 41.311866, 13.880338), (-46.550920, 17.506038, -66.920316)),
                         (0, .001592, .000596), (-.252, .020))
    FitTripodSurfaceEdge(shoe, (-.023, .090129, -.236410),
                         ((-3.505819, 42.879287, 14.565268), (-46.150003, 20.156342, -70.160895)),
                         (0, .001168, .000444), (-.272, .024))


def BuildPhotoExterior(exterior):
    RebuildBody(exterior)
    RefineReceiverStep(exterior)
    RebuildFront(exterior)
    RefineCoolingLower(exterior)
    RebuildTripod(exterior)
