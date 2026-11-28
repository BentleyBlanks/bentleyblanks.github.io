in vec3 point, faceNormal;
in float bevel;
uniform int surface;
uniform vec3 lower, upper;
layout(location=0) out vec4 field;
layout(location=1) out float coverage;

float Hash(vec2 p) {
    vec3 v = fract(p.xyx*vec3(.11369,.13787,.09987));
    v += dot(v,v.yzx+19.19);
    return fract((v.x+v.y)*v.z);
}

float Noise(vec2 p) {
    vec2 i = floor(p), t = fract(p);
    t = t*t*(3.-2.*t);
    return mix(mix(Hash(i),Hash(i+vec2(1,0)),t.x),
               mix(Hash(i+vec2(0,1)),Hash(i+vec2(1,1)),t.x),t.y);
}

float WearStripe(float distance, vec2 span) {
    return smoothstep(span.x,span.x+.12,distance)
         * (1.-smoothstep(span.y-.095,span.y,distance));
}

vec4 Walnut(vec3 p, vec3 n) {
    float rear = smoothstep(-.087,-.020,p.z) * (1.-smoothstep(.180,.258,p.z));
    float crown = rear*smoothstep(.31,.78,n.y);
    vec2 grain = vec2(p.z,p.x+.19*p.y);
    float mottling = .53*Noise(grain*vec2(19.,180.))
                   + .29*Noise(grain*vec2(65.,380.)+8.17)
                   + .18*Noise(grain*vec2(88.,976.)-15.3);
    float fibres = Noise(grain*vec2(142.,1940.)+vec2(11.7,8.9));
    float worn = crown*smoothstep(.47,.76,.54*mottling+.46*fibres);
    return vec4(crown,rear*smoothstep(.60,.92,n.y),mottling,worn);
}

vec4 DarkSteel(vec3 p, vec3 n, vec3 q) {
    vec2 face = vec2(p.z,p.y+.55*p.x);
    float longWear = Noise(face*vec2(57.,620.)+vec2(20.,12.));
    float spots = Noise(face*vec2(101.,138.)+vec2(15.1,5.9));
    float broken = .50*longWear+.32*spots+.18*Noise(face*vec2(168.,1010.)+25.);
    float patina = smoothstep(.37,.77,.66*spots+.34*(1.-longWear));
    float wornEdge = smoothstep(.19,.83,bevel)*(.42+.58*smoothstep(.26,.80,broken));
    float top = smoothstep(.50,.94,n.y);
    float across = abs(2.*q.x-1.);
    float along = abs(2.*q.z-1.);
    if (surface == 1) {
        float recess = smoothstep(.345,.428,q.x)*(1.-smoothstep(.572,.655,q.x));
        float longShoulder = smoothstep(.73,.97,along)*smoothstep(.51,.85,q.y);
        float endShoulder = smoothstep(.78,.98,across)*smoothstep(.59,.93,q.y);
        float rubbed = max(wornEdge*.85,top*max(endShoulder,longShoulder)*(.49+.51*broken));
        return vec4(.46+.54*top,rubbed,patina,recess*top*smoothstep(.47,.61,q.y));
    }
    if (surface == 2) {
        float rails = WearStripe(across,vec2(.53,.93)) * top
                    * smoothstep(.09,.16,q.z)*(1.-smoothstep(.87,.96,q.z));
        return vec4(.36+.64*top,max(.88*rails,wornEdge*.60)*(.66+.34*broken),patina,0.);
    }
    if (surface == 3) {
        // The cylinder in the side photograph reads as blued steel between
        // narrow worn highlights. The grain follows its length.
        float arc = WearStripe(abs(n.y),vec2(.27,.71));
        float contacts = 1.-smoothstep(.09,.20,q.z);
        float trace = smoothstep(.39,.82,.73*longWear+.27*broken);
        float rub = (.17*arc+.27*wornEdge+.48*contacts*wornEdge)*trace;
        return vec4(.72+.28*max(abs(n.x),top),rub,patina,0.);
    }
    float rim = max(wornEdge, .24*top*WearStripe(along,vec2(.57,.98)));
    return vec4(.69+.31*max(top,abs(n.x)),rim*(.61+.39*broken),patina,0.);
}

void main() {
    vec3 n = normalize(faceNormal);
    vec3 q = clamp((point-lower)/max(upper-lower,vec3(.00001)),0.,1.);
    field = surface == 0 ? Walnut(point,n) : DarkSteel(point,n,q);
    coverage = 1.;
}
