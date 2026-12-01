"""Register eye, nose, and mouth details from He Youtian's approved bald head."""

import numpy as np
from PIL import Image
from scipy import ndimage

from Script_BakeDongguaAtlas import LUMA, Sample, Smooth


def OpenFace(file):
    with Image.open(file) as head:
        width, height = head.size
        fr = (.23, .33, .77, .86)
        box = tuple(round(a*b) for a, b in zip(fr, (width,height,width,height)))
        pixels = np.asarray(head.crop(box).convert("RGB"), dtype=np.float32) / 255
    low = ndimage.gaussian_filter(pixels, sigma=(3.2, 3.2, 0))
    return pixels, pixels-low


def Gaussian(x, y, cx, cy, rx, ry):
    return np.exp(-((x-cx)/rx)**2 - ((y-cy)/ry)**2)


def PhotoSample(image, x, y, center, detail=False):
    cx, cy, refX, refY, horizontal, vertical = center
    layer = image[1 if detail else 0]
    u = (refX+(x-cx)*horizontal) * (layer.shape[1]-1)/733
    v = (refY-(y-cy)*vertical) * (layer.shape[0]-1)/719
    return np.column_stack([Sample(layer[:,:,i],u,v) for i in range(3)])


# These coordinates are picked on the NeckFix face in neutral bind and on the
# supplied bare-head portrait. Each feature has independent anisotropic scale.
EYES = (
    ((-.0318, 1.70145, 231, 199, 3920, 3840), -.0497, -.0172),
    (( .0334, 1.70125, 513, 199, 3810, 3900),  .0179,  .0528),
)
NOSTRILS = (
    ((-.0132, 1.65445, 315, 378, 3380, 3810), -.29),
    (( .0134, 1.65445, 420, 379, 3380, 3810),  .26),
)
MOUTH = (.0006, 1.6263, 367, 505, 4070, 4350)
CHEEKS = (
    (-.047, 1.677, 202, 313, 2800, 3800),
    (.048, 1.677, 548, 313, 2800, 3800),
)


def PaintFace(image, points, normals, color, roughness, relief):
    x, y, z = points.T
    forward = Smooth(.069, .084, z) * Smooth(-.04, .26, normals[:,2])
    for mark in CHEEKS:
        detail = PhotoSample(image,x,y,mark,detail=True)
        mask = Gaussian(x,y,*mark[:2],.015,.018)*forward
        poreSignal = detail @ LUMA
        color += detail*(.90*mask)[:,None]
        relief += .00036*poreSignal*mask
        roughness -= .24*poreSignal*mask

    # Eyeball colour comes from the portrait. The wet front and the
    # surrounding lids have separate roughness and shallow surface relief.
    for mark, lo, hi in EYES:
        cx, cy = mark[:2]
        u = (2*x-lo-hi)/(hi-lo)
        spread = np.sqrt(np.clip(1-u*u,0,1))
        center = cy + .0008*u
        upper = center + .00365*spread
        lower = center - .0033*spread
        width = 1-Smooth(.88,1.09,np.abs(u))
        wet = width*Smooth(lower-.00065,lower+.00062,y)*(1-Smooth(upper-.00045,upper+.00071,y))*forward
        surround = Gaussian(x,y,cx,cy-.002,.023,.016)*forward
        mapped = PhotoSample(image,x,y,mark)
        small = PhotoSample(image,x,y,mark,detail=True)
        eyeColor = np.clip(mapped*np.array([.83,.82,.81])+np.array([.033,.029,.028]),0,1)
        iris = (1-Smooth(.0042,.0060,np.hypot(x-cx,.95*(y-cy))))*wet
        # Limit the brightest portrait reflections, leaving the glTF light to
        # put a catchlight on the moist surface under a changing camera.
        eyeColor -= (Smooth(.55,.78,eyeColor @ LUMA)*iris*.19)[:,None]
        alpha = np.maximum(.19*surround,.895*wet)
        color += (eyeColor-color)*alpha[:,None] + small*(surround*.52)[:,None]
        lowerRim = np.exp(-((y-lower+.00030)/.00092)**2)*width*forward
        upperRim = np.exp(-((y-upper-.00030)/.00106)**2)*width*forward
        color += (lowerRim*.087)[:,None]* (np.array([.674,.461,.389])-color)
        color -= (upperRim*.011)[:,None]*np.array([1,.74,.57])
        roughness += wet*(.235+.11*(1-iris)-roughness)
        roughness -= .095*lowerRim
        relief += .000115*lowerRim - .000087*upperRim

    for mark, tilt in NOSTRILS:
        cx, cy = mark[:2]
        # The underside is visible from a low angle as well as from the front.
        around = Smooth(.094,.111,z) * Gaussian(x,y,cx,cy+.001,.011,.007)
        local = (y-cy)-tilt*(x-cx)
        channel = np.exp(-((x-cx)/.0057)**2-(local/.0028)**2)*Smooth(.093,.107,z)
        mapped = PhotoSample(image,x,y,mark)*.84+np.array([.019,.013,.010])
        color += (mapped-color)*(.79*around)[:,None]
        color += (np.array([.230,.139,.115])-color)*(.65*channel)[:,None]
        relief -= .00022*channel
        roughness += (.70-roughness)*channel

    xLip = np.abs(x-MOUTH[0])
    faceLip = Smooth(.095,.112,z)*Smooth(.02,.31,normals[:,2])
    seamY = 1.62635-.0021*(xLip/.026)**1.8
    seam = np.exp(-((y-seamY)/.00092)**2)*(1-Smooth(.018,.027,xLip))*faceLip
    vermilion = Gaussian(x,y,.0006,1.6256,.021,.0098)*faceLip
    mapped = PhotoSample(image,x,y,MOUTH)*np.array([.88,.86,.85])+np.array([.039,.023,.021])
    centers = PhotoSample(image,x,y,MOUTH,detail=True)
    oldShadow = (1-Smooth(.20,.43,color @ LUMA))*vermilion
    color += (oldShadow*.037)[:,None]
    color += (mapped-color)*(.78*vermilion)[:,None] + centers*(.46*vermilion)[:,None]
    color += (np.array([.241,.151,.133])-color)*(.29*seam)[:,None]
    furrows = (np.sin(x*3290+.65*np.sin(x*1670)+y*91)*.31
                + np.sin(x*6090-y*114)*.17) * vermilion
    relief += furrows*.00010 - .00017*seam
    roughness += (.52+.08*furrows-roughness)*vermilion
