
"""Visible game geometry registered to the side photographs of NAM 1981-01-9-1."""
from bisect import bisect_right
import math

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import intersect_line_line_2d


def BuildPart(exterior, name, surface, vertices, faces, *, owner="body"):
    obj = exterior.Mesh(name, owner, surface, [Vector(point) for point in vertices], faces)
    edit = bmesh.new()
    edit.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(edit, faces=list(edit.faces))
    edit.to_mesh(obj.data)
    edit.free()
    obj.data.set_sharp_from_angle(angle=math.radians(53))
    return obj


def RoundedOutline(outline, radius, steps):
    points = [Vector(point) for point in outline]
    curved = []
    for index, corner in enumerate(points):
        left = points[index - 1] - corner
        right = points[(index + 1) % len(points)] - corner
        distance = min(radius, left.length * .42, right.length * .42)
        start = corner + left.normalized() * distance
        end = corner + right.normalized() * distance
        for step in range(steps + 1):
            t = step / steps
            curved.append((1-t)**2 * start + 2*t*(1-t)*corner + t*t*end)
    return curved


def SidePlate(exterior, name, surface, outline, x0, x1, *, radius=.0028, bevel=.00085,
              steps=4, facets=2, owner="body"):
    """Round the silhouette and shallow outer shoulders of an opaque exterior plate."""
    curve = RoundedOutline(outline, radius, steps)
    middle = sum(curve, Vector((0, 0))) / len(curve)
    zSize = max(p.x for p in curve)-min(p.x for p in curve)
    ySize = max(p.y for p in curve)-min(p.y for p in curve)
    depth = min(bevel, abs(x1 - x0) * .45)
    rings = []
    for i in range(facets + 1):
        angle = i * math.pi / (2 * facets)
        rings.append((x0 + depth*(1-math.cos(angle)), depth*(1-math.sin(angle))))
    for i in range(facets, -1, -1):
        angle = i * math.pi / (2 * facets)
        rings.append((x1 - depth*(1-math.cos(angle)), depth*(1-math.sin(angle))))
    vertices = []
    for x, inset in rings:
        for point in curve:
            centered = point - middle
            z = middle.x + centered.x * (1 - 2 * inset / zSize)
            y = middle.y + centered.y * (1 - 2 * inset / ySize)
            vertices.append((x, y, z))
    count = len(curve)
    faces = [tuple(reversed(range(count)))]
    for ring in range(len(rings)-1):
        base = ring * count
        for j in range(count):
            a = base + j
            b = base + (j+1) % count
            faces.append((a,b,b+count,a+count))
    faces.append(tuple(len(vertices)-count+j for j in range(count)))
    plate = BuildPart(exterior,name,surface,vertices,faces,owner=owner)
    for face in plate.data.polygons:
        # The projected faces are the machined flats. Only the bevel strip
        # needs interpolated corner normals.
        if len(face.vertices) == count and abs(face.normal.x) > .995:
            face.use_smooth = False
    return plate


def Tube(exterior, name, surface, path, *, sides=24, widthScale=1, roll=0, sectionProfiles=None, owner="body"):
    """Sweep a solid visual rod, collar or guard along an exterior contour."""
    positions = [Vector(point[:3]) for point in path]
    vertices = []
    if sectionProfiles is None:
        sectionProfiles = ((widthScale, roll),)*len(path)
    for index, (center, row, (sectionWidth, sectionRoll)) in enumerate(zip(positions, path, sectionProfiles, strict=True)):
        cosRoll, sinRoll = math.cos(sectionRoll), math.sin(sectionRoll)
        tangent = positions[min(index+1,len(path)-1)] - positions[max(index-1,0)]
        tangent.normalize()
        start = Vector((1,0,0)) if abs(tangent.x) < .9 else Vector((0,0,1))
        axis = (start - tangent*start.dot(tangent)).normalized()
        other = tangent.cross(axis)
        axis, other = axis*cosRoll + other*sinRoll, other*cosRoll - axis*sinRoll
        for side in range(sides):
            angle=side*math.tau/sides
            vertices.append(center + row[3]*(axis*(math.cos(angle)*sectionWidth) + other*math.sin(angle)))
    faces = [tuple(reversed(range(sides)))]
    for i in range(len(path)-1):
        for side in range(sides):
            a=i*sides+side
            b=i*sides+(side+1)%sides
            faces.append((a,b,b+sides,a+sides))
    faces.append(tuple((len(path)-1)*sides+k for k in range(sides)))
    return BuildPart(exterior,name,surface,vertices,faces,owner=owner)


def BlendedSections(sections, subdivisions):
    # Monotone interpolation keeps the measured side outline from overshooting.
    columns = list(zip(*sections))
    abscissa = columns[0]

    def Slopes(values):
        secants = [(b-a)/(y-x) for a,b,x,y in zip(values,values[1:],abscissa,abscissa[1:])]
        result = [secants[0]]
        for a,b in zip(secants,secants[1:]):
            result.append(2*a*b/(a+b) if a*b > 0 else 0)
        return result+[secants[-1]]

    slopes=[Slopes(values) for values in columns[1:]]
    result=[]
    for index,(start,end) in enumerate(zip(abscissa,abscissa[1:])):
        span=end-start
        for j in range(subdivisions):
            t=j/subdivisions
            h0,h1=2*t**3-3*t*t+1,-2*t**3+3*t*t
            t0,t1=t**3-2*t*t+t,t**3-t*t
            values=[h0*value[index]+h1*value[index+1]+span*(t0*slope[index]+t1*slope[index+1])
                    for value,slope in zip(columns[1:],slopes)]
            result.append((start+span*t,*values))
    return result+[sections[-1]]


def Interpolate(value, stations, offsets):
    if value <= stations[0]:
        return offsets[0]
    if value >= stations[-1]:
        return offsets[-1]
    index = bisect_right(stations, value) - 1
    factor = (value - stations[index]) / (stations[index+1] - stations[index])
    return offsets[index] + factor * (offsets[index+1] - offsets[index])


def StockRingProfiles(wood, sides):
    vertices = list(wood.data.vertices)
    rings = [vertices[i:i+sides] for i in range(0,len(vertices),sides)]
    stations = [-sum(vertex.co.y for vertex in ring)/sides for ring in rings]
    profiles = []
    for ring in rings:
        x0 = min(vertex.co.x for vertex in ring)
        x1 = max(vertex.co.x for vertex in ring)
        y0 = min(vertex.co.z for vertex in ring)
        y1 = max(vertex.co.z for vertex in ring)
        profiles.append(((x0+x1)/2,(y0+y1)/2,(x1-x0)/2,(y1-y0)/2))
    return rings,stations,profiles


def MatchStockSilhouette(stockParts, sides):
    # Fit the upper and lower wood on both sides after the earlier stock offsets.
    # Carry the insets and seams with the surrounding surface.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood,sides)
    minimumHeight = min(vertex.co.z for vertex in wood.data.vertices)
    profileColumns = tuple(zip(*profiles,strict=True))

    fitStations = (-.105,-.061,-.02,.022,.063,.102,.142,.2,.255)
    offsets = (
        (0,.000028691,-.002355742,-.000273026,.002735811,.002309103,-.000984979,-.000833969,0),
        (0,.002214483,-.000841115,.004742376,.002844577,-.000622801,.000816824,-.002357731,0),
        (0,-.002214664,-.00304,-.004,-.00361,-.000778381,.001502057,.001448321,0),
        (0,.00329,.00361,.00379,.00379,.001035498,-.000399016,-.00343,0),
    )

    def Adjust(vertex, station, profile):
        x, y = vertex.co.x, vertex.co.z
        centerX, centerY, halfWidth, halfHeight = profile
        height = max(-1,min(1,(y-centerY)/halfHeight))
        lateral = max(-1,min(1,(x-centerX)/halfWidth))
        top = max(0,(height-.15)/.85)
        bottom = max(0,(-height-.15)/.85)
        topShift,bottomShift,topCant,bottomCant = (
            Interpolate(station,fitStations,values) for values in offsets
        )
        shift = top*(topShift+lateral*topCant)+bottom*(bottomShift+lateral*bottomCant)
        # Preserve the lowest vertex used by the game model bounds.
        edge = max(0,min(1,(y-minimumHeight)/.003))
        vertex.co.z += max(shift*edge,minimumHeight-y)

    for ring, station, profile in zip(rings,stations,profiles,strict=True):
        for vertex in ring:
            Adjust(vertex,station,profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station,stations,values) for values in profileColumns]
            Adjust(vertex,station,profile)
        part.data.update()


def MatchStockCrown(stockParts, sides):
    # Fit the sloped top with a shared three-dimensional profile of both sides.
    wood, *details = stockParts
    rings,stations,profiles = StockRingProfiles(wood,sides)
    profileColumns = tuple(zip(*profiles,strict=True))
    fitStations = (-.105,-.066,-.026,.021,.064,.11,.168)
    offsets = (
        (0,-.005,-.005,-.005,-.0040476225,.00465,0),
        (0,.00318,.00367,.004,.004,.004,0),
        (0,-.0000431609,-.0018410987,.0008985368,-.000170345,.0019055049,0),
        (0,.00418,-.0021573806,-.005,-.00438,-.0021183741,0),
        (0,-.0018365561,.007,.0040782835,.0054494244,-.0028753593,0),
        (0,-.0042295691,-.0037918363,.007,.0043225159,-.005851688,0),
    )

    def Adjust(vertex,station,profile):
        centerX,centerY,halfWidth,halfHeight = profile
        side = max(-1,min(1,(vertex.co.x-centerX)/halfWidth))
        height = (vertex.co.z-centerY)/halfHeight
        top = max(0,min(1,(height-.12)/.88))
        shiftX,width,shiftY,cant,shiftZ,sweep = (
            Interpolate(station,fitStations,row) for row in offsets
        )
        lateral = top*(shiftX+side*width)
        # Keep the positive crown offset within the established stock width.
        vertex.co.x += lateral if lateral <= 0 else .718*lateral
        vertex.co.z += top*(shiftY+side*cant)
        vertex.co.y -= top*(shiftZ+side*sweep)

    for ring,station,profile in zip(rings,stations,profiles,strict=True):
        for vertex in ring:
            Adjust(vertex,station,profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station,stations,values) for values in profileColumns]
            Adjust(vertex,station,profile)
        part.data.update()


def MatchStockOuterRim(stockParts, sides):
    # Match the hard edges in the two side photographs. Keep each section
    # within its established width, which is also checked against the top view.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood, sides)
    profileColumns = tuple(zip(*profiles, strict=True))
    floor = min(vertex.co.z for vertex in wood.data.vertices)
    fitStations = (-.068, -.027, .013, .055, .101, .153, .19, .224, .255)
    offsets = (
        (0, -.0021, 0, .0009, -.0009, 0, -.00042, -.0009, 0),
        (0, 0, 0, 0, 0, 0, 0, 0, 0),
        (0, 0, 0, 0, .0009, 0, 0, 0, 0),
        (0, .00568, .00042, 0, 0, 0, 0, -.00358, 0),
        (0, .0009, .004, 0, 0, -.00758, -.0019, .008, 0),
        (0, .004, .00758, .008, .0009, .008, .00048, 0, 0),
        (0, -.007, -.00658, -.004, .00442, .0049, .00568, .007, 0),
        (0, -.00168, 0, -.00406, 0, -.00084, -.00274, -.0009, 0),
    )

    def Adjust(vertex, station, profile):
        if not fitStations[0] < station < fitStations[-1]:
            return
        centerX, centerY, halfWidth, halfHeight = profile
        x, y = vertex.co.x, vertex.co.z
        height = max(-1, min(1, (y - centerY) / halfHeight))
        side = max(-1, min(1, (x - centerX) / halfWidth))
        upper = max(0, (height - .14) / .86)
        lower = max(0, (-height - .13) / .87)
        i = bisect_right(fitStations, station) - 1
        t = (station - fitStations[i]) / (fitStations[i + 1] - fitStations[i])
        blend = t * t * (3 - 2 * t)
        topRise, baseRise, topCant, baseCant, topRun, baseRun, topShift, baseShift = (
            row[i] + blend * (row[i + 1] - row[i]) for row in offsets
        )
        # Ease the deformation through the tight curve at the grip so
        # adjacent section walls stay apart.
        neck = max(0, min(1, (station + .063) / .033, (.061 - station) / .030))
        gain = 1 - .28 * neck * neck * (3 - 2 * neck)
        rise = upper * (topRise + topCant * side) + lower * (baseRise + baseCant * side)
        protect = max(0, min(1, (y - floor) / .003))
        vertex.co.z += gain * max(protect * rise, min(0, floor - y))
        vertex.co.y -= gain * (upper * topRun + lower * baseRun)
        xShift = upper * topShift + lower * baseShift
        adjustedX = min(max(x + xShift, min(x, centerX - halfWidth)),
                        max(x, centerX + halfWidth))
        vertex.co.x += gain * (adjustedX - x)

    for ring, station, profile in zip(rings, stations, profiles, strict=True):
        for vertex in ring:
            Adjust(vertex, station, profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station, stations, values) for values in profileColumns]
            Adjust(vertex, station, profile)
        part.data.update()


