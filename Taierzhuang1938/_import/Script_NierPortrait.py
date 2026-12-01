"""Register the V2 portrait in metres and recover pigment from the neutral studio response."""
import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates


RAMP = (0,32,64,96,128,160,192,224,255)
LUMA = np.array([.2126,.7152,.0722],np.float32)


def Smooth(lo, hi, x):
    t = np.clip((x-lo)/(hi-lo),0,1)
    return t*t*(3-2*t)


def Oval(u,v,cx,cy,rx,ry):
    return np.exp(-(((u-cx)/rx)**2+((v-cy)/ry)**2)**2)


def ReferencePixels(points):
    x,y = points.T
    return 1019+(x+.00025)*7320, 837-(y-1.1939)*7320


class NierPortrait:
    def __init__(self, photo, work, side):
        self.portrait = photo
        # Work in the native V7 head crop. The side portrait has long hair
        # over the face. Extend surrounding skin into these occluded pixels.
        u0,v0,u1,v1=645,402,819,567
        crop=side.photo[v0:v1,u0:u1].copy()
        domain=np.zeros(crop.shape[:2],np.uint8)
        cheek=np.array([[667,443],[691,446],[704,452],[716,461],[731,473],[746,495],
                        [757,519],[743,537],[717,549],[691,553],[680,542],
                        [673,526],[669,516],[668,501],[658,490],[660,476],[668,462]])
        ear=np.array([[768,446],[777,438],[789,440],[796,450],[797,469],
                      [791,484],[778,495],[765,490],[757,476],[760,457]])
        for poly in (cheek,ear):
            cv2.fillPoly(domain,[np.int32(poly-[u0,v0])],1)
        light=crop@LUMA
        valid=(domain>0)&(light>.28)&((crop[:,:,0]-crop[:,:,1])>.052)
        valid &= (light>cv2.GaussianBlur(light,(0,0),3)*.75)
        support=valid.astype('f')
        def Diffuse(radius):
            density=cv2.GaussianBlur(support,(0,0),radius)
            blurred=cv2.GaussianBlur(crop*support[:,:,None],(0,0),radius)
            return blurred/np.maximum(density[:,:,None],1.e-6),density
        local,weight=Diffuse(12)
        median=np.median(crop[valid],axis=0)
        self.sideColor=median+(local-median)*Smooth(.08,.52,weight)[:,:,None]
        fine,fineWeight=Diffuse(.88)
        middle,_=Diffuse(3.2)
        localFace,mediumWeight=Diffuse(2.5)
        cheekMask=np.zeros_like(domain)
        cv2.fillPoly(cheekMask,[np.int32(cheek-[u0,v0])],1)
        cheekInterior=cv2.GaussianBlur(cheekMask.astype('f'),(0,0),3)
        skinDetailWeight=Smooth(.38,.86,mediumWeight)*cheekInterior
        self.sideColor+=(localFace-self.sideColor)*skinDetailWeight[:,:,None]
        self.sideDetail=(fine-middle)*Smooth(.44,.91,fineWeight)[:,:,None]
        self.sideOrigin=(u0,v0)
        skin=photo.photo[1020:1138,635:787]
        self.cheekGrain=np.clip(skin-cv2.GaussianBlur(skin,(0,0),2.8),-.10,.10)
        self.response = []
        for level in RAMP:
            path = work/'PortraitResponse'/f'Gray_{level:03d}.png'
            with Image.open(path) as im:
                pixels = np.asarray(im.convert('RGB'),dtype=np.float32)/255
            # Local shading removes the light gradient across the cheeks.
            # A modest blur keeps individual scan facets out of the pigment.
            self.response.append(cv2.GaussianBlur(pixels,(0,0),3.3))

    def Pigment(self, color, points):
        coords = (360+(1.171-points[:,1])*(1280/.300),640+points[:,0]*(1280/.300))
        # The gray card ramp contains the studio's exposure, view transform,
        # diffuse shading and specular floor for each facial position.
        levels = [np.stack([map_coordinates(channel,coords,order=1,mode='nearest',prefilter=False)
                            for channel in image.transpose(2,0,1)],axis=1) for image in self.response]
        # Invert intensity as a scalar. A photographic view transform mixes
        # channels; inverting its RGB channels separately can put cyan or red
        # into the thin, obliquely lit edge of a lid.
        value = color @ LUMA
        reflectance = np.zeros_like(value)
        for i,(lo,hi) in enumerate(zip(levels,levels[1:])):
            low,high = lo@LUMA,hi@LUMA
            fraction = np.clip((value-low)/np.maximum(.004,high-low),0,1)
            reflectance += fraction*((RAMP[i+1]-RAMP[i])/255)
        factor = np.clip(reflectance/np.maximum(.02,value),.80,1.17)
        return (value[:,None]+1.09*(color-value[:,None]))*(.20+.80*factor[:,None])

    def Shade(self, base, points, normal, anatomy, portraitXY):
        x,y,z = points.T
        u,v = ReferencePixels(portraitXY)
        rgb,detail,valid = self.portrait.Sample(u,v)
        # Frontal cutfalls use position. A surface-normal-only mask leaves
        # the old eye and lip colour visible on their steep, rolled edges.
        width = np.interp(y,[1.082,1.100,1.127,1.157,1.192,1.227,1.276],
                          [.024,.038,.049,.057,.061,.061,.026])
        front = ((1-Smooth(width-.011,width+.009,np.abs(x)))
                 * Smooth(.014,.044,z) * Smooth(1.065,1.104,y)
                 * (1-Smooth(1.251,1.280,y)) * valid)
        backFacing = Smooth(-.46,.31,normal[:,2])
        front *= backFacing
        angle=np.degrees(np.arctan2(np.abs(x),z))
        front *= 1-Smooth(35,73,angle)
        front = np.where((anatomy>=2)&(anatomy<=6),1,front)

        upper = np.zeros_like(y)
        lower = np.zeros_like(y)
        globe = np.zeros_like(y)
        iris = np.zeros_like(y)
        for center,inner,outer in [(831,915,735),(1217,1136,1312)]:
            positive = 1 if inner>outer else -1
            across = (u-center)*positive
            innerSide = across>=0
            arc = np.sqrt(np.maximum(0,1-(across/np.where(innerSide,abs(inner-center),abs(outer-center)))**2))
            corner = 849+across*.076
            eyelidTop = corner-38.2*arc
            eyelidBottom = corner+29.5*arc
            strip = Smooth(.08,.49,arc)
            globe += Smooth(eyelidTop-1,eyelidTop+2,v)*(1-Smooth(eyelidBottom-1,eyelidBottom+2,v))*strip
            upper += np.exp(-((v-eyelidTop)/3.9)**2)*strip
            lower += np.exp(-((v-eyelidBottom)/3.2)**2)*strip
            iris += 1-Smooth(31,43,np.hypot(u-center,(v-837)*1.02))
        lip = Oval(u,v,1015,1250,135,54)
        mouthCorners = np.abs((u-1016)/123)
        seamY = 1244 + 11*np.clip(mouthCorners,0,1)**1.7 - 3.5*np.cos((u-1016)*.048)
        lipSeam = np.exp(-((v-seamY)/3.2)**2)*lip
        wetLip = Oval(u,v,1018,1273,101,28)
        nose = Oval(u,v,1015,1080,152,80)
        nostril = (Oval(u,v,965,1097,18,7)+Oval(u,v,1080,1097,18,7))*nose

        # Retain the child's real lashes, tear ducts, limbal ring, vermilion
        # boundary and lip furrows from one projection with one aspect ratio.
        desired = np.clip(rgb+detail*.14,0,1)
        pigment = self.Pigment(desired,points)
        ocular = (anatomy==3)
        # Preserve the dark brown iris below the lid shadow and the lighter
        # sclera. Specular intensity is independent of this pigmentation.
        darkIris = ocular * iris * (1-Smooth(.35,.65,desired@LUMA))
        pigment *= 1-.32*darkIris[:,None]
        lowerTint = (anatomy==6)*Smooth(.05,.79,wetLip)
        pigment += lowerTint[:,None]*np.array([.052,-.059,-.071])
        color = base+(pigment-base)*front[:,None]
        # V7 is the profile source. Use its visible cheek and ear only; the
        # braid and loose locks have their own geometry. Broad colour passes
        # into the scan without projecting hair or low-resolution eyelashes.
        su = 761-z/.00092
        sv = 1744-y/.00092
        sideCoordinates=(sv-self.sideOrigin[1],su-self.sideOrigin[0])
        def Sample(texture,xy,mode):
            return np.stack([map_coordinates(c,xy,order=1,mode=mode,prefilter=False)
                             for c in texture.transpose(2,0,1)],axis=1)
        cheek = Oval(su,sv,717,500,69,58)
        ear = Oval(su,sv,778,466,23,30)
        layer = np.clip(cheek+ear,0,1)*Smooth(22,57,angle)*Smooth(.013,.043,np.abs(x))
        layer *= (1-Smooth(550,569,sv))*Smooth(422,449,sv)*(1-Smooth(793,819,su))
        layer *= np.where((anatomy==3)|(anatomy==5)|(anatomy==6),0,1)
        low=Sample(self.sideColor,sideCoordinates,'nearest')
        high=Sample(self.sideDetail,sideCoordinates,'nearest')
        pores=Sample(self.cheekGrain,(y*8250+61,z*7550+30*np.abs(x)),'mirror')
        # Keep the sculpted helix/concha shading in the ear. Only the open
        # cheek has enough unobscured V7 pixels for photographed variation.
        sideLum = low@LUMA
        sideColor = (.89+ear*.08)[:,None]*(sideLum[:,None]+1.18*(low-sideLum[:,None]))
        sideColor += high*(1.10*cheek*(1-ear))[:,None]+pores*.62
        strength = (.96-.69*ear)*layer
        color += (sideColor-color)*strength[:,None]
        relief = front*(.000068*upper + .000087*lower - .000094*lipSeam
                        - .000092*nostril + .00053*(detail@LUMA)*(lip+.35*nose))
        wet = np.clip(globe*(.68+.32*iris)+.34*lower+.48*wetLip,0,1)*front
        rough = .68-.27*wet+.05*nostril*front
        rough = np.where(ocular,.41,rough)
        normalWeight = np.where(anatomy>0,0,.27-.17*wet)
        return np.clip(color,0,1),rough,relief,normalWeight
