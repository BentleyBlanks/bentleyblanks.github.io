in vec3 point, faceNormal;
in vec4 frameTangent;
in float bevel;
uniform int surface;
uniform vec3 lower, upper;
layout(location=0) out vec4 fields;
layout(location=1) out vec2 tangentSlope;
layout(location=2) out float coverage;

float Hash(vec2 p) {
    vec3 v=fract(p.xyx*vec3(.1031,.11369,.13787));
    v+=dot(v,v.yzx+19.19);
    return fract((v.x+v.y)*v.z);
}

float Noise(vec2 p) {
    vec2 i=floor(p), t=fract(p);
    t=t*t*(3.-2.*t);
    return mix(mix(Hash(i),Hash(i+vec2(1,0)),t.x),
               mix(Hash(i+vec2(0,1)),Hash(i+1.),t.x),t.y);
}

float Band(float value, float low, float start, float end, float high) {
    return smoothstep(low,start,value)*(1.-smoothstep(end,high,value));
}

float Stroke(vec2 p, vec2 centre, vec2 direction, vec2 size) {
    vec2 d=p-centre;
    vec2 line=normalize(direction);
    vec2 along=vec2(dot(d,line),dot(d,vec2(-line.y,line.x)));
    vec2 q=abs(along/(size*vec2(1.13,1.14)));
    return (1.-smoothstep(.24,1.,q.x))*(1.-smoothstep(.20,1.,q.y));
}

float WalnutMarks(vec2 p) {
    float wear=0.;
    wear=max(wear,.72*Stroke(p,vec2(.052,.57),vec2(.14,1.),vec2(.080,.0076)));
    wear=max(wear,.65*Stroke(p,vec2(.087,.64),vec2(-.09,1.),vec2(.061,.0053)));
    wear=max(wear,.82*Stroke(p,vec2(.116,.54),vec2(.18,1.),vec2(.089,.0062)));
    wear=max(wear,.51*Stroke(p,vec2(.158,.49),vec2(-.15,1.),vec2(.053,.0042)));
    wear=max(wear,.68*Stroke(p,vec2(.196,.62),vec2(.12,1.),vec2(.066,.0059)));
    wear=max(wear,.43*Stroke(p,vec2(.242,.56),vec2(.10,1.),vec2(.043,.0044)));
    wear=max(wear,.60*Stroke(p,vec2(.628,.57),vec2(.30,1.),vec2(.067,.0065)));
    wear=max(wear,.48*Stroke(p,vec2(.681,.53),vec2(-.34,1.),vec2(.051,.0054)));
    wear=max(wear,.54*Stroke(p,vec2(.734,.60),vec2(.20,1.),vec2(.057,.0057)));
    return wear;
}

vec4 Stock(vec3 p, vec3 q, vec3 n) {
    float length=(.258-p.z)/(.258+.087);
    float facing=smoothstep(.44,.92,n.y);
    float zone=Band(length,-.015,.025,.91,1.04)*facing;
    vec2 grain=vec2(length,q.x);
    float pores=Noise(grain*vec2(99.,196.)+3.);
    float heel=Band(length,.016,.051,.22,.296);
    float matte=zone*smoothstep(.36,.79,Noise(grain*vec2(17.,48.))+.21*pores-.10+.14*heel);
    float marks=WalnutMarks(grain)*zone*(.48+.52*pores);
    float polished=(Band(length,.13,.24,.59,.69)
                   +.28*Band(length,.66,.76,.83,.92))*zone;
    return vec4(zone,polished,matte,marks);
}

vec4 Forewood(vec3 p, vec3 q, vec3 n) {
    float side=smoothstep(.37,.85,abs(n.x))*smoothstep(-.58,.12,n.y);
    float length=1.-q.z;
    float zone=Band(length,.015,.09,.91,.99)*side;
    vec2 grain=vec2(q.z,q.y+.12*q.x);
    float wear=.63*Noise(grain*vec2(25.,111.))+.37*Noise(grain*vec2(71.,301.)+11.);
    float polish=zone*smoothstep(.31,.72,.45*wear+.34*Noise(grain*vec2(9.,63.))+.11);
    float matte=zone*smoothstep(.46,.80,.63*Noise(grain*vec2(61.,195.)+13.)+.37*wear);
    return vec4(zone,polish,wear,matte);
}

float RailForm(vec3 q) {
    float lateral=abs(2.*q.x-1.);
    float along=1.-q.z;
    return Band(lateral,.684,.754,.859,.947)*Band(along,.09,.14,.86,.94);
}

