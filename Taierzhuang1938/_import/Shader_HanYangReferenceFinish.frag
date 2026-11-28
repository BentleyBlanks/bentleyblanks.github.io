#version 330
in vec3 point, faceNormal;
in float bevel;
in vec4 basis;
uniform int surface;
uniform float seed;
uniform vec2 across, axial;
uniform bool raisedRails, seatReturn;
layout(location=0) out vec4 field;
layout(location=1) out vec4 auxiliary;
layout(location=2) out float seam;

float Hash(vec2 p) {
    vec3 bits = fract(vec3(p.xyx)*vec3(.11369,.13787,.09987));
    bits += dot(bits,bits.yzx+19.19);
    return fract((bits.x+bits.y)*bits.z);
}

float Noise(vec2 p) {
    vec2 cell = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(Hash(cell),Hash(cell+vec2(1.,0.)),f.x),
               mix(Hash(cell+vec2(0.,1.)),Hash(cell+vec2(1.)),f.x),f.y);
}

float Span(float p, vec2 extent, float feather) {
    return smoothstep(extent.x-feather,extent.x+feather,p)
         * (1.-smoothstep(extent.y-feather,extent.y+feather,p));
}

vec4 Walnut(vec3 p, vec3 n) {
    float top = smoothstep(.47,.93,n.y);
    float upperTurn = smoothstep(.23,.72,n.y);
    vec2 grain = vec2(p.z,p.x+.35*p.y);
    float streak = Noise(grain*vec2(19.,274.)+seed);
    float narrow = Noise(grain*vec2(95.,991.)+3.1+seed);
    float mottling = Noise(grain*vec2(37.,109.)-4.1+seed);
    float span, polish, rubbed, edge;
    if (surface == 1) {
        // Photograph 145 shows the intact, smooth film curving over the
        // shoulder and across the crown, with older chips interrupting it.
        span = Span(p.z,vec2(-.060,.226),.037);
        edge = upperTurn*(1.-top)*Span(p.z,vec2(.063,.236),.017);
        polish = span*(.92*top+.37*edge)*(.72+.21*streak+.07*narrow);
        rubbed = .27*span*upperTurn*smoothstep(.44,.81,.65*streak+.35*narrow);
    } else if (surface == 2) {
        // Pale, rubbed grain surrounds the sight on the exposed rounded
        // crown in photograph 142. The flanks grade back into the stock stain.
        span = Span(p.z,vec2(-.447,-.293),.054);
        edge = upperTurn*(1.-top)*span*.59;
        polish = span*top*(.55+.35*mottling)+.24*edge;
        rubbed = span*smoothstep(.41,.82,n.y)*smoothstep(.17,.76,.67*streak+.33*narrow);
    } else {
        span = Span(p.z,vec2(-.860,-.636),.055);
        edge = .32*span*upperTurn*(1.-top);
        polish = .41*top*span*(.66+.34*streak)+edge;
        rubbed = .37*span*upperTurn*smoothstep(.34,.81,.64*streak+.36*narrow);
    }
    return vec4(polish,rubbed,edge,mottling);
}

float Slope(float start, float end, float value) {
    float x = clamp((value-start)/(end-start),0.,1.);
    return 6.*x*(1.-x)/(end-start);
}

float Track(float flank) {
    return smoothstep(.44,.58,flank)*(1.-smoothstep(.72,.88,flank));
}

float RailLength(float z) {
    return Span(z,vec2(axial.x+.009,axial.y-.009),.005);
}

vec2 HeadPlane(vec3 p) {
    float end = axial.x+.048*(axial.y-axial.x);
    return (vec2(p.x-across.x,p.z-end))/(.428*across.y);
}

float Indent(vec2 q) {
    vec2 axis = normalize(vec2(.76,.65));
    float along = abs(dot(q,axis));
    float acrossSlot = abs(dot(q,vec2(-axis.y,axis.x)));
    return (1.-smoothstep(.12,.23,acrossSlot))*(1.-smoothstep(.73,.96,along));
}

float Relief(vec2 q) {
    float radius = length(q);
    return (1.-smoothstep(.70,1.06,radius))*(.000165-.000192*Indent(q));
}