def MatchStockNeck(stockParts, sides):
    # Refine the dip and the lower curve without changing the top-view outline.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood, sides)
    profileColumns = tuple(zip(*profiles, strict=True))
    floor = min(vertex.co.z for vertex in wood.data.vertices)
    fitStations = (-.096, -.067, -.040, -.017, .008, .035, .065, .093)
    offsets = (
        (0, .00056, -.00056, -.00105, -.00027, 0, 0, 0),
        (0, 0, 0, .002, 0, -.002, 0, 0),
        (0, -.00095, 0, -.00105, 0, 0, .002, 0),
        (0, .002, .00132, -.00227, .00029, .00278, 0, 0),
    )

    def Adjust(vertex, station, profile):
        if not fitStations[0] < station < fitStations[-1]:
            return
        centerX, centerY, halfWidth, halfHeight = profile
        side = max(-1, min(1, (vertex.co.x - centerX) / halfWidth))
        height = (vertex.co.z - centerY) / halfHeight
        upper = max(0, (height - .08) / .92)
        lower = max(0, (-height - .08) / .92)
        index = bisect_right(fitStations, station) - 1
        t = (station - fitStations[index]) / (fitStations[index + 1] - fitStations[index])
        blend = t * t * (3 - 2 * t)
        upperShift, lowerShift, upperCant, lowerCant = (
            row[index] + blend * (row[index + 1] - row[index]) for row in offsets
        )
        shift = upper * (upperShift + side * upperCant) + lower * (lowerShift + side * lowerCant)
        clearance = max(0, min(1, (vertex.co.z - floor) / .003))
        vertex.co.z += max(shift * clearance, floor - vertex.co.z)

    for ring, station, profile in zip(rings, stations, profiles, strict=True):
        for vertex in ring:
            Adjust(vertex, station, profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station, stations, values) for values in profileColumns]
            Adjust(vertex, station, profile)
        part.data.update()