vec4 Steel(vec3 p, vec3 q, vec3 n) {
    float along=1.-q.z;
    float forwardSide=smoothstep(.36,.93,abs(n.x));
    float top=smoothstep(.43,.93,n.y);
    vec2 face=vec2(p.z,p.x+.62*p.y);
    float grains=.48*Noise(face*vec2(682.,1934.)+11.)
                +.32*Noise(face*vec2(292.,748.)-7.2)
                +.20*Noise(face*vec2(96.,610.)+52.);
    float oxide=smoothstep(.31,.73,Noise(face*vec2(63.,147.)+9.6));
    float edge=smoothstep(.24,.94,bevel)*(.52+.48*grains);
    if(surface==2) {
        float longTrail=Band(along,.13,.22,.36,.42)+Band(along,.45,.50,.59,.66)
                      +.84*Band(along,.68,.72,.83,.91);
        float reverseTrail=.69*Band(along,.16,.22,.31,.38)+Band(along,.36,.41,.57,.67)
                         +.82*Band(along,.71,.76,.87,.93);
        float shine=q.x<.5 ? reverseTrail : longTrail;
        float wear=q.x<.5 ? 1. : .76;
        float rail=RailForm(q)*top*wear*(.47+.53*clamp(shine,0.,1.))*(.72+.28*grains);
        return vec4(top,max(.16*edge,min(1.,1.23*rail)),oxide,grains);
    }
    if(surface==3) {
        float outer=Band(abs(2.*q.x-1.),.76,.87,.945,.998)*top;
        float turn=top*max(Band(along,.01,.054,.12,.18),Band(along,.84,.90,.961,.995));
        return vec4(.43*max(top,forwardSide),max(edge*.46,outer*(.34+.66*grains))+turn*edge*.23,
                    oxide,grains);
    }
    if(surface==4) {
        float corner=Band(abs(2.*q.x-1.),.67,.86,.967,1.01);
        float shoulder=Band(abs(2.*q.z-1.),.64,.83,.963,1.01);
        float rub=max(edge*.71,top*max(corner,shoulder)*(.52+.48*grains));
        return vec4(max(top,.39*forwardSide),rub,oxide,grains);
    }
    if(surface==5) {
        float workingLength=Band(along,.421,.482,.883,.933);
        float arcs=Band(n.y,.06,.14,.279,.387)*forwardSide;
        float group=Band(along,.47,.49,.525,.568)+.64*Band(along,.579,.61,.665,.70)
                  +.92*Band(along,.716,.742,.838,.89);
        return vec4(workingLength*forwardSide,arcs*group*(.48+.52*grains),oxide,grains);
    }
    float lip=Band(abs(2.*q.z-1.),.64,.82,.945,.995);
    float contact=lip*max(.59*top,forwardSide)*(.35+.65*grains);
    return vec4(max(forwardSide,top),max(edge*.72,contact),oxide,grains);
}

float Relief(vec3 p,vec3 n) {
    vec3 q=clamp((p-lower)/max(upper-lower,vec3(.00001)),0.,1.);
    if(surface==0)return -.000047*Stock(p,q,n).w;
    if(surface==2) {
        float rail=RailForm(q);
        vec2 face=vec2(p.z,p.x+.62*p.y);
        float pitting=.62*Noise(face*vec2(708.,1820.)+31.)
                     +.38*Noise(face*vec2(369.,907.)-6.4);
        return smoothstep(.55,.94,n.y)*(.000135*rail-.000006*(1.-rail)*pitting);
    }
    return 0.;
}

void main() {
    vec3 n=normalize(faceNormal);
    vec3 q=clamp((point-lower)/max(upper-lower,vec3(.00001)),0.,1.);
    fields=surface==0 ? Stock(point,q,n) : surface==1 ? Forewood(point,q,n) : Steel(point,q,n);
    vec3 grad=vec3(0.);
    if(surface==0 || surface==2) {
        const float dx=.000024;
        vec3 stepX=vec3(dx,0.,0.);
        vec3 stepZ=vec3(0.,0.,dx);
        grad.x=(Relief(point+stepX,n)-Relief(point-stepX,n))/(2.*dx);
        grad.z=(Relief(point+stepZ,n)-Relief(point-stepZ,n))/(2.*dx);
    }
    vec3 t=normalize(frameTangent.xyz-n*dot(n,frameTangent.xyz));
    vec3 b=cross(n,t)*sign(frameTangent.w);
    tangentSlope=(vec2(128.)+380.*clamp(-vec2(dot(grad,t),dot(grad,b)),vec2(-.30),vec2(.30)))/255.;
    coverage=1.;
}
