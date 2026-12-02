"""Register the front design in bind space and bake the character's fabric relief."""

from pathlib import Path
import sys

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.interpolate import RBFInterpolator

from Script_BakeDongguaAtlas import Noise, Sample, StitchLine
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "_blender"))
from Script_LuoFaceFeatures import EYES, NOSTRILS, Eyelid, LipSeam, NoseRadius, Oval, Smooth


# Face coordinates are in Blender metres. The second columns are hand-registered
# against the battleworn front head sheet, in the sheet's original pixels.
ANCHORS = (
    (-.060, 1.682, 678, 733), (-.035, 1.679, 818, 743),
    (.002, 1.687, 1004, 703), (.035, 1.681, 1160, 735), (.061, 1.681, 1336, 735),
    (-.050, 1.6555, 730, 837), (-.0302, 1.6568, 822, 819), (-.0110, 1.655, 922, 835),
    (-.0302, 1.6615, 823, 802), (-.0302, 1.6521, 822, 839),
    (.0128, 1.655, 1084, 835), (.0318, 1.6570, 1174, 819), (.0525, 1.6549, 1275, 842),
    (.0318, 1.6615, 1176, 803), (.0318, 1.6521, 1175, 840),
    (-.058, 1.633, 687, 945), (.060, 1.633, 1324, 943),
    (.0014, 1.6254, 1002, 1005), (-.0104, 1.6172, 931, 1054), (.0127, 1.6172, 1055, 1055),
    (-.024, 1.6194, 897, 1044), (.027, 1.6195, 1090, 1043),
    (.0014, 1.6062, 1002, 1114), (.0002, 1.5987, 997, 1163),
    (-.0297, 1.5884, 840, 1218), (.0003, 1.5913, 1002, 1206), (.0310, 1.5885, 1165, 1216),
    (.0003, 1.5821, 997, 1242), (.002, 1.551, 998, 1399),
    (-.059, 1.5883, 680, 1183), (.061, 1.5883, 1326, 1183),
)


def Mix(a, b, amount):
    return a + (b - a) * np.asarray(amount)[..., None]


def ColorImage(file):
    with Image.open(file) as image:
        return np.asarray(image.convert("RGB"), dtype="f4") / 255


class CottonDrill:
    def __init__(self, file):
        raw = ColorImage(file)
        center = min(raw.shape[:2]) // 2
        crop = raw[center - 512:center + 512, center - 512:center + 512]
        gray = crop @ np.array([.213, .715, .072], dtype="f4")
        # Remove the photograph's lighting and periodize only the outer band.
        self.relief = ndimage.gaussian_filter(gray, .88) - ndimage.gaussian_filter(gray, 13)
        self.relief /= max(float(self.relief.std()) * 2.65, 1e-6)
        self.relief = self.relief.clip(-1, 1)
        for index in range(2):
            band = np.moveaxis(self.relief, index, 0)
            for j in range(40):
                factor = .50 * (1 - j / 40)**2
                a, b = band[j].copy(), band[-1 - j].copy()
                band[j], band[-1 - j] = a + factor * (b - a), b + factor * (a - b)

    def Sample(self, points, normals):
        x, y, z = points.T
        sleeve = Smooth(.235, .390, abs(x)) * Smooth(1.225, 1.318, z)
        angle = .10 + 1.48 * sleeve + (Noise(points, 5, 49) - .5) * .13
        sine, cosine = np.sin(angle), np.cos(angle)
        shift = .0017 * (Noise(points, 66, 218) - .5)
        weights = abs(normals) ** 6
        weights /= np.maximum(weights.sum(axis=1, keepdims=True), 1e-5)
        result = np.zeros(len(points), dtype="f4")
        texelScale = 1024 / .087
        for axis, (a, b) in enumerate(((1, 2), (0, 2), (0, 1))):
            u, v = points[:, a], points[:, b]
            u, v = u * cosine - v * sine, u * sine + v * cosine
            tapU = texelScale * (u + shift) + 287 * axis
            tapV = texelScale * (v - shift) + 431 * axis
            result += weights[:, axis] * Sample(self.relief, tapU, tapV, "grid-wrap")
        return result


# Pocket stitch paths follow the assembled cloth surface in front projection.
# Stitch widths and spacing are in metres, independent of atlas scale.
POCKET_STITCHES = (
    ((-.173, 1.351), (-.169, 1.266), (-.159, 1.251), (-.092, 1.251), (-.072, 1.267), (-.064, 1.347)),
    ((.071, 1.348), (.078, 1.263), (.090, 1.250), (.162, 1.250), (.176, 1.264), (.179, 1.345)),
    ((-.193, 1.041), (-.221, .927), (-.208, .922), (-.128, .922), (-.105, .935), (-.098, 1.037)),
    ((.106, 1.041), (.103, .939), (.118, .925), (.205, .927), (.224, .936), (.193, 1.041)),
    ((-.199, 1.039), (-.156, 1.048), (-.110, 1.052)),
    ((.107, 1.053), (.155, 1.054), (.194, 1.043)),
    ((-.008, .893), (-.009, 1.064), (-.018, 1.223), (-.025, 1.368), (-.012, 1.459)),
)