def MatchStockHeel(stockParts, sides):
    # Fit the visible lower turn of the heel. Keep its lateral offset and
    # the tip and bottom extrema used by the game model bounds.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood, sides)
    profileColumns = tuple(zip(*profiles, strict=True))
    floor = min(vertex.co.z for vertex in wood.data.vertices)
    heel = max(-vertex.co.y for vertex in wood.data.vertices)
    fitStations = (.148, .174, .192, .205, .222, .239, .255)
    offsets = (
        (0, 0, 0, 0, .00033, .00252, 0),
        (0, 0, -.0013, 0, -.00103, .0025, 0),
        (0, -.0013, 0, -.00035, 0, 0, 0),
        (0, 0, 0, .0042, .00149, 0, 0),
        (0, 0, 0, .00019, .0012, 0, 0),
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    def Adjust(vertex, station, centerX, halfWidth):
        if not fitStations[0] < station < fitStations[-1]:
            return
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        side = (x - centerX) / halfWidth
        index = bisect_right(fitStations, station) - 1
        blend = Ease((station - fitStations[index]) / (fitStations[index + 1] - fitStations[index]))
        sweep, twist, soleSweep, rise, cant = (
            row[index] + blend * (row[index + 1] - row[index]) for row in offsets
        )
        face = Ease((-.008 - y) / .032)
        sole = Ease((-.068 - y) / .038)
        tipClearance = 1 - Ease((z - .248) / .007)
        travel = tipClearance * (face * (sweep + side * twist) + sole * soleSweep)
        vertex.co.y -= min(travel, heel - z)
        height = Ease((y - floor) / .004) * face * (rise + side * cant)
        vertex.co.z += max(height, floor - y)

    for ring, station, (centerX, _, halfWidth, _) in zip(rings, stations, profiles, strict=True):
        for vertex in ring:
            Adjust(vertex, station, centerX, halfWidth)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            centerX = Interpolate(station, stations, profileColumns[0])
            halfWidth = Interpolate(station, stations, profileColumns[2])
            Adjust(vertex, station, centerX, halfWidth)
        part.data.update()


def MatchStockShoulder(exterior, stockParts, sides):
    # Resolve the curved wood under the receiver and the visible steel tang
    # using the two side photographs. Carry the local seams with the wood.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood, sides)
    profileColumns = tuple(zip(*profiles, strict=True))
    floor = min(vertex.co.z for vertex in wood.data.vertices)
    fitStations = (-.127, -.105, -.081, -.060, -.035, -.010, .017, .044)
    offsets = (
        (0, .002588, .00178, 0, 0, -.000552, -.000066, 0),
        (0, -.001793, 0, .000135, 0, 0, 0, 0),
        (0, 0, 0, 0, 0, -.000305, 0, 0),
        (0, .00344, .000333, .000225, 0, .00027, .000603, 0),
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    def Adjust(vertex, station, profile):
        if not fitStations[0] < station < fitStations[-1]:
            return
        centerX, centerY, halfWidth, halfHeight = profile
        side = max(-1, min(1, (vertex.co.x - centerX) / max(.001, halfWidth)))
        height = max(-1, min(1, (vertex.co.z - centerY) / max(.001, halfHeight)))
        upper = Ease((height - .05) / .95)
        lower = Ease((-height - .04) / .96)
        index = bisect_right(fitStations, station) - 1
        t = Ease((station - fitStations[index]) / (fitStations[index + 1] - fitStations[index]))
        high, low, highCant, lowCant = (
            row[index] + t * (row[index + 1] - row[index]) for row in offsets
        )
        lift = upper * (high + side * highCant) + lower * (low + side * lowCant)
        vertex.co.z += max(lift * Ease((vertex.co.z - floor) / .004), floor - vertex.co.z)

    for ring, station, profile in zip(rings, stations, profiles, strict=True):
        for vertex in ring:
            Adjust(vertex, station, profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station, stations, values) for values in profileColumns]
            Adjust(vertex, station, profile)
        part.data.update()

    tang = exterior.collection.objects["StockSteelTang"].data
    for vertex in tang.vertices:
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        weight = Ease((z + .126) / .028) * Ease((-.022 - y) / .027)
        side = max(-1, min(1, x / .022))
        height = max(-1, min(1, (y + .036) / .022))
        vertex.co.z -= .000225 * weight * height
        vertex.co.y += .002155 * weight * side
    tang.update()


def MatchStockWrist(stockParts, sides):
    # Fit the visible inner bend and underside together. The upper and lower
    # arcs need different lateral paths to match the opposing views.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood, sides)
    profileColumns = tuple(zip(*profiles, strict=True))
    floor = min(vertex.co.z for vertex in wood.data.vertices)
    fitStations = (-.080, -.058, -.034, -.011, .012, .033, .060, .086, .112, .133)
    offsetsMm = (
        (0, 0, .15, 0, -.1217, -.1681, -.1757, -.0815, 0, 0),  # upper rise
        (0, .1917, 0, -.772, -.6853, 1.5789, -1.001, -.4564, -.195, 0),  # lower rise
        (0, -.5098, -1.091, .6719, -.1322, -.5108, -.148, 0, 0, 0),  # upper cant
        (0, -1.1, .1838, 2.5219, 3.1732, 1.182, -.7283, -.1152, .1529, 0),  # lower cant
        (0, -1.4474, -4.754, -6.6718, -1.3796, -.9049, -.325, 0, 0, 0),  # upper lateral
        (0, -4.9548, -4.7832, -4.6023, -4.9189, -5.3665, -5.0292, -4.0957, -2.0041, 0),  # lower lateral
        (0, -.7836, -1.1559, 2.1227, 0, -.5666, -1.2319, -.6085, -.183, 0),  # upper sweep
        (0, -1.3322, -.3292, -.1617, 0, .1274, 0, 0, 0, 0),  # lower sweep
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    def Adjust(vertex, station, profile):
        if not fitStations[0] < station < fitStations[-1]:
            return
        x, y = vertex.co.x, vertex.co.z
        centerX, centerY, halfWidth, halfHeight = profile
        side = max(-1, min(1, (x - centerX) / max(.001, halfWidth)))
        height = (y - centerY) / max(.001, halfHeight)
        upper = Ease((height - .03) / .97)
        lower = Ease((-height - .03) / .97)
        index = bisect_right(fitStations, station) - 1
        weight = Ease((station - fitStations[index]) / (fitStations[index + 1] - fitStations[index]))
        high, low, highCant, lowCant, highLateral, lowLateral, highSweep, lowSweep = (
            .001 * (row[index] + weight * (row[index + 1] - row[index])) for row in offsetsMm
        )
        lift = upper * (high + side * highCant) + lower * (low + side * lowCant)
        vertex.co.z += max(lift * Ease((y - floor) / .005), floor - y)
        # Taper lateral movement toward the section's two extremities to
        # preserve the width without flattening the arc against either edge.
        lateral = upper * highLateral + lower * lowLateral
        limit = .42 * halfWidth
        vertex.co.x += max(-limit, min(limit, lateral)) * (1 - side * side)
        vertex.co.y -= upper * highSweep + lower * lowSweep

    for ring, station, profile in zip(rings, stations, profiles, strict=True):
        for vertex in ring:
            Adjust(vertex, station, profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station, stations, values) for values in profileColumns]
            Adjust(vertex, station, profile)
        part.data.update()


def MatchStockCrest(stockParts, sides):
    # Sweep the top curve to follow the right photo while keeping the left
    # contour and the plan-view width held by the neighboring sections.
    wood, *details = stockParts
    rings, stations, profiles = StockRingProfiles(wood, sides)
    profileColumns = tuple(zip(*profiles, strict=True))
    heel = max(-vertex.co.y for vertex in wood.data.vertices)
    fitStations = (.088, .111, .135, .160, .181, .205, .226, .241, .255)
    offsetsMm = (
        (0, 0, 0, 0, -.12, -.25, -.011, .188, 0),  # rise
        (0, .091, 0, 0, 0, .04, .09, .55, 0),  # cant
        (0, .002, -1.6, -.764, 0, -.3, -1.17, -2.1, 0),  # center arc
        (0, .12, -.16, -.09, .39, .06, .12, .12, 0),  # lateral drift
        (0, -1.182, -1.3, -1.05, -.25, .242, 3.77, 1.717, 0),  # sweep
        (0, -1.3, -.55, .12, -.25, -1.088, .135, .113, 0),  # sweep cant
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    def Adjust(vertex, station, profile):
        if not fitStations[0] < station < fitStations[-1]:
            return
        centerX, centerY, halfWidth, halfHeight = profile
        side = max(-1, min(1, (vertex.co.x - centerX) / max(.001, halfWidth)))
        crest = Ease(((vertex.co.z - centerY) / max(.001, halfHeight) - .32) / .68)
        centerWeight = 1 - side * side
        index = bisect_right(fitStations, station) - 1
        weight = Ease((station - fitStations[index]) / (fitStations[index + 1] - fitStations[index]))
        rise, cant, arc, shift, sweep, sweepCant = (
            .001 * (row[index] + weight * (row[index + 1] - row[index])) for row in offsetsMm
        )
        vertex.co.z += crest * (rise + side * cant + centerWeight * arc)
        lateralLimit = .46 * halfWidth
        vertex.co.x += max(-lateralLimit, min(lateralLimit, crest * shift)) * centerWeight
        vertex.co.y = max(-heel, vertex.co.y - crest * (sweep + side * sweepCant))

    for ring, station, profile in zip(rings, stations, profiles, strict=True):
        for vertex in ring:
            Adjust(vertex, station, profile)
    wood.data.update()
    for part in details:
        for vertex in part.data.vertices:
            station = -vertex.co.y
            profile = [Interpolate(station, stations, values) for values in profileColumns]
            Adjust(vertex, station, profile)
        part.data.update()


def ReseatStockHeelSeams(exterior, tree):
    # Reproject the narrow dark seams onto the finished wood. Keep each
    # section in one plane so its cap and the neighboring strip meet cleanly.
    acrossAxis = Vector((1, 0, 0))
    sides = 12
    for side, name in ((-1, "StockJointLeftHeel"), (1, "StockJointRightHeel")):
        mesh = exterior.collection.objects[name].data
        points = list(mesh.vertices)
        rings = [points[i:i + sides] for i in range(0, len(points), sides)]
        centers = [sum((v.co for v in ring), Vector()) / sides for ring in rings]
        if centers[-1].z >= centers[-2].z:
            # Continue the visible turn through the tip of the seam.
            centers[-1] = centers[-2].lerp(centers[-3], -.7)
        direction = -side * acrossAxis
        for i, (center, ring) in enumerate(zip(centers, rings, strict=True)):
            prior = centers[max(0, i - 1)]
            following = centers[min(len(centers) - 1, i + 1)]
            normal = (following - prior).cross(acrossAxis).normalized()
            taper = .72 if i in (0, len(centers) - 1) else 1
            for j, vertex in enumerate(ring):
                angle = j * math.tau / sides
                point = center + normal * (.00065 * taper * math.sin(angle))
                origin = Vector((side * .2, point.y, point.z))
                surface, _, _, _ = tree.ray_cast(origin, direction, .4)
                if surface is None:
                    raise ValueError(f"Type11 {name} reaches beyond its finished wood surface")
                point.x = surface.x + taper * (.00084 * math.cos(angle) - side * .00043)
                vertex.co = point
        mesh.update()
        mesh.set_sharp_from_angle(angle=math.radians(53))


def BuildStockFittings(exterior, wood):
    # Register the distinct left plate and right loop to the finished stock.
    # Each visible piece is seated against the wood after the silhouette fit.
    wood.data.calc_loop_triangles()
    tree = BVHTree.FromPolygons(
        [vertex.co for vertex in wood.data.vertices],
        [tuple(face.vertices) for face in wood.data.loop_triangles],
        all_triangles=True,
    )
    ReseatStockHeelSeams(exterior, tree)

    def Seat(part, side):
        direction = Vector((-side, 0, 0))
        for vertex in part.data.vertices:
            origin = Vector((side * .2, vertex.co.y, vertex.co.z))
            contact, _, _, _ = tree.ray_cast(origin, direction, .4)
            if contact is None:
                raise ValueError(f"Type11 {part.name} reaches beyond the stock")
            vertex.co.x += contact.x
        part.data.update()

    leftPlate = SidePlate(exterior, "StockLeftInset", "StockInsetPlate",
                         [(.11941,-.06037),(.12559,-.05417),(.15425,-.05313),
                          (.16166,-.05440),(.16661,-.05815),(.16788,-.06563),
                          (.16180,-.07187),(.12952,-.07170),(.12198,-.06788)],
                         -.00069,.0010,radius=.003,bevel=.00038,steps=2,facets=1)
    Seat(leftPlate, -1)

    rightPlate = SidePlate(exterior, "StockRightInset", "StockHardware",
                           [(.14897,-.06901),(.14020,-.06280),(.12651,-.06148),
                            (.11902,-.05775),(.10660,-.05890),(.09807,-.06385),
                            (.09583,-.07623),(.10087,-.08609),(.11698,-.08616),
                            (.12556,-.08124),(.13926,-.08134),(.14788,-.07766)],
                           -.0011,.00054,radius=.0019,bevel=.00038,steps=2,facets=1)
    Seat(rightPlate, 1)

    outer = RoundedOutline(
        [(.12529,-.06393),(.12027,-.05899),(.10785,-.05891),
         (.10049,-.06260),(.09820,-.07494),(.10202,-.08359),
         (.11445,-.08489),(.12310,-.08247),(.12548,-.07751)],.00175,2)
    inner = RoundedOutline(
        [(.11908,-.06512),(.11409,-.06264),(.10788,-.06382),
         (.10418,-.06749),(.10429,-.07489),(.10684,-.07862),
         (.11306,-.07867),(.11801,-.07746),(.11917,-.07252)],.00110,2)
    vertices = []
    for x, inset in ((.00029,.07),(.00123,0),(.00161,.10),
                     (.00161,.89),(.00125,1),(.00029,.96)):
        for edge, bore in zip(outer, inner, strict=True):
            z, y = edge.lerp(bore, inset)
            vertices.append((x, y, z))
    count = len(outer)
    faces = []
    for start in range(0, len(vertices), count):
        stop = (start + count) % len(vertices)
        for j in range(count):
            k = (j + 1) % count
            faces.append((start + j, start + k, stop + k, stop + j))
    loop = BuildPart(exterior, "StockRightInsetLoop", "StockFittingSteel", vertices, faces)
    Seat(loop, 1)

    for side, name, z, y, radius, height in (
        (-1, "StockLeftInsetFastenerFront", .13191, -.06296, .0019, .00094),
        (-1, "StockLeftInsetFastenerRear", .15800, -.06187, .0018, .00094),
        (1, "StockRightInsetFastener", .13908, -.07266, .0028, .00115),
        (-1, "StockHeadLeft1", .18771, -.06323, .0030, .00069),
        (1, "StockHeadRight1", .17076, -.07567, .0040, .00077),
    ):
        # These small caps read as worn fastener faces at inspection distance.
        head = Tube(exterior, name, "StockFittingSteel" if "Inset" in name else "StockHardware",
                    [(side * -.00055,y,z,radius*.84),
                     (side * (height-.00028),y,z,radius),
                     (side * height,y,z,radius*.78)],sides=12)
        Seat(head, side)


def BuildStock(exterior):
    # z, upper and lower silhouette, side offset and half width in the game frame.
    measured = [
        (-.157,-.026,-.049,.000,.01), (-.145,-.01935,-.041,.001,.015),
        (-.126,-.02574,-.054,.003,.02), (-.104,-.03199,-.06707,.005,.023),
        (-.079,-.03993,-.0824,.005,.024), (-.054,-.0506,-.09326,.006,.023),
        (-.031,-.06148,-.09947,.01,.022), (-.006,-.0605,-.10985,.024,.021),
        (.018,-.049,-.1145,.037,.02), (.043,-.0325,-.12,.049,.019),
        (.067,-.01025,-.1205,.051,.019), (.088,.0045,-.1201,.051,.02),
        (.104,.0075,-.1198,.052,.021), (.13,.0092,-.1205,.052,.021),
        (.162,.0088,-.1222,.052,.021), (.18,.0083,-.1215,.053,.021),
        (.194,.0077,-.114,.054,.0195), (.204,.0062,-.089,.054,.019),
        (.215,.0041,-.0536,.054,.0175), (.228,.0044,-.031,.054,.016),
        (.246,.0047,-.01645,.054,.011), (.255,.0013,-.0101,.054,.006),
    ]
    rings=BlendedSections(measured,3)
    sides=44
    vertices=[]
    for z,upper,lower,axis,width in rings:
        for index in range(sides):
            angle=index*math.tau/sides
            x,y=math.cos(angle),math.sin(angle)
            vertices.append((axis+math.copysign(abs(x)**.58,x)*width,
                             (upper+lower)/2 + math.copysign(abs(y)**.85,y)*(upper-lower)/2,z))
    faces=[tuple(reversed(range(sides)))]
    for i in range(len(rings)-1):
        for j in range(sides):
            a=i*sides+j
            b=i*sides+(j+1)%sides
            faces.append((a,b,b+sides,a+sides))
    faces.append(tuple((len(rings)-1)*sides+k for k in range(sides)))
    wood = BuildPart(exterior, "StockLoft", "StockWood", vertices, faces)

    positions = [ring[0] for ring in rings]
    stockParts = [wood]

    def StockSection(z):
        i = min(len(rings)-2, max(0, bisect_right(positions, z)-1))
        first, second = rings[i], rings[i+1]
        t = (z-first[0])/(second[0]-first[0])
        return tuple(a+(b-a)*t for a,b in zip(first[1:],second[1:]))

    def AtSurface(side, z, y, clearance=0):
        upper, lower, axis, width = StockSection(z)
        height = max(lower + clearance, min(upper - clearance, y))
        normalized = abs(2*height-upper-lower)/(upper-lower)
        across = (1-min(1, normalized)**(2/.85))**(.58/2)
        return axis + side*across*width, height

    # The hardware and the shallow visible wood joints follow the same stock
    # surface. The two broad side panels leave different wear lines.
    seams = (
        (-1, "LeftCheek", [(.093,.0028),(.086,-.0216),(.079,-.0352),(.068,-.0464),
                           (.065,-.059),(.065,-.084),(.067,-.102),(.079,-.108),(.094,-.113)]),
        (-1, "LeftHeel", [(.235,.0028),(.224,-.0167),(.211,-.0290),(.194,-.0413),
                          (.186,-.0536),(.194,-.0700),(.200,-.0850),(.202,-.0990)]),
        (1, "RightCheek", [(.078,-.0031),(.067,-.0205),(.055,-.032),(.043,-.044),
                           (.038,-.058),(.037,-.079),(.040,-.092),(.049,-.100),(.064,-.106)]),
        (1, "RightHeel", [(.235,-.0051),(.224,-.0195),(.211,-.0290),(.193,-.0397),
                          (.186,-.0483),(.185,-.060),(.190,-.076),(.195,-.091),(.193,-.104)]),
    )
    for side, tag, path in seams:
        samples = BlendedSections([(i,z,y) for i,(z,y) in enumerate(path)], 3)
        sweep = []
        for _, z, y in samples:
            x, y = AtSurface(side, z, y, .0018)
            sweep.append((x-side*.00048, y, z, .00067))
        stockParts.append(Tube(exterior, "StockJoint"+tag, "StockSeam", sweep,
                               sides=12, widthScale=1.35))

    for side, tag, y in ((-1, "Left", -.085), (1, "Right", -.079)):
        z, radius = .054, .0021
        x, y = AtSurface(side, z, y)
        stockParts.append(Tube(exterior, f"StockHead{tag}0", "StockHardware",
                               [(x-side*.0016,y,z,radius*.83),(x+side*.00025,y,z,radius),
                                (x+side*.00065,y,z,radius*.76)],sides=24))

    # Both profiles show a slanted lower heel. Keep the upper shoulder and
    # the stock-to-receiver opening, and carry their inlaid details with the wood.
    stations = (.154,.179,.195,.207,.219,.236,.255)
    heelDepth = (0,.0035,0,-.0085,-.0086,-.0064,0)
    heelRise = (0,0,0,.006,.0035,.0011,0)
    faceRise = (0,.006,.0105,.0075,.0035,.0009,0)
    faceDepth = (0,-.004,-.0095,-.0095,-.0018,.0011,0)
    heelLean = (0,-.0055,-.012,-.012,-.0075,-.0035,0)

    # Small crown and cheek offsets leave the stock centerline and furniture
    # attachment unchanged while following the opposing side photographs.
    stockStations = (.040,.082,.139,.190,.209,.236,.255)
    crownTwist = (0,0,-.0015,.0015,.0015,-.0015,0)
    crownRise = (0,0,0,-.0014,.0007,0,0)
    soleRise = (0,.0015,0,0,0,0,0)
    sideSlope = (0,.003,.0035,.0015,0,-.0007,0)
    crownDepth = (0,-.0015,-.0015,-.0007,.0007,0,0)
    soleDepth = (0,-.0007,-.0008,0,.0007,0,0)

    # The top of the cheek follows the cast-off toward the right. This
    # correction only reaches the raised wood above the cheek break.
    capStations = (.061,.101,.142,.184,.224,.255)
    capRise = (0,-.00336,.00030,-.00193,0,0)
    capCant = (0,.0035,0,.00336,.0035,0)
    capOffset = (0,.007,.00238,.0083,.00543,0)
    for part in stockParts:
        for vertex in part.data.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            upper, lower, axis, halfWidth = StockSection(z)
            face = max(-1, min(1, (x-axis)/halfWidth))
            height = max(-1, min(1, (2*y-upper-lower)/(upper-lower)))
            crown = max(0, (height-.22)/.78)
            sole = max(0, (-height-.22)/.78)
            butt = max(0, min(1, (z-.023)/.060))
            heel = max(0, min(1, (-.026-y)/.080))
            neck = max(0, min(1, (-.092-z)/.065))
            neck = neck*neck*(3-2*neck)
            shoulder = max(-1, min(1, (y+.039)/.020))
            clearance = max(-1, min(1, (y+.032)/.020))
            neckSide = max(-1, min(1, (x-.005)/.018))
            cap = max(0, (height-.25)/.75)
            vertex.co.x += (heel*Interpolate(z, stations, heelLean)
                            + butt*height*(1-face*face)*Interpolate(z, stockStations, crownTwist)
                            + cap*(1-face*face)*Interpolate(z, capStations, capOffset))
            vertex.co.z += (heel*(Interpolate(z, stations, heelRise)
                                  + face*Interpolate(z, stations, faceRise))
                            + neck*(-.006+.006*clearance)
                            + butt*(crown*Interpolate(z, stockStations, crownRise)
                                    + sole*Interpolate(z, stockStations, soleRise)
                                    + face*max(crown,sole)*Interpolate(z, stockStations, sideSlope))
                            + cap*(Interpolate(z, capStations, capRise)+face*Interpolate(z, capStations, capCant)))
            vertex.co.y -= (heel*(Interpolate(z, stations, heelDepth)
                                  + face*Interpolate(z, stations, faceDepth))
                            + neck*(.0078+.0018*(shoulder+neckSide))
                            + butt*(crown*Interpolate(z, stockStations, crownDepth)
                                    + sole*Interpolate(z, stockStations, soleDepth)))
        part.data.update()
    MatchStockSilhouette(stockParts, sides)
    MatchStockCrown(stockParts, sides)
    MatchStockOuterRim(stockParts, sides)
    MatchStockNeck(stockParts, sides)
    MatchStockHeel(stockParts, sides)
    MatchStockShoulder(exterior, stockParts, sides)
    MatchStockWrist(stockParts, sides)
    MatchStockCrest(stockParts, sides)
    BuildStockFittings(exterior, wood)


def BuildFrontSightHood(exterior):
    # The museum frame has a visible opening when seen from the front quarter.
    # The exposed blade above the frame remains a separate part.
    shell = RoundedOutline([
        (.009,.0515),(.030,.0515),(.030,.0645),
        (.0277,.0677),(.0117,.0677),(.009,.0645),
    ], .0018, 3)
    opening = RoundedOutline([
        (.012,.0550),(.0272,.0550),(.0272,.0626),
        (.0257,.0647),(.0136,.0647),(.012,.0627),
    ], .00115, 3)
    planes = (
        (shell,-.7477,0), (shell,-.7487,.11), (opening,-.7487,.11),
        (opening,-.7477,0), (opening,-.7394,0), (opening,-.7384,.11),
        (shell,-.7384,.11), (shell,-.7394,0),
    )
    count = len(shell)
    vertices = []
    for outline, z, bevel in planes:
        opposite = opening if outline is shell else shell
        for start, end in zip(outline, opposite, strict=True):
            x, y = start.lerp(end, bevel)
            vertices.append((x,y,z))
    faces = []
    for axis in range(len(planes)):
        a,b = axis*count, ((axis+1)%len(planes))*count
        for i in range(count):
            j = (i+1)%count
            faces.append((a+i,a+j,b+j,b+i))
    BuildPart(exterior, "FrontSightHood", "ContactSteel", vertices, faces)


def BuildFront(exterior):
    body = "body"
    exterior.Profile("ForwardBarrelExterior",body,"TubeSteel",
                     [(-.845,.0004),(-.845,.0076),(-.843,.0083),(-.817,.0085),
                      (-.793,.0084),(-.760,.0094),(-.744,.0132),(-.720,.0160),
                      (-.704,.0145),(-.425,.0150),(-.397,.0165),(-.374,.0185),(-.358,.0187)],
                     sides=62)
    # The tight narrow rolls at the front and wider heat-sink shoulders are visible in both photos.
    for i in range(22):
        z=-.841 + .071*i/21
        r=.0094 + i*.000036
        exterior.Profile(f"FrontSurfaceRib{i:02d}",body,"FinSteel",
                         [(z-.0010,.0077),(z-.00061,r-.0004),(z-.00029,r),(z+.00027,r),
                          (z+.00058,r-.0004),(z+.00095,.0077)],sides=20)
    # Both photographs resolve the same sequence of thirty large shoulders.
    rimStations = (-.711,-.647,-.576,-.514,-.457,-.426)
    upperRims = (.003,.00225,.0015,0,-.0015,-.00075)
    lowerRims = (-.00525,-.00525,-.00525,-.00525,-.00525,-.00375)
    for i in range(30):
        fraction = i/29
        z = -.710 + .2845*fraction
        width = .00225
        chest = .0210 + .0017*fraction
        profile=[(z-width,.0143),(z-.00165,.0182),(z-.00111,chest-.0010),
                 (z-.00057,chest-.00023),(z+.00005,chest),
                 (z+.00076,chest-.00032),(z+.00122,chest-.0012),
                 (z+.00170,.0182),(z+width,.0146)]
        stations = (-.712, -.640, -.540, -.404)
        spread = Interpolate(z, stations, (.033, .1008, .0612, .0612))
        drop = Interpolate(z, stations, (-.0014, -.0046, -.0050, -.0050))
        rows = [(position, radius*(1 + spread*max(0, (radius-.0146)/(chest-.0146))))
                for position, radius in profile]
        ring = exterior.Profile(f"CoolingShoulder{i:02d}", body, "FinSteel", rows, sides=36)
        # Retain the fit at the tube and shape the exposed cooling shoulders.
        for vertex in ring.data.vertices:
            radius = math.hypot(vertex.co.x, vertex.co.z-.035)
            shoulder = min(1, max(0, (radius-.0146)/(chest-.0146)))
            vertex.co.z += drop*shoulder
        heights = [vertex.co.z for vertex in ring.data.vertices]
        center = (min(heights)+max(heights))/2
        for vertex in ring.data.vertices:
            height = vertex.co.z-center
            zAtRim = -vertex.co.y
            vertical = max(-1, min(1, height/.023))
            exposed = max(0, min(1, (math.hypot(vertex.co.x, height)-.0138)/.008))
            upper = Interpolate(zAtRim, rimStations, upperRims)
            lower = Interpolate(zAtRim, rimStations, lowerRims)
            vertex.co.z += exposed*((1+vertical)*upper+(1-vertical)*lower)/2
        ring.data.update()

    exterior.Profile("FrontBand",body,"ContactSteel",
                     [(-.770,.010),(-.766,.015),(-.762,.019),(-.753,.020),
                      (-.745,.018),(-.741,.013),(-.738,.011)],sides=46,y=.03695)
    exterior.Profile("ReceiverBarrelShoulder",body,"TubeSteel",
                     [(-.406,.0146),(-.400,.0191),(-.393,.0231),
                      (-.368,.0231),(-.361,.020),(-.358,.0150)],sides=48)
    collar = SidePlate(exterior,"FrontCollarYoke","ReceiverSteel",
                       [(-.764,.032),(-.757,.046),(-.741,.044),(-.730,.024),
                        (-.731,-.0054),(-.737,-.014),(-.755,-.012),(-.765,-.002)],
                       -.021,.021,radius=.0038,bevel=.002,steps=5,facets=3)
    for vertex in collar.data.vertices:
        shoulder = max(0, min(1, (vertex.co.z+.010)/.058))
        vertex.co.y -= .0052*shoulder
        vertex.co.z += .0007-.0037*shoulder
        side = max(-1, min(1, vertex.co.x/.021))
        mid = max(0, min(1, (vertex.co.z+.012)/.052))
        lower = max(0, min(1, (.020-vertex.co.z)/.036))
        vertex.co.z += mid*(-.00375+.0045*side)
        vertex.co.y -= .0045*mid-.003*lower+side*(-.0015*mid+.00225*lower)
        high = max(0, min(1, (vertex.co.z+.009)/.055))
        low = max(0, min(1, (.021-vertex.co.z)/.036))
        vertex.co.z -= .00047*high
        vertex.co.y -= low*(.00047+.00133*side)+.0026*high
    collar.data.update()
    SidePlate(exterior,"FrontSightBase","ContactSteel",
              [(-.75097,.04403),(-.73197,.04403),(-.73197,.05303),(-.73597,.05803),
               (-.74497,.05803),(-.74897,.05403)],.009,.025,radius=.0014,bevel=.0014)
    BuildFrontSightHood(exterior)
    crown = SidePlate(exterior,"FrontSightCrown","ContactSteel",
                      [(-.747,.057),(-.739,.057),(-.739,.066),(-.742,.069),(-.746,.066)],
                      .0155,.022,radius=.00085,bevel=.00065,steps=4)
    # Narrow the portion seen through the hood while keeping the crown above it.
    for vertex in crown.data.vertices:
        stem = max(0, min(1, (.0656-vertex.co.z)/.0086))
        vertex.co.x = .019+(vertex.co.x-.019)*(1-.65*stem)
        vertex.co.y = .7426+(vertex.co.y-.7426)*(1-.182*stem)
    crown.data.update()
    for side,tag in ((-1,"Left"),(1,"Right")):
        x=side*.019
        height=.0093 if side<0 else -.00175
        leg = Tube(exterior,"FoldedSupport"+tag,"TubeSteel",
                   [(x,.000,-.746,.006),(x,.002,-.733,.0062),
                    (x*1.21,height,-.701,.0045),(x*1.26,height-.002,-.595,.0046),
                    (x*1.17,height-.004,-.467,.0048),(x,height-.010,-.371,.005),
                    (x,height-.015,-.336,.0048)],sides=30)
        foot = SidePlate(exterior,"FoldedFoot"+tag,"ContactSteel",
                         [(-.367,-.008),(-.349,-.008),(-.330,-.004),(-.316,-.010),
                          (-.319,-.018),(-.332,-.025),(-.351,-.023),(-.369,-.018)],
                         x-.0057,x+.0057,radius=.0025,bevel=.0018)
        # Seat the folded legs closer to the cooler in the right side photo.
        # Keep the small rear patch under the support hand near its fitted pose.
        rise = (.0035,0,0,0) if side < 0 else (.0020,0,.0055,.0025)
        tuck = (0,-.002,0,0) if side < 0 else (0,-.003,-.0015,0)
        for part in (leg, foot):
            for vertex in part.data.vertices:
                z = -vertex.co.y
                contact = Interpolate(z, (-.515,-.462,-.390,-.355), (1,.25,.25,1))
                vertex.co.z += contact*Interpolate(z, (-.750,-.685,-.530,-.336), rise)
                vertex.co.x += contact*Interpolate(z, (-.751,-.681,-.522,-.337), tuck)
            part.data.update()
    Tube(exterior,"FrontCollarPin","ContactSteel",
         [(-.027,-.0058,-.7492,.0034),(-.024,-.0058,-.7492,.0043),
          (.024,-.0058,-.7492,.0043),(.027,-.0058,-.7492,.0034)],sides=28)


def MatchGuardRim(vertices, count):
    # The bevel and side surfaces share angular samples around the opening.
    # Pairing the original corner indexes instead folds the leading bevel over itself.
    fitStations = (0,2,4,6.5,9,11.5,13.5,15)
    offsets = (
        (0,.00307,.00418,.00352,.0027,0,0,0),
        (0,.00682,.00409,-.0021,-.00002,0,-.00056,0),
        (0,-.00104,-.0004,-.00229,-.0027,0,.00088,0),
        (0,.0062,.0062,.00229,.00188,0,.00035,0),
        (0,-.00094,.00246,.00105,-.00019,0,.0033,0),
        (0,0,-.00291,-.00089,.00114,-.00009,-.00186,0),
        (0,-.00286,.0053,.00304,.00092,-.00058,-.00212,0),
        (0,0,0,0,0,.00092,.00186,0),
        (0,-.00041,-.00328,-.00581,.00018,-.00132,-.0074,0),
    )
    centerY, centerZ = (-.0413821914,-.166033379)
    sections = [vertices[start:start+count] for start in range(0,len(vertices),count)]
    fitted = []
    for index, ring in enumerate(sections):
        inner = 2 <= index <= 5
        left = index < 4
        adjusted = []
        for point, (x,y,z) in enumerate(ring):
            station = point*fitStations[-1]/count
            delta = [Interpolate(station,fitStations,row) for row in offsets]
            base = 4 if inner else 0
            y += delta[base]+left*delta[base+2]
            z += delta[base+1]+left*delta[base+3]
            adjusted.append((x+delta[8],y,z))
        fitted.append(adjusted)

    def AtAngle(ring, rayY, rayZ):
        farthest = 0
        point = None
        for a,b in zip(ring,ring[1:]+ring[:1]):
            edgeY, edgeZ = b[1]-a[1],b[2]-a[2]
            det = rayY*edgeZ-rayZ*edgeY
            if abs(det)<1e-15:
                continue
            fromY, fromZ = a[1]-centerY,a[2]-centerZ
            alongRay = (fromY*edgeZ-fromZ*edgeY)/det
            alongEdge = (fromY*rayZ-fromZ*rayY)/det
            if alongRay>farthest and -.0000001<=alongEdge<=1.0000001:
                farthest = alongRay
                t = min(1,max(0,alongEdge))
                point = Vector(tuple(x+(y-x)*t for x,y in zip(a,b,strict=True)))
        if point is None:
            raise ValueError("Type11 guard profile misses a bevel sample")
        return point

    count = 72
    rays = [(math.cos(a),math.sin(a)) for a in ((i+.5)*math.tau/count for i in range(count))]
    # Blend back to the current silhouette along the inner shoulder near the grip.
    blend = [min(1,max(0,(max(21-i,i-22)-1)/3)) for i in range(count)]
    template = [AtAngle(ring,*ray) for ring in sections for ray in rays]
    samples = [point.lerp(AtAngle(ring,*ray),weight)
               for ring, source in zip(fitted,range(0,len(template),count),strict=True)
               for point, ray, weight in zip(template[source:source+count],rays,blend,strict=True)]
    RefineGuardFront(samples, rays, centerY, centerZ)
    return samples,template,count


def RefineGuardFront(samples, rays, centerY, centerZ):
    # Keep the established attachment and the silhouette beside the trigger.
    # Fit the lower front sweep on both sides with a shared aperture wall.
    stations = (2, 10, 18, 26, 34, 42, 50, 58, 66, 72)
    offsets = (
        (0, -.00504, -.00289, -.000872131, .0002022035, -.00474, .0001688962, .0000785739, -.0004410583, 0),
        (0, -.0045694339, -.0012016783, .0019796563, .0020904095, .0012941376, .0004564384, .00468, -.0016037853, 0),
        (0, .0011924758, .0006937984, .000324625, .0000993396, -.000435039, -.0016549305, -.0003435317, .0008803112, 0),
        (0, -.0019912469, -.0012372813, -.0005230682, -.0003013765, -.0000321472, .0003024583, -.0011318582, -.0049785948, 0),
        (0, -.00365, -.00365, -.00365, -.00113, .0028371374, -.00303, -.00365, -.00365, 0),
        (0, .00302, .001233927, -.0005168022, .0014837333, -.0022968866, -.0002165986, -.0007127655, -.0004800125, 0),
    )
    outside = (0, 1, 6, 7)
    inside = (3, 2, 5, 4)
    side = (.78, 1, 1, .74, -.74, -1, -1, -.78)
    count = len(rays)
    for j, (rayY, rayZ) in enumerate(rays):
        station = max(0, bisect_right(stations, j) - 1)
        t = max(0, (j - stations[station]) / (stations[station + 1] - stations[station]))
        factor = t * t * (3 - 2 * t)
        outer, inner, outerCant, innerCant, shiftX, sweep = (
            row[station] + factor * (row[station + 1] - row[station]) for row in offsets
        )
        indices = [ring * count + j for ring in range(len(side))]
        points = [samples[i] for i in indices]
        radius = [(p.y - centerY) * rayY + (p.z - centerZ) * rayZ for p in points]
        depth = [max(0, min(1, (-.024 - p.y) / .014)) for p in points]
        delta = [
            depth[i] * (outer + side[i] * outerCant if i in outside else inner + side[i] * innerCant)
            for i in range(len(side))
        ]
        for a, b in zip(outside, inside, strict=True):
            width = radius[a] - radius[b]
            minimum = max(.00035, min(.00165, .63 * width))
            delta[b] -= max(0, minimum - (width + delta[a] - delta[b]))
        for ring, point in enumerate(points):
            turn = depth[ring] * sweep
            target = point + Vector((depth[ring] * shiftX,
                                     delta[ring] * rayY - turn * rayZ,
                                     delta[ring] * rayZ + turn * rayY))
            weight = max(0, min(1, (-.147 - max(point.z, target.z)) / .012))
            samples[indices[ring]] = point.lerp(target, weight * weight * (3 - 2 * weight))


def BuildGuard(exterior):
    """Loft a rounded steel outline around the visible guard opening."""
    outside = RoundedOutline([
        (-.1845,-.01275), (-.1655,-.01), (-.1375,-.013), (-.11075,-.01425), (-.097,-.0185),
        (-.10225,-.028), (-.11425,-.042), (-.12475,-.05475), (-.13525,-.0605), (-.1525,-.061),
        (-.16675,-.05925), (-.1775,-.0565), (-.1815,-.0485), (-.1815,-.035), (-.1805,-.0255),
    ], .0026, 3)
    inside = RoundedOutline([
        (-.17882,-.0295), (-.17239,-.028), (-.16405,-.029), (-.14891,-.026), (-.13605,-.028),
        (-.12923,-.032), (-.12923,-.038), (-.13377,-.045), (-.14059,-.05), (-.15195,-.05325),
        (-.16407,-.055), (-.17466,-.0545), (-.17509,-.049), (-.17586,-.043), (-.17673,-.036),
    ], .0020, 3)
    # Keep the cutout open from both sides. The inner and outer strips
    # meet the side flats with a shallow rounded shoulder.
    rings = (
        (outside,-.008,0), (outside,-.0105,.09), (inside,-.0105,.09),
        (inside,-.008,0), (inside,.008,0), (inside,.0105,.09),
        (outside,.0105,.09), (outside,.008,0),
    )
    count = len(outside)
    vertices = []
    # The left exterior rim rises into a rounded leading edge in the side plate.
    rimStations = (-.190,-.167,-.140,-.106)
    leftRise = (.00781,-.0002,-.00082,.00049)
    leftDepth = (.0003,-.00295,.00059,.0077)
    for outline, x, bevel in rings:
        inner = outline is inside
        near = outside if inner else inside
        left = (.0105-x)/.021
        for point, partner in zip(outline, near, strict=True):
            z, y = point.lerp(partner, bevel)
            # The inner shoulder narrows on the left of the visible opening.
            lower = max(0, min(1, (-.016-y)/.034))
            lower = lower*lower*(3-2*lower)
            along = max(-1, min(1, (z+.145)/.040))
            throat = max(-1, min(1, (y+.041)/.014))
            newZ = z+lower*(.0046-.0018*left+.007*along)
            newY = y+lower*(.0018-.0007*left)
            if inner:
                newZ -= lower*(.0035+.0018*left)
                newY -= .0035*left*throat
            depth = max(0, min(1, (-.010-newY)/.040))
            front = max(0, min(1, (-.153-newZ)/.039))
            lowerFront = front*max(0, min(1, (-.022-newY)/.039))
            curve = max(-1, min(1, (newY+.040)/.014))
            openingArc = max(-1, min(1, (newY+.043)/.013))
            alongRim = max(0, min(1, (newZ+.193)/.083))-.5
            raisedY = newY + left*depth*Interpolate(newZ, rimStations, leftRise) - .00038*lowerFront
            raisedZ = newZ + left*depth*Interpolate(newZ, rimStations, leftDepth) - .00198*lowerFront
            if inner:
                raisedY += .00098*left*curve + .00013*openingArc
                raisedZ += left*depth*(-.00082-.00288*alongRim)
            shiftedX = x - .004*left - .00239*lowerFront
            vertices.append((shiftedX,raisedY,raisedZ))

    vertices, template, count = MatchGuardRim(vertices, count)

    # Each bevel plane must leave a solid wall around its aperture.
    for shell, aperture in ((0,3),(1,2),(7,4),(6,5)):
        wall = [Vector(v[1:]) for v in vertices[shell*count:(shell+1)*count]]
        opening = [Vector(v[1:]) for v in vertices[aperture*count:(aperture+1)*count]]
        if any(intersect_line_line_2d(a,b,c,d) is not None
               for a,b in zip(wall, wall[1:]+wall[:1])
               for c,d in zip(opening, opening[1:]+opening[:1])):
            raise ValueError("Type11 guard aperture crosses its outer wall")

    faces = []
    for ring in range(len(rings)):
        start = ring*count
        end = (ring+1)%len(rings)*count
        for i in range(count):
            j = (i+1)%count
            a,b,c,d = start+i,start+j,end+j,end+i
            if (template[a]-template[c]).length_squared>(template[b]-template[d]).length_squared:
                faces.extend(((a,b,d),(b,c,d)))
            else:
                faces.extend(((a,b,c),(a,c,d)))
    guard = BuildPart(exterior, "TriggerGuardLoop", "ReceiverSteel", vertices, faces)
    guard.data.calc_loop_triangles()
    triangles = [tuple(item.vertices) for item in guard.data.loop_triangles]
    tree = BVHTree.FromPolygons([vertex.co for vertex in guard.data.vertices],triangles,all_triangles=True)
    if any(a<b and not set(triangles[a]).intersection(triangles[b]) for a,b in tree.overlap(tree)):
        raise ValueError("Type11 guard bevel intersects itself")
    for face in guard.data.polygons:
        if abs(face.normal.x) > .995:
            face.use_smooth = False


def BuildReceiver(exterior):
    SidePlate(exterior,"ReceiverCasting","ReceiverSteel",[
        (-.396,.033),(-.376,.052),(-.351,.062),(-.300,.067),(-.240,.068),
        (-.188,.065),(-.137,.061),(-.094,.059),(-.051,.054),(-.036,.045),
        (-.036,.033),(-.034,.024),(-.035,.005),(-.040,-.009),
        (-.033,-.013),(-.148,-.014),(-.248,-.017),(-.320,-.019),(-.372,-.014),(-.396,.001),
    ],-.026,.028,radius=.0048,bevel=.0024,steps=6,facets=3)
    SidePlate(exterior,"ReceiverCrown","ReceiverSteel",
              [(-.351,.053),(-.318,.064),(-.285,.068),(-.222,.069),
               (-.149,.062),(-.045,.059),(-.031,.050),(-.046,.043),(-.322,.043)],
              -.021,.025,radius=.0025,bevel=.0028,steps=5,facets=3)
    for side,tag in ((-1,"Left"),(1,"Right")):
        x0,x1=sorted((side*.024,side*.034))
        web=[(-.377,.012),(-.351,.020),(-.253,.024),(-.170,.022),(-.052,.021),
             (-.025,.014),(-.022,.003),(-.040,-.013),(-.356,-.016),(-.384,-.006)]
        if side > 0:
            web=[(z-max(0,z+.061)*.31,y) for z,y in web]
        SidePlate(exterior,tag+"LowerWeb","ReceiverSteel",web,
                  x0,x1,radius=.0022,bevel=.00125)
        SidePlate(exterior,tag+"ReceiverUpperRail","ContactSteel",
                  [(-.364,.043),(-.341,.053),(-.260,.056),(-.142,.052),
                   (-.046,.049),(-.030,.044),(-.044,.034),(-.350,.034)],
                  x0,x1, radius=.0018,bevel=.0009)
        trim=[(-.302,.031),(-.280,.034),(-.066,.031),(-.048,.027),
              (-.048,.013),(-.062,.010),(-.277,.011),(-.301,.014)]
        SidePlate(exterior, tag+"RecessBorder", "TubeSteel", trim,
                  *sorted((side*.0253,side*.030)), radius=.0026, bevel=.0010)
        relief = [(-.292,.025),(-.282,.028),(-.079,.027),
                  (-.066,.023),(-.064,.017),(-.074,.015),(-.283,.017),(-.293,.020)]
        if side > 0:
            relief = [(z+.010,y-.002) for z,y in relief]
        SidePlate(exterior, tag+"RecessRelief", "ReceiverSteel", relief,
                  *sorted((side*.029,side*.033)), radius=.0018, bevel=.0011, steps=2)
        endPlate=[(-.060,.043),(-.035,.044),(-.024,.038),(-.019,.031),
                  (-.020,.020),(-.026,.000),(-.041,-.006),(-.062,-.003)]
        if side > 0:
            endPlate = [(z-max(0,z+.052)*.38,y-.0015) for z,y in endPlate]
        SidePlate(exterior,tag+"RearEndPlate","HopperSteel",endPlate,
                  *sorted((side*.027,side*.040)),radius=.0031,bevel=.00155)
        for i,(y,z,r) in enumerate(((.026,-.030,.005),(.004,-.054,.0040),(.054,-.178,.0053),(.018,-.331,.0037))):
            Tube(exterior,f"{tag}Fastener{i}","ContactSteel",
                 [(side*.031,y,z,r*.85),(side*.034,y,z,r),(side*.038,y,z,r*.83)],sides=30)

    # At the right forward face the museum side view resolves two steel lips
    # and the recessed face between them.
    SidePlate(exterior,"RightForwardLipUpper","ReceiverSteel",
              [(-.332,.041),(-.316,.048),(-.268,.047),(-.253,.039),(-.261,.036),(-.328,.036)],
              .0276,.039,radius=.0017,bevel=.0008)
    SidePlate(exterior,"RightForwardLipLower","TubeSteel",
              [(-.330,.023),(-.314,.026),(-.265,.026),(-.254,.022),(-.257,.016),(-.327,.016)],
              .0276,.038,radius=.0015,bevel=.00085)
    SidePlate(exterior,"RightForwardRecess","HopperSteel",
              [(-.328,.0367),(-.268,.0367),(-.260,.032),(-.263,.0253),(-.326,.0253)],
              .027,.030,radius=.00115,bevel=.0006,steps=3)
    SidePlate(exterior,"LeftForwardLatch","HopperSteel",
              [(-.222,.048),(-.202,.048),(-.195,.006),(-.201,-.010),(-.215,-.010)],
              -.041,-.029,radius=.0024,bevel=.0020)
    exterior.Profile("RearSightPinLeft","body","ContactSteel",
                     [(-.267,.002),(-.266,.007),(-.225,.006),(-.223,.004)],
                     sides=30,x=.021,y=.05094)

    SidePlate(exterior, "StockSteelTang", "TubeSteel",
              [(-.136,-.022),(-.121,-.016),(-.105,-.021),(-.090,-.031),
               (-.094,-.044),(-.111,-.046),(-.130,-.042)],
              -.020,.021,radius=.0032,bevel=.00175)
    BuildGuard(exterior)
    tube = [(0,-.020,-.135,.0032),(0,-.036,-.139,.0031),(0,-.052,-.132,.0028),
            (0,-.058,-.126,.0019)]
    Tube(exterior,"VisibleTrigger","ContactSteel",tube,sides=24,widthScale=1.38)

    # The museum side and overhead views resolve a flattened paddle over a
    # narrow raised arch, with the roof and lever visible as separate surfaces.
    Tube(exterior,"VisibleReceiverPaddle","ContactSteel",[
          (-.0327,.0525,-.2752,.0018),(-.03429,.0647,-.27234,.0018),
          (-.0515,.07107,-.25587,.0025),(-.06146,.07249,-.24359,.0049),
          (-.06249,.07606,-.22739,.0057),(-.06019,.0811,-.22224,.002),
         ],sides=24,widthScale=2.734,roll=-.336)
    # The arc is a pressed band with a broad face and narrower seated ends.
    Tube(exterior,"ReceiverTopArc","ContactSteel",[
          (-.03155,.0528,-.29735,.00122),(-.03358,.05613,-.287266,.001929),
          (-.040249,.064307,-.278161,.002401),(-.03728,.069475,-.260804,.002639),
          (-.033762,.06231,-.236916,.002503),(-.029521,.063692,-.21513,.00198),
          (-.02855,.0568,-.20235,.00127),
         ],sides=18,sectionProfiles=(
          (1.2,0),(2.223071,-.093052),(2.972012,-.16117),
          (3.246143,-.186103),(2.972012,-.16117),(2.223071,-.093052),
          (1.2,0),
         ))
    SidePlate(exterior,"RearSightLeaf","ReceiverSteel",
              [(-.255,.05605),(-.245,.06105),(-.211,.06505),(-.168,.06305),
               (-.144,.05905),(-.163,.05505),(-.234,.05305)],.004,.029,radius=.0016,bevel=.00115)


def BuildHopper(exterior):
    name="HopperSteel"
    outside=[(-.411,.010),(-.395,.025),(-.392,.050),(-.374,.066),
             (-.348,.069),(-.316,.059),(-.291,.050),(-.271,.031),
             (-.271,.004),(-.291,-.006),(-.368,-.008),(-.406,-.002)]
    SidePlate(exterior,"HopperOuterWall",name,outside,-.090,-.082,
              radius=.0028,bevel=.00145,steps=6,facets=3)
    SidePlate(exterior,"HopperInnerWall",name,
              [(-.405,.009),(-.395,.033),(-.378,.049),(-.353,.057),(-.312,.053),
               (-.283,.037),(-.272,.017),(-.283,-.010),(-.389,-.014)],
              -.039,-.025,radius=.0021,bevel=.0012,steps=5,facets=2)
    SidePlate(exterior,"HopperFloorSkirt","TubeSteel",
              [(-.410,.008),(-.394,.016),(-.364,.017),(-.314,.014),
               (-.280,.013),(-.277,.001),(-.292,-.004),(-.387,-.006),(-.404,-.002)],
              -.086,-.028,radius=.0023,bevel=.0011)
    SidePlate(exterior,"HopperFrontWall","HopperSteel",
              [(-.406,.014),(-.397,.036),(-.389,.037),
               (-.387,.017),(-.387,-.007),(-.401,-.007)],
              -.086,-.035,radius=.0012,bevel=.0008)
    SidePlate(exterior,"HopperLeftFlange","HopperSteel",
              [(-.402,.016),(-.390,.031),(-.374,.036),(-.313,.033),
               (-.296,.025),(-.296,.014),(-.312,.009),(-.384,.009)],
              -.093,-.087,radius=.0011,bevel=.00057)
    SidePlate(exterior,"HopperLowEdge","HopperSteel",
              [(-.406,.002),(-.387,.008),(-.320,.007),(-.294,.007),
               (-.297,-.003),(-.315,-.005),(-.394,-.005)],
              -.094,-.084,radius=.0015,bevel=.00067)
    SidePlate(exterior,"HopperWallJunction","TubeSteel",
              [(-.394,.007),(-.383,.011),(-.325,.009),(-.303,.010),
               (-.307,.002),(-.320,-.001),(-.384,-.003)],
              -.096,-.088,radius=.0011,bevel=.00058)

    # A straight rolled diagonal and nearly upright heel give the fixed wall
    # its characteristic outline. The inner lip sits just below the outer one.
    outside = [(-.397,.056),(-.392,.071),(-.381,.085),(-.371,.091),
               (-.335,.105),(-.300,.118),(-.293,.115),(-.287,.095),
               (-.282,.077),(-.285,.060),(-.308,.052),(-.370,.051)]
    inside = [(-.393,.055),(-.388,.070),(-.377,.082),(-.369,.087),
              (-.300,.113),(-.293,.110),(-.286,.093),(-.282,.077),
              (-.286,.056),(-.315,.052)]
    for tag, outline, x0, x1, footShift in (
        ("Outer", outside, -.100, -.093, .010),
        ("Inner", inside, -.032, -.026, .0024),
    ):
        surface = "HopperInnerSteel" if tag == "Inner" else "HopperOuterSheetSteel"
        wall = SidePlate(exterior, "HopperSideWall"+tag, surface, outline, x0, x1,
                         radius=.0016, bevel=.00086, steps=4, facets=2)
        for vertex in wall.data.vertices:
            foot = min(1, max(0, (.087-vertex.co.z)/.029))
            vertex.co.x += footShift*foot
        wall.data.update()

    rim = [(-.390,.071,.0015),(-.382,.084,.0015),(-.371,.091,.00165),
           (-.337,.104,.0018),(-.303,.117,.0018),(-.299,.118,.0018),
           (-.293,.115,.0018),(-.287,.095,.0016),(-.283,.077,.0015)]
    for tag, x, offset, footShift in (("Outer",-.0965,0,.010),("Inner",-.0305,-.0045,.0024)):
        sweep = []
        for z, y, radius in rim:
            y += offset
            foot = min(1, max(0, (.087-y)/.029))
            sweep.append((x+footShift*foot,y,z,radius))
        Tube(exterior, "HopperWallRim"+tag, "ContactSteel", sweep, sides=21)

    Tube(exterior,"HopperRearRoll","ContactSteel",
         [(-.099,.063,-.286,.0020),(-.087,.062,-.285,.0023),
          (-.061,.063,-.283,.0025),(-.032,.066,-.284,.0024),(-.026,.067,-.286,.0020)],sides=21)
    SidePlate(exterior,"HopperFrontLip","HopperSteel",
              [(-.397,.061),(-.394,.067),(-.382,.071),(-.373,.068),
               (-.374,.062),(-.383,.058),(-.395,.057)],
              -.094,-.02965,radius=.0011,bevel=.0007)
    SidePlate(exterior,"HopperRearEdge","ContactSteel",
              [(-.296,.059),(-.290,.073),(-.295,.095),(-.293,.106),(-.286,.100),
               (-.280,.079),(-.283,.058),(-.289,.052)],
              -.098,-.089,radius=.0015,bevel=.0010)

    # The animation rotates the thin visible cover on its existing game pivot.
    SidePlate(exterior,"HopperCoverSkin","HopperSteel",
              [(-.395,.062),(-.385,.066),(-.352,.078),(-.332,.088),
               (-.306,.090),(-.301,.084),(-.336,.080),(-.385,.0625)],
              -.092,-.035,radius=.0011,bevel=.00062,steps=3,owner="hopperFollower")
    SidePlate(exterior,"HopperCoverGripLip","ContactSteel",
              [(-.383,.069),(-.363,.074),(-.351,.083),(-.339,.093),
               (-.325,.093),(-.325,.086),(-.347,.077),(-.379,.065)],
              -.100,-.085,radius=.0015,bevel=.00085,steps=3,owner="hopperFollower")
    SidePlate(exterior,"HopperHingeFoot","ReceiverSteel",
              [(-.404,.006),(-.395,.027),(-.387,.052),(-.378,.053),(-.367,.032),
               (-.365,.009),(-.376,-.010),(-.397,-.008)],
              -.100,-.080,radius=.0014,bevel=.00084)
    Tube(exterior,"HopperHingePin","ContactSteel",
         [(-.107,.041,-.381,.0046),(-.103,.041,-.381,.0058),(-.086,.041,-.381,.0054),
          (-.084,.041,-.381,.0049)],sides=32)


def MatchReceiverOutline(exterior):
    """Refine the visible shell against both registered museum side views."""
    stations = (-.333, -.248, -.168, -.091, -.029)
    upper = (-.0008, -.009, -.0073, -.00815, -.0043)
    lower = (.009, .009, -.00685, .006, 0)

    rearStations = (-.335, -.217, -.129, -.062, -.023)
    rearUpper = (.0014, .0060, .0025, .0035, .0043)
    rearLower = (-.0035, .0011, 0, -.0025, 0)

    for obj in exterior.collection.objects:
        name = obj.name
        sideDetail = name.startswith(("Left", "Right")) and any(
            label in name for label in ("Web", "ReceiverUpperRail", "EndPlate", "Recess", "Fastener"))
        if name not in ("ReceiverCasting", "ReceiverCrown") and not sideDetail:
            continue
        for vertex in obj.data.vertices:
            y = vertex.co.z
            z = -vertex.co.y
            height = min(1, max(0, (y + .022) / .10))
            tail = min(1, max(0, (z + .097) / .071))**1.4
            y += Interpolate(z, stations, upper)*height + Interpolate(z, stations, lower)*(1-height)
            z -= .0095*tail
            height = min(1, max(0, (y + .016) / .075))
            tail = min(1, max(0, (z + .098) / .074))**1.45
            side = max(-1, min(1, vertex.co.x/.031))
            y += (Interpolate(z, rearStations, rearUpper)*height
                  + Interpolate(z, rearStations, rearLower)*(1-height))
            z -= tail*(.0060 + .0077*side)
            vertex.co.z = y
            vertex.co.y = -z
        obj.data.update()


def MatchUpperProfile(exterior):
    """Fit the fixed hopper wall and visible receiver roof to the side plates."""
    hopperNames = ("HopperSideWallOuter", "HopperSideWallInner", "HopperWallRimOuter",
                   "HopperWallRimInner", "HopperRearEdge")
    for name in hopperNames:
        mesh = exterior.collection.objects[name].data
        for vertex in mesh.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            rim = max(0, min(1, (y-.056)/.058))
            towardRear = max(0, min(1, (z+.390)/.095))
            inner = max(0, min(1, (x+.093)/.061))
            vertex.co.x += rim*(-.0026-.0017*inner)
            vertex.co.z += rim*Interpolate(z, (-.393,-.346,-.298,-.282),
                                            (-.0018,-.0018,.0008,-.0008))
            vertex.co.y -= rim*(.0018*towardRear-.0035*inner)
        mesh.update()

    roofNames = ("ReceiverCasting", "ReceiverCrown", "LeftReceiverUpperRail",
                 "RightReceiverUpperRail", "LeftRearEndPlate", "RightRearEndPlate")
    for name in roofNames:
        mesh = exterior.collection.objects[name].data
        for vertex in mesh.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            roof = max(0, min(1, (y-.035)/.029))
            side = max(-1, min(1, x/.030))
            towardRear = max(0, min(1, (z+.090)/.066))
            crown = Interpolate(z, (-.39,-.28,-.16,-.04), (-.0018,-.0025,-.0027,-.0035))
            vertex.co.z += roof*(crown+.001*side)
            vertex.co.y -= roof*towardRear*.001
        mesh.update()

    # Recess the visible roof beneath the curved strip while retaining the
    # existing side lips, sight mesh and rear fittings.
    insetStations = (-.350,-.295,-.255,-.205,-.155)
    insetRise = (-.00005,-.0067,-.0043,-.004,-.00005)
    apertureRise = (0,-.00721,-.0013,-.0005,0)
    for name in ("ReceiverCasting", "ReceiverCrown", "LeftReceiverUpperRail", "RightReceiverUpperRail"):
        mesh = exterior.collection.objects[name].data
        for vertex in mesh.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            if not insetStations[0] <= z <= insetStations[-1]:
                continue
            roof = max(0, min(1, (y-.039)/.022))
            side = max(-1, min(1, x/.034))
            front = max(0, min(1, (z+.360)/.075))
            rear = max(0, min(1, (-.145-z)/.055))
            vertex.co.z += roof*(Interpolate(z,insetStations,insetRise)+.0035*side*front*rear)
            if name in ("ReceiverCasting", "ReceiverCrown"):
                # The bright opening between the arc and the casting is
                # visible from both sides of the reference specimen.
                upper = max(0, min(1, (vertex.co.z-.041)/.014))
                aperture = max(0, min(1, (z+.350)/.050))*max(0, min(1, (-.153-z)/.045))
                tilt = max(-1, min(1, x/.030))*-.006
                vertex.co.z += upper*(Interpolate(z,insetStations,apertureRise)+aperture*tilt)
        mesh.update()


def MatchFoldedProfile(exterior):
    """Fit the visible folded feet and adjacent underside to the museum side views."""
    settings = (
        ("Left", .00238, -.00322, .00458, -.30, .00322, -.36),
        ("Right", .00280, -.00640, -.0014, -.21, .00280, .336),
    )
    for side, rise, lengthShift, lateralShift, taper, footDepth, slope in settings:
        foot = exterior.collection.objects["FoldedFoot"+side].data
        for vertex in foot.vertices:
            run = .341-vertex.co.y
            underside = min(1, max(0, (-.008-vertex.co.z)/.014))
            vertex.co.x += lateralShift
            vertex.co.y -= lengthShift+run*taper
            vertex.co.z += rise+underside*footDepth+run*slope
        foot.update()

        leg = exterior.collection.objects["FoldedSupport"+side].data
        for vertex in leg.vertices:
            end = min(1, max(0, (.366-vertex.co.y)/.030))
            vertex.co.x += end*lateralShift
            vertex.co.y -= end*lengthShift
            vertex.co.z += end*rise
        leg.update()

    for name, lift in (("RightLowerWeb", .00420), ("ReceiverCasting", .00378)):
        mesh = exterior.collection.objects[name].data
        for vertex in mesh.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            alongFoot = min(1, max(0, (z+.390)/.030))*min(1, max(0, (-.278-z)/.040))
            underside = min(1, max(0, (.008-y)/.018))
            outer = min(1, max(0, (x+.014)/.035))
            vertex.co.z += lift*alongFoot*underside*outer
        mesh.update()


def MatchFoldedRods(exterior):
    # Match the visible shafts in the folded pose from the two side photographs.
    # Each end stays seated in its existing collar or foot.
    settings = (
        ("Left",5.33512026,2.07133739,2.58,-5.89940464,11,-11,.57970904),
        ("Right",.95889748,6.78,4.34080715,3.4306785,-11,4.15851619,3.6),
    )
    sides = 30
    for side, xCenter, xSlope, xCurve, yCenter, ySlope, yCurve, thickness in settings:
        mesh = exterior.collection.objects["FoldedSupport"+side].data
        points = list(mesh.vertices)
        rings = [points[start:start+sides] for start in range(0,len(points),sides)]
        centers = [sum((v.co for v in ring),Vector((0,0,0)))/sides for ring in rings]
        start = -centers[0].y
        travel = -centers[-1].y-start
        for ring,center in zip(rings[1:-1],centers[1:-1],strict=True):
            progress = (-center.y-start)/travel
            weight = math.sin(math.pi*progress)
            u = 2*progress-1
            offset = Vector((
                weight*(xCenter+xSlope*u+xCurve*u*u)*.001,
                0,
                weight*(yCenter+ySlope*u+yCurve*u*u)*.001,
            ))
            radius = 1+.115*thickness*weight
            for vertex in ring:
                vertex.co = center+(vertex.co-center)*radius+offset
        mesh.update()


def MatchCoolingShoulders(exterior):
    # Fit the exposed rims to both side photographs. Ease the change near the
    # folded rods so the visible air gap survives the thicker profile.
    stations = (-.712,-.66,-.607,-.554,-.501,-.448,-.424)
    upperRim = (-.0007587788,.0002358346,.000764049,.0018105178,.0015157327,.0010545312,.0002965484)
    lowerRim = (-.005,-.0022514956,.0005672197,-.0024700058,-.005,-.005,-.005)
    rimCant = (-.0005742687,.0020285816,.003093901,.0038,.0015004769,-.0018966278,-.0038)
    pitchStations = tuple(i/7 for i in range(8))
    pitchShift = (0,0,.00017,0,0,-.00029,-.00017,0)
    pitchWidth = (0,0,-.07575,.02175,.063,.132,.123,0)
    clearance, fade = (.00149,.00545)

    objects = exterior.collection.objects
    rings = [objects[f"CoolingShoulder{i:02d}"] for i in range(30)]
    centers = [-sum((v.co.y+ring.location.y) for v in ring.data.vertices)/len(ring.data.vertices)
               for ring in rings]
    travel = centers[-1]-centers[0]
    rods = []
    for name in ("FoldedSupportLeft","FoldedSupportRight"):
        rod = objects[name]
        rod.data.calc_loop_triangles()
        rods.append(BVHTree.FromPolygons([v.co+rod.location for v in rod.data.vertices],
                    [tuple(face.vertices) for face in rod.data.loop_triangles],all_triangles=True))

    for ring,centerZ in zip(rings,centers,strict=True):
        points = [vertex.co+ring.location for vertex in ring.data.vertices]
        centerY = (min(p.z for p in points)+max(p.z for p in points))/2
        progress = (centerZ-centers[0])/travel
        shift = Interpolate(progress,pitchStations,pitchShift)
        length = 1+Interpolate(progress,pitchStations,pitchWidth)
        for vertex,point in zip(ring.data.vertices,points,strict=True):
            x,y,z = point.x,point.z,-point.y
            height = y-centerY
            vertical = max(-1,min(1,height/.023))
            side = max(-1,min(1,x/.025))
            rim = max(0,min(1,(math.hypot(x,height)-.0140)/.0080))
            upper = Interpolate(z,stations,upperRim)
            lower = Interpolate(z,stations,lowerRim)
            rise = rim*((1+vertical)*upper/2+(1-vertical)*lower/2+side*Interpolate(z,stations,rimCant))
            target = Vector((x,-(centerZ+(z-centerZ)*length+shift),y+rise))
            distance = min(tree.find_nearest(p)[3] for tree in rods for p in (point,target))
            proportion = max(0,min(1,(distance-clearance)/fade))
            weight = proportion*proportion*(3-2*proportion)
            vertex.co = point.lerp(target,weight)-ring.location
        ring.data.update()
    MatchCoolingSilhouette(rings, rods)


def MatchCoolingSilhouette(rings, rods):
    # Adjust the exposed rims from both registered sides. The end loops
    # seat inside the barrel and retain their current positions.
    stations = (0, 5, 10, 15, 20, 25, 29)
    offsets = (
        (0, 0, 0, -.0007, -.00018, -.00018, 0),
        (-.0037, -.00409, -.0045, -.00438, -.00417, -.0045, -.0045),
        (.00065, -.00105, -.00244, -.0037, -.0037, -.00368, -.00106),
        (.00051, .00271, .0038, .00304, .00136, -.00094, -.0038),
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for index, ring in enumerate(rings):
        points = [v.co + ring.location for v in ring.data.vertices]
        centerY = (min(p.z for p in points) + max(p.z for p in points)) / 2
        station = min(len(stations) - 2, bisect_right(stations, index) - 1)
        blend = Ease((index - stations[station]) / (stations[station + 1] - stations[station]))
        top, bottom, topCant, bottomCant = (
            row[station] + blend * (row[station + 1] - row[station]) for row in offsets
        )
        sides = len(points) // 9
        for vertex, point in zip(ring.data.vertices[sides:-sides], points[sides:-sides], strict=True):
            height = point.z - centerY
            radial = math.hypot(point.x, height)
            outer = Ease((radial - .0147) / .007)
            upper = (max(-1, min(1, height / .022)) + 1) / 2
            lateral = max(-1, min(1, point.x / .024))
            rise = outer * (upper * (top + lateral * topCant)
                            + (1 - upper) * (bottom + lateral * bottomCant))
            target = point + Vector((0, 0, rise))
            clearance = min(tree.find_nearest(q)[3] for tree in rods for q in (point, target))
            weight = Ease((clearance - .0016) / .0049)
            vertex.co.z += 1 * weight * rise
        ring.data.update()


def MatchCoolingCrests(exterior):
    # Each row follows one rim from front to rear. The two end loops stay
    # seated while the exposed crest and underside follow the side photos.
    offsetsMm = (
        (-.014, -.012, -.275, .69, -.583, -.483),
        (-.012, -.12, -.149, .386, -.412, .166),
        (-.007, -.067, -.027, .083, -.298, .171),
        (-.002, -.194, .002, .071, -.261, -.024),
        (0, -.548, 0, .318, -.252, -.253),
        (0, -.337, 0, .524, -.111, -.735),
        (0, -.06, 0, .253, .021, -.75),
        (0, .012, 0, .261, -.022, -.607),
        (0, .022, 0, .544, -.031, -.104),
        (0, .099, 0, .366, -.038, .322),
        (.023, .102, 0, .211, -.076, .205),
        (.106, .057, 0, .238, -.059, .127),
        (.178, -.238, 0, .164, -.121, .329),
        (.003, -.647, 0, .077, -.198, .693),
        (-.295, -1.304, 0, .019, -.323, .766),
        (-.446, -1.31, 0, -.009, -.451, .456),
        (-.23, -.411, 0, .211, -.477, .011),
        (-.047, .18, 0, .791, -.159, -.196),
        (.012, .031, .024, 1.329, -.015, .211),
        (.056, -.055, .112, 1.109, -.018, .944),
        (.1, -.095, .2, 1.143, -.098, 1.599),
        (.056, -.339, .112, 1.214, -.239, 1.674),
        (.024, -.544, .024, 1.118, -.28, 1.411),
        (.056, -.175, 0, .577, -.303, 1.602),
        (.1, .019, 0, .153, -.387, 1.741),
        (.068, .001, 0, .021, -.204, 1.75),
        (.08, -.026, 0, .01, -.037, 1.75),
        (.142, -.063, 0, .063, .014, 1.75),
        (.116, -.215, 0, .141, .021, 1.75),
        (.014, -.37, 0, .162, .025, 1.75),
    )
    objects = exterior.collection.objects
    rods = []
    for name in ("FoldedSupportLeft", "FoldedSupportRight"):
        rod = objects[name]
        rod.data.calc_loop_triangles()
        rods.append(BVHTree.FromPolygons([v.co + rod.location for v in rod.data.vertices],
                    [tuple(triangle.vertices) for triangle in rod.data.loop_triangles], all_triangles=True))

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for index, offsets in enumerate(offsetsMm):
        ring = objects[f"CoolingShoulder{index:02d}"]
        mesh = ring.data
        points = [vertex.co + ring.location for vertex in mesh.vertices]
        center = (min(p.z for p in points) + max(p.z for p in points)) * .5
        lift, drift, sweep, sweepCant, lowerLift, lowerSweep = (.001 * value for value in offsets)
        sides = len(points) // 9
        for vertex, point in zip(mesh.vertices[sides:-sides], points[sides:-sides], strict=True):
            height = point.z - center
            lateral = max(-1, min(1, point.x / .024))
            outer = Ease((math.hypot(point.x, height) - .0148) / .0075)
            upper = Ease((height + .003) / .024)
            underside = Ease((.003 - height) / .024)
            move = outer * Vector((upper * (1 - lateral * lateral) * drift,
                                   -(upper * (sweep + lateral * sweepCant) + underside * lowerSweep),
                                   upper * lift + underside * lowerLift))
            gap = min(tree.find_nearest(point)[3] for tree in rods)
            vertex.co += Ease((gap - move.length - .0016) / .0049) * move
        mesh.update()


def MatchReceiverRear(exterior):
    # The two museum side views resolve the lower rear shoulder and side
    # plate outlines. Deform their shared exterior profile consistently.
    stations = (-.245, -.176, -.115, -.068, -.032, -.014)
    upper = (0, -.00020, 0, .00068, -.00163, 0)
    lower = (0, .00270, .00298, .00317, .00288, 0)
    cant = (0, -.00020, -.00135, -.00145, .00193, 0)
    length = (0, -.00020, .00020, .00038, -.00106, 0)
    sweep = (0, .00020, .00057, .00067, .00088, 0)
    sideDetails = ("LowerWeb", "RecessBorder", "RecessRelief", "RearEndPlate",
                   "Fastener0", "Fastener1", "Fastener2", "Fastener3")
    parts = ("ReceiverCasting", "ReceiverCrown") + tuple(
        side + detail for side in ("Left", "Right") for detail in sideDetails
    )
    for name in parts:
        mesh = exterior.collection.objects[name].data
        for vertex in mesh.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            if not stations[0] < z < stations[-1]:
                continue
            height = max(-1, min(1, (y - .009) / .045))
            side = max(-1, min(1, x / .034))
            rise = (max(0, height) * Interpolate(z, stations, upper)
                    + max(0, -height) * Interpolate(z, stations, lower)
                    + side * (.5 + .5 * abs(height)) * Interpolate(z, stations, cant))
            vertex.co.z += rise
            vertex.co.y -= Interpolate(z, stations, length) + side * Interpolate(z, stations, sweep)
        mesh.update()


def MatchReceiverEndContour(exterior):
    # Fit the visible tail profiles while keeping the side plates seated.
    # The rear plates need contour samples where the rounded edge turns.
    stations = (-.011, .002, .014, .025, .036, .048, .061)
    settings = (
        ("Left", "LeftFastener0", (.017, .024, .031),
         (0, .0006, .007, .0021, -.00586, .00635, 0),
         -.0032, .00175, -.00696, .00871),
        ("Right", "RightFastener1", (.007, .016, .026),
         (0, .0071, .013, .01146, .00212, -.00059, 0),
         -.0032, .0033, -.00511, .00697),
    )
    surfaces = (("RearEndPlate", 1), ("LowerWeb", .64), ("ReceiverUpperRail", .54))

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for side, capName, samples, outline, rise, tilt, capRise, capSweep in settings:
        plate = exterior.collection.objects[side + "RearEndPlate"]
        mesh = plate.data
        edit = bmesh.new()
        edit.from_mesh(mesh)
        for height in samples:
            bmesh.ops.bisect_plane(edit, geom=[*edit.verts, *edit.edges, *edit.faces],
                                  dist=.000003, plane_co=(0, 0, height - plate.location.z),
                                  plane_no=(0, 0, 1), clear_inner=False, clear_outer=False)
        edit.to_mesh(mesh)
        edit.free()
        mesh.update()

        for tail, gain in surfaces:
            obj = exterior.collection.objects[side + tail]
            mesh = obj.data
            for vertex in mesh.vertices:
                y = vertex.co.z + obj.location.z
                z = -(vertex.co.y + obj.location.y)
                i = min(len(stations) - 2, max(0, bisect_right(stations, y) - 1))
                blend = Ease((y - stations[i]) / (stations[i + 1] - stations[i]))
                sweep = outline[i] + blend * (outline[i + 1] - outline[i])
                weight = gain * Ease((z + .084) / .050)
                vertical = max(-1, min(1, (y - .021) / .035))
                shoulder = Ease((y + .009) / .015) * (1 - Ease((y - .044) / .014))
                vertex.co.y -= weight * sweep
                vertex.co.z += weight * shoulder * (rise + tilt * vertical)
            mesh.update()

        cap = exterior.collection.objects[capName].data
        direction = -1 if side == "Left" else 1
        plateFace = max(direction * vertex.co.x for vertex in plate.data.vertices)
        capFace = max(direction * vertex.co.x for vertex in cap.vertices)
        exposure = direction * (plateFace + .00065 - capFace)
        for vertex in cap.vertices:
            vertex.co.x += exposure
            vertex.co.z += capRise
            vertex.co.y -= capSweep
        cap.update()


def MatchReceiverRearShoulder(exterior):
    # Fit the small steps where both side plates meet the rear shell.
    heights = (-.019, -.005, .008, .019, .032, .047, .062)
    offsets = (
        (0, .00205, -.0036, 0, 0, 0, 0),
        (0, -.00025, -.00114, -.00025, 0, 0, 0),
        (0, -.00114, .00205, .00055, 0, .0041, 0),
        (0, -.00319, .00406, 0, 0, -.0023, 0),
    )
    sides = ("LowerWeb", "RearEndPlate", "ReceiverUpperRail")
    parts = ("ReceiverCasting", "ReceiverCrown", "LeftFastener0", "RightFastener1")
    parts += tuple(side + suffix for side in ("Left", "Right") for suffix in sides)

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for name in parts:
        part = exterior.collection.objects[name]
        mesh = part.data
        for vertex in mesh.vertices:
            x = vertex.co.x + part.location.x
            y = vertex.co.z + part.location.z
            z = -(vertex.co.y + part.location.y)
            end = Ease((z + .091) / .059)
            side = max(-1, min(1, x / .035))
            index = min(len(heights) - 2, max(0, bisect_right(heights, y) - 1))
            blend = Ease((y - heights[index]) / (heights[index + 1] - heights[index]))
            rise, tilt, run, sweep = (
                row[index] + blend * (row[index + 1] - row[index]) for row in offsets
            )
            vertex.co.z += end * (rise + side * tilt)
            vertex.co.y -= end * (run + side * sweep)
        mesh.update()


def MatchHopperRim(exterior):
    # Fit the two ends of the visible fixed rim against the registered sides.
    # The displacement fades before the lower sheet joins.
    names = ("HopperSideWallOuter", "HopperSideWallInner", "HopperWallRimOuter",
             "HopperWallRimInner", "HopperRearEdge", "HopperFrontLip")
    meshes = [exterior.collection.objects[name].data for name in names]
    peak = max(v.co.z for mesh in meshes for v in mesh.vertices)
    frontLip = exterior.collection.objects["HopperFrontLip"].data
    lipFloor = min(vertex.co.z for vertex in frontLip.vertices)
    stations = (-.413, -.395, -.378, -.352, -.328, -.304, -.292, -.278, -.266)
    offsets = (
        (0, -.00112, .00072, .00022, .00032, .00072, -.00268, .00068, 0),
        (0, .0058, -.00294, -.00054, .0001, .0005, -.0029, .00136, 0),
        (0, .00284, 0, 0, 0, 0, -.00268, .00398, 0),
        (0, -.00438, -.0047, .00174, .00084, -.00001, .0001, .00448, 0),
    )
    for mesh in meshes:
        for vertex in mesh.vertices:
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            i = min(len(stations) - 2, max(0, bisect_right(stations, z) - 1))
            place = max(0, min(1, (z - stations[i]) / (stations[i + 1] - stations[i])))
            blend = place * place * (3 - 2 * place)
            rise, depth, sideRise, sideDepth = (
                row[i] + blend * (row[i + 1] - row[i]) for row in offsets
            )
            upper = max(0, min(1, (y - .051) / .033))
            weight = upper * upper * (3 - 2 * upper)
            if mesh == frontLip:
                # Keep the lower edge seated at its original clearance.
                fromFloor = max(0, min(1, (y - lipFloor) / .0017))
                weight *= fromFloor * fromFloor * (3 - 2 * fromFloor)
            lateral = max(-1, min(1, (x + .064) / .040))
            vertex.co.z = min(peak, y + weight * (rise + lateral * sideRise))
            vertex.co.y -= weight * (depth + lateral * sideDepth)
        mesh.update()


def MatchHopperFrontJunction(exterior):
    # Follow the dark, curved shoulder visible at the fixed hopper's front
    # junction in both side photographs.
    objects = exterior.collection.objects

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    shoulder = objects["ReceiverBarrelShoulder"].data
    for vertex in shoulder.vertices:
        y, z = vertex.co.z, -vertex.co.y
        front = 1 - Ease((z + .396) / .036)
        rim = 1 - Ease((z + .406) / .021)
        gain = front * rim * Ease((y - .037) / .019)
        vertex.co.z += .00230 * gain
        vertex.co.y += .00113 * gain
    shoulder.update()

    wall = objects["HopperOuterWall"].data
    for vertex in wall.vertices:
        y, z = vertex.co.z, -vertex.co.y
        front = 1 - Ease((z + .410) / .037)
        upper = Ease((y - .031) / .027)
        lower = Ease((y - .006) / .037) * (1 - Ease((y - .046) / .029))
        vertex.co.y += front * (.007 * lower + .00311 * upper)
        vertex.co.z += front * (.00075 * lower - .00010 * upper)
    wall.update()

    lip = objects["HopperFrontLip"].data
    for vertex in lip.vertices:
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        front = 1 - Ease((z + .396) / .020)
        side = max(-1, min(1, (x + .065) / .037))
        vertex.co.z += front * Ease((y - .0571) / .0077) * (.00135 * side - .00190)
    lip.update()


def MatchFrontExterior(exterior):
    # Keep the exposed collar edges in the two museum profiles and leave
    # the opening's inner faces at their existing game position.
    objects = exterior.collection.objects

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    collar = objects["FrontCollarYoke"].data
    rise, sideRise, slopeRise = .0005297535, -.0011805486, .0035
    sweep, sideSweep, slopeSweep, outerSweep = .0002273904, .0009580101, -.0029955944, -.00075
    for vertex in collar.vertices:
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        side = max(-1, min(1, x / .021))
        slope = max(-1, min(1, (z + .744) / .027))
        pinDistance = math.hypot((y + .0058) * .80, z + .7492)
        visible = Ease((.022 - y) / .035) * Ease((pinDistance - .0029) / .0050)
        foreEdge = (1 - Ease((z + .764) / .030)) * Ease((abs(x) - .009) / .011)
        vertex.co.z += visible * (rise + sideRise * side + slopeRise * slope)
        vertex.co.y -= visible * (sweep + sideSweep * side + slopeSweep * slope + outerSweep * foreEdge)
        # Trim the lower leading face while holding the pin seat in place.
        y, z = vertex.co.z, -vertex.co.y
        pinDistance = math.hypot((y + .0058) * .80, z + .7492)
        face = Ease((.021 - y) / .030) * Ease((pinDistance - .0034) / .0059)
        leading = face * (1 - Ease((z + .764) / .027))
        vertex.co.z -= .00027 * leading
        vertex.co.y -= .00088 * leading
    collar.update()

    band = objects["FrontBand"].data
    rise, riseSlope, sweep, sweepSlope = .0005505917, -.0003360095, -.0025505116, .0002092007
    for vertex in band.vertices:
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        radius = math.hypot(x, y - .03695)
        visible = Ease((radius - .012) / .007) * (1 - Ease((z + .770) / .026))
        above = max(-1, min(1, (y - .03695) / .020))
        vertex.co.z += visible * (rise + riseSlope * above)
        vertex.co.y -= visible * (sweep + sweepSlope * above)
        # Shape the broad raised rim between the two ends seated on the tube.
        y, z = vertex.co.z, -vertex.co.y
        radius = math.hypot(x, y - .03695)
        raised = Ease((radius - .012) / .007)
        belowCrown = 1 - Ease((y - .048) / .007)
        radialShift = .00058 * raised * Ease((z + .764) / .019) * belowCrown
        vertex.co.x += radialShift * x / radius
        vertex.co.z += radialShift * (y - .03695) / radius
        above = max(-1, min(1, (y - .03695) / .020))
        vertex.co.y += raised * (1 - Ease((z + .764) / .018)) * (.00257 + .002 * above)
    band.update()

    hood = objects["FrontSightHood"].data
    peak = max(v.co.z for v in hood.vertices)
    count = len(hood.vertices) // 8
    rise, tilt, sweep, cant, spread = -.0007300447, .0012570405, -.0015780878, .0015235565, .00061
    for i, vertex in enumerate(hood.vertices):
        if 2 <= i // count <= 5:
            continue
        upper = Ease((vertex.co.z - .052) / .014)
        side = max(-1, min(1, (vertex.co.x - .019) / .011))
        vertex.co.z = min(peak, vertex.co.z + upper * (rise + tilt * side))
        vertex.co.y -= upper * (sweep + cant * side)
        vertex.co.x += upper * spread * side
    hood.update()


def MatchForeBandAndYoke(exterior):
    # Fit the exposed band and lower collar shoulders to the two side views.
    objects = exterior.collection.objects

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    band = objects["FrontBand"].data
    for vertex in band.vertices:
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        radius = math.hypot(x, y - .03695)
        bulge = Ease((radius - .0117) / .0078)
        front = 1 - Ease((z + .768) / .022)
        rear = Ease((z + .760) / .021)
        height = max(-1, min(1, (y - .03695) / .020))
        side = max(-1, min(1, x / .020))
        radial = bulge * (front * (-.000046 - .000794 * height) + .000472 * rear)
        vertex.co.x += radial * x / radius
        vertex.co.z += radial * (y - .03695) / radius + .000723 * bulge * front
        vertex.co.y -= bulge * front * (.000378 - .000483 * height - .003051 * side)
    band.update()

    yoke = objects["FrontCollarYoke"].data
    for vertex in yoke.vertices:
        x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
        space = math.hypot((y + .0058) * .80, z + .7492)
        edge = Ease((.022 - y) / .034) * Ease((space - .004) / .006)
        side = max(-1, min(1, x / .022))
        along = max(-1, min(1, (z + .746) / .022))
        underside = Ease((.003 - y) / .019)
        leading = 1 - Ease((z + .764) / .031)
        vertex.co.z += edge * (-.000092 + .000090 * side + .000046 * along + .000534 * underside)
        vertex.co.y += edge * (.000504 + .000105 * leading)
    yoke.update()


def MatchFrontShoulderContours(exterior):
    # The two photos expose opposite parts of the band shoulder. Fit the
    # local arcs and the hood's exterior bevel to those separate outlines.
    bevelMotion = 0.7
    groups = (
        ("FrontBand", (
            ((.009, .053, -.769), (.015, .016, .018), (-1.774, -5.054)),
            ((-.011, .053, -.765), (.016, .010, .013), (2.376, 1.22)),
            ((0, .022, -.768), (.019, .010, .020), (-2.081, 3.392)),
            ((-.002, .054, -.753), (.017, .016, .017), (-0.088, 3.3)),
        )),
        ("FrontCollarYoke", (
            ((-.021, -.011, -.747), (.025, .013, .020), (3.651, -1.5)),
            ((-.021, -.004, -.763), (.025, .018, .016), (-0.589, -0.841)),
            ((.020, -.010, -.742), (.026, .019, .019), (0.571, -0.232)),
        )),
        ("FrontSightHood", (
            ((.030, .066, -.748), (.015, .014, .010), (0.002, -2)),
            ((.013, .066, -.751), (.014, .014, .013), (-1.5, 1.007)),
        )),
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for name, patches in groups:
        mesh = exterior.collection.objects[name].data
        isHood = name == "FrontSightHood"
        loopSize = len(mesh.vertices) // 8
        peak = max(vertex.co.z for vertex in mesh.vertices)
        for i, vertex in enumerate(mesh.vertices):
            x, y, z = vertex.co.x, vertex.co.z, -vertex.co.y
            if name == "FrontBand":
                radius = math.hypot(x, y - .03695)
                skin = Ease((radius - .0119) / .008)
            elif name == "FrontCollarYoke":
                seat = math.hypot((y + .0058) * .80, z + .7492)
                skin = Ease((seat - .0036) / .0064)
            else:
                # The inner loops define the open window through the frame.
                loop = i // loopSize
                if 2 <= loop <= 5:
                    continue
                skin = Ease((y - .051) / .011)
                if loop in (1, 6):
                    skin *= bevelMotion
            rise = sweep = 0
            for (cx, cy, cz), (sx, sy, sz), (dy, dz) in patches:
                distance = math.sqrt(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2 + ((z - cz) / sz) ** 2)
                weight = skin * (1 - Ease(distance))
                rise += weight * dy
                sweep += weight * dz
            targetY = y + .001 * rise
            vertex.co.z = min(peak, targetY) if isHood else targetY
            vertex.co.y -= .001 * sweep
        mesh.update()


def MatchFoldedSupportOutline(exterior):
    # Match the exposed lower profiles. Added right-side sections let the
    # visible shaft bend gradually between the existing folded attachments.
    stations = (0, .14, .34, .59, .83, 1)
    settings = (
        ("Left", {},
         (0, .0056, -.00068, .00308, .0021, 0),
         (0, -.00093, -.00048, -.00008, .00003, 0)),
        ("Right", {2: .38, 4: .49},
         (0, -.0012, .0014952151, .00101, .0028252494, 0),
         (0, -.00073, -.0000133083, .00073, .00151, 0)),
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    sides = 30
    for side, inserts, drops, shifts in settings:
        name = "FoldedSupport" + side
        obj = exterior.collection.objects[name]
        mesh = obj.data
        world = [v.co + obj.location for v in mesh.vertices]
        base = [[Vector((p.x, p.z, -p.y)) for p in world[i:i + sides]]
                for i in range(0, len(world), sides)]
        sections = []
        for i, section in enumerate(base):
            sections.append(section)
            if i in inserts:
                sections.append([a.lerp(b, inserts[i]) for a, b in zip(section, base[i + 1], strict=True)])
        centers = [sum(section, Vector((0, 0, 0))) / sides for section in sections]
        start, end = centers[0].z, centers[-1].z
        points = []
        for section, center in zip(sections, centers, strict=True):
            progress = max(0, min(1, (center.z - start) / (end - start)))
            i = min(len(stations) - 2, bisect_right(stations, progress) - 1)
            factor = Ease((progress - stations[i]) / (stations[i + 1] - stations[i]))
            drop = drops[i] + factor * (drops[i + 1] - drops[i])
            shift = shifts[i] + factor * (shifts[i + 1] - shifts[i])
            height = max(.001, max(center.y - p.y for p in section))
            for p in section:
                weight = Ease((center.y - p.y) / (.76 * height))
                y = min(center.y, p.y - weight * drop) if weight else p.y
                points.append((p.x + weight * shift, y, p.z))

        if not inserts:
            for vertex, (x, y, z) in zip(mesh.vertices, points, strict=True):
                vertex.co = Vector((x, -z, y)) - obj.location
            mesh.update()
            continue

        faces = [tuple(reversed(range(sides)))]
        for row in range(len(sections) - 1):
            offset = row * sides
            for col in range(sides):
                a, b = offset + col, offset + (col + 1) % sides
                faces.append((a, b, b + sides, a + sides))
        faces.append(tuple(range(len(points) - sides, len(points))))
        finish = obj["FinishSurface"]
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.meshes.remove(mesh)
        BuildPart(exterior, name, finish, points, faces)


def MatchReceiverRoof(exterior):
    # Match the paddle and the exposed arch to the two side photographs.
    # The falloffs preserve the seated portions at their attachment points.
    profiles = (
        ("VisibleReceiverPaddle", -.275, .016, None, (
            (-.264, .022, (0.396, -3.374, 4)),
            (-.244, .025, (0.003, -0.54, 1.252)),
            (-.224, .025, (-1.808, -0.21, -0.968)),
        )),
        ("ReceiverTopArc", -.295, .020, (-.203, .019), (
            (-.278, .031, (1.723, -0.546, -0.888)),
            (-.253, .034, (-0.068, 0.08, -1.487)),
            (-.225, .028, (0.516, -0.182, -1.31)),
        )),
    )

    def Ease(value):
        t = max(0, min(1, value))
        return t * t * (3 - 2 * t)

    for name, start, feather, end, patches in profiles:
        mesh = exterior.collection.objects[name].data
        for vertex in mesh.vertices:
            station = -vertex.co.y
            envelope = Ease((station - start) / feather)
            if end is not None:
                envelope *= Ease((end[0] - station) / end[1])
            shiftX = shiftY = shiftZ = 0
            for center, width, (dx, dy, dz) in patches:
                weight = .001 * envelope * (1 - Ease(abs(station - center) / width))
                shiftX += weight * dx
                shiftY += weight * dy
                shiftZ += weight * dz
            x, y, z = vertex.co
            vertex.co = (x + shiftX, y - shiftZ, z + shiftY)
        mesh.update()


def BuildReferenceShape(exterior):
    BuildFront(exterior)
    BuildReceiver(exterior)
    MatchReceiverOutline(exterior)
    BuildStock(exterior)
    BuildHopper(exterior)
    MatchUpperProfile(exterior)
    MatchHopperRim(exterior)
    MatchFoldedProfile(exterior)
    MatchFoldedRods(exterior)
    MatchCoolingShoulders(exterior)
    MatchFoldedSupportOutline(exterior)
    MatchFrontExterior(exterior)
    MatchReceiverRear(exterior)
    MatchReceiverEndContour(exterior)
    MatchReceiverRearShoulder(exterior)
    MatchHopperFrontJunction(exterior)
    MatchForeBandAndYoke(exterior)
    MatchFrontShoulderContours(exterior)
    MatchCoolingCrests(exterior)
    MatchReceiverRoof(exterior)
