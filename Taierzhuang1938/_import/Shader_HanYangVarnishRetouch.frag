in vec3 point, faceNormal;
uniform int surface;
uniform vec3 lower, upper;
layout(location=0) out vec3 patches;

float Band(float value, float low, float start, float end, float high) {
    return smoothstep(low,start,value)*(1.-smoothstep(end,high,value));
}

void main() {
    vec3 n=normalize(faceNormal);
    vec3 q=clamp((point-lower)/max(upper-lower,vec3(.00001)),0.,1.);
    if(surface==0) {
        float length=(.258-point.z)/(.258+.087);
        float crest=Band(length,.729,.740,.750,.768)*Band(q.x,.398,.434,.482,.522);
        float burnished=crest*smoothstep(.68,.91,n.y);
        float shoulder=Band(length,.686,.700,.719,.741)*Band(q.x,.484,.506,.526,.552);
        float thinned=shoulder*smoothstep(.65,.89,n.y);
        patches=vec3(burnished,thinned,1.);
    } else {
        float length=1.-q.z;
        float flank=smoothstep(.695,.882,q.x)*smoothstep(.42,.82,abs(n.x));
        float wiped=Band(length,.772,.840,.943,.977)*Band(q.y,.249,.349,.598,.712)*flank;
        patches=vec3(0.,wiped,1.);
    }
}