def DressSeams(color, roughness, relief, points, fronts):
    x, _, z = points.T
    for path in POCKET_STITCHES:
        xs, zs = np.asarray(path).T
        mask = ((fronts > .16) & (x > xs.min() - .006) & (x < xs.max() + .006)
                & (z > zs.min() - .006) & (z < zs.max() + .006))
        crease, thread = StitchLine(x[mask], z[mask], path, pitch=.0048)
        dirt = Noise(points[mask], 226, 317)
        facing = fronts[mask]
        thread = thread * (.32 + .68 * Smooth(.20, .61, dirt)) * facing
        crease *= facing
        color[mask] -= (crease * .037)[:, None]
        color[mask] = Mix(color[mask], np.array([.465, .434, .391]), thread * .62)
        roughness[mask] += (crease * .016 + thread * .032)
        relief[mask] += (thread * .000235 - crease * .000070)



class FaceReference:
    def __init__(self, file):
        image = ColorImage(file)
        self.color = image
        blurred = ndimage.gaussian_filter(image, (8.0, 8.0, 0))
        self.detail = np.clip(image - blurred, -.16, .16)
        anchors = np.array(ANCHORS, dtype="f8")
        self.fit = RBFInterpolator(anchors[:, :2] / .05, anchors[:, 2:], smoothing=.0008)

    def Front(self, x, z):
        a = 998 + (x-.0008)/.000176
        b = 810 - (z-1.65675)/.000176
        return self.Pixel(a,b)

    def Pixel(self,a,b):
        color=np.column_stack([Sample(self.color[:,:,c],a,b) for c in range(3)])
        detail=np.column_stack([Sample(self.detail[:,:,c],a,b) for c in range(3)])
        return color,detail

    def Sample(self, x, z):
        uv = self.fit(np.column_stack((x, z)) / .05)
        a, b = uv.T
        color = np.column_stack([Sample(self.color[:, :, c], a, b) for c in range(3)])
        detail = np.column_stack([Sample(self.detail[:, :, c], a, b) for c in range(3)])
        return color, detail


def RefineSkin(tone, rough, relief, points, front, reference):
    x, _, z = points.T
    raw, micro = reference.Sample(x, z)
    color = np.clip(raw * [1.06, 1.025, .99], 0, 1)
    central = 1 - Smooth(.053, .078, abs(x))
    pigment = central * Smooth(1.547, 1.571, z) * (1 - Smooth(1.684, 1.708, z)) * front
    tone = Mix(tone, color, pigment * .25)
    tone += micro * (pigment * .60)[:, None]
    relief += (micro.mean(axis=1) * pigment) * .00070

    for center in NOSTRILS:
        radius = NoseRadius(x, z, center)
        opening = (1 - Smooth(.54, 1.06, radius)) * front
        rim = np.exp(-((radius - 1.10) / .22) ** 2) * front
        alar = Oval(x, z, center + np.sign(center) * .0065, 1.6204, .007, .0055) * front
        recess = Mix(np.array([.087, .050, .037]), color, .23)
        tone = Mix(tone, recess, opening * .90)
        tone = Mix(tone, color, alar * .42 + rim * .18)
        tone += (rim * .022)[:, None]
        rough += opening * .081
        relief += rim * .000080 - opening * .000105

    return tone, rough, relief


def RegisteredFeatures(tone, rough, height, points, region, reference):
    x,y,z=points.T
    eyeSurface=(region==7)
    lid=(region==8)
    lips=(region==9)
    depth=1-Smooth(-.024,.002,y)
    eyes=np.maximum(*[Oval(x,z,cx,1.657,.032,.019) for cx in EYES])
    mouth=np.exp(-((x-.0008)/.037)**6-((z-1.587)/.020)**6)
    strength=np.maximum(Smooth(.17,.63,eyes),Smooth(.10,.64,mouth))*depth
    strength=np.maximum(strength,(lid|lips).astype(float))
    shown=(strength>.001)|eyeSurface
    if not shown.any():
        return tone,rough,height
    x,z=x[shown],z[shown]
    photo,detail=reference.Front(x,z)
    # Retain the source's iris fibres, small corneal reflections, vermilion
    # colour and lip furrows. Shape and visibility come from the mesh.
    pigment=np.clip(photo*[1.025,1.006,.990]+.009,0,1)
    select=eyeSurface[shown]
    amount=strength[shown]
    tone[shown]=Mix(tone[shown],pigment,amount)
    height[shown]=height[shown]*(1-amount*.87)+detail.mean(1)*amount*.00047
    rough[shown]=rough[shown]*(1-amount*.73)+amount*.73*(.73+.050*detail.mean(1))
    if select.any():
        xx,zz=x[select],z[select]
        centre=np.where(xx<0,EYES[0],EYES[1])
        radius=np.hypot(xx-centre,zz-1.65675)
        reflected=reference.Front(xx,1.65675-np.abs(zz-1.65675))[0]
        # The upper sector of the optical disc continues underneath the lid.
        mirrored=Smooth(1.6593,1.6618,zz)*(1-Smooth(.0046,.0055,radius))
        surface=Mix(photo[select],reflected,mirrored)
        surface=np.clip(surface*[1.02,1.00,.986]+.004,0,1)
        tone[eyeSurface]=surface
        rough[eyeSurface]=.785-Smooth(.0045,.0065,radius)*.065
        height[eyeSurface]=0
    return tone,rough,height