vec2 ReturnSlope(vec3 p, vec3 n) {
    vec2 q = HeadPlane(p);
    const float offset=.018;
    float lengthScale = .428*across.y;
    vec2 gradient = vec2(Relief(q+vec2(offset,0.))-Relief(q-vec2(offset,0.)),
                         Relief(q+vec2(0.,offset))-Relief(q-vec2(0.,offset)));
    gradient *= -smoothstep(.62,.94,n.y)/(2.*offset*lengthScale);
    vec3 t = normalize(basis.xyz-n*dot(n,basis.xyz));
    vec3 b = normalize(cross(n,t))*sign(basis.w);
    return vec2(dot(gradient,t.xz),dot(gradient,b.xz));
}

vec2 RailNormal(vec3 p, vec3 n) {
    if (!raisedRails) return vec2(0.);
    float side = p.x-across.x;
    float u = abs(side)/across.y;
    float rises = smoothstep(.44,.58,u), falls = smoothstep(.72,.88,u);
    float slope = Slope(.44,.58,u)*(1.-falls)-rises*Slope(.72,.88,u);
    float grade = -.000135*slope*sign(side)/across.y*RailLength(p.z)*smoothstep(.63,.96,n.y);
    vec3 t = normalize(basis.xyz-n*dot(n,basis.xyz));
    vec3 b = normalize(cross(n,t))*sign(basis.w);
    return vec2(t.x,b.x)*grade;
}

vec4 Steel(vec3 p, vec3 n) {
    vec2 face = vec2(p.z,p.y+.53*p.x);
    float streak = Noise(face*vec2(34.,461.)+seed);
    float machining = Noise(face*vec2(78.,1610.)+9.4+seed);
    float patch = Noise(face*vec2(94.,117.)+3.2*seed);
    float broken = smoothstep(.17,.84,.51*patch+.31*streak+.18*machining);
    float exposed = smoothstep(.22,.84,bevel)*(.39+.61*broken);
    float satin = .46+.34*smoothstep(.24,.79,.57*streak+.43*patch);
    float oxide = smoothstep(.49,.82,.58*patch+.29*(1.-streak)+.13*machining);
    float rail = 0.;
    if (surface == 4) {
        float flank = abs(p.x-across.x)/max(across.y,.0001);
        rail = smoothstep(.58,.93,flank)*smoothstep(.27,.80,n.y)*(.47+.53*broken);
        if (seatReturn) {
            vec2 q = HeadPlane(p);
            float ring = smoothstep(.48,.72,length(q))*(1.-smoothstep(.84,1.06,length(q)));
            float top = smoothstep(.62,.94,n.y);
            rail = .41*rail + .89*ring*top*(1.-.61*Indent(q));
            oxide = max(.80*oxide,.82*Indent(q)*top*(1.-smoothstep(.83,1.,length(q))));
            exposed *= .72;
        }
        if (raisedRails) {
            float witness = Track(flank)*RailLength(p.z)*smoothstep(.53,.90,n.y);
            rail = max(.64*rail,witness*(.74+.26*broken));
        }
        satin = min(1.,satin+.19);
    } else if (surface == 5) {
        rail = smoothstep(.31,.89,n.y)*(.46+.54*broken)*.52;
        satin *= .89;
    } else if (surface == 6) {
        satin *= .90;
        oxide *= 1.06;
    } else if (surface == 7) {
        rail = smoothstep(.34,.93,n.y)*smoothstep(.29,.79,streak)*.26;
        exposed *= .49;
        satin *= .84;
    } else {
        satin *= .68;
        exposed *= .79;
    }
    return vec4(max(exposed,.70*rail),satin,oxide*(1.-.84*exposed),rail);
}

void main() {
    vec3 normal = normalize(faceNormal);
    field = surface < 4 ? Walnut(point,normal) : Steel(point,normal);
    vec2 grades = seatReturn ? ReturnSlope(point,normal) : RailNormal(point,normal);
    vec2 slopes = clamp(grades/.55,-1.,1.);
    float centre = abs(point.x-across.x)/max(across.y,.0001);
    float darkPanel = raisedRails ? smoothstep(.58,.94,normal.y)
                    * (1.-smoothstep(.42,.71,centre))*RailLength(point.z) : 0.;
    seam = 0.;
    if (seatReturn) {
        vec2 q = HeadPlane(point);
        float top = smoothstep(.56,.94,normal.y);
        float outsideHead = smoothstep(.82,1.18,length(q));
        darkPanel = top*outsideHead*(1.-.39*smoothstep(.16,.83,bevel));
        seam = Indent(q)*top*(1.-smoothstep(.82,1.04,length(q)));
    }
    auxiliary = vec4(1.,(128.+127.*slopes)/255.,darkPanel);
}
