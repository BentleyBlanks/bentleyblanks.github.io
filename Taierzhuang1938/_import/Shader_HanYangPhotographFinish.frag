in vec3 point, faceNormal;
in vec4 frameTangent;
in float bevel;
uniform int surface;
uniform vec3 lower, upper;
layout(location=0) out vec4 fields;
layout(location=1) out vec2 tangentSlope;
layout(location=2) out vec4 coverage;
layout(location=3) out vec4 woodTreatment;
layout(location=4) out vec3 finishRegions;
layout(location=5) out vec4 varnishRegions;
layout(location=6) out float filmAbrasion;
layout(location=7) out vec3 varnishSurface;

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

float GrainFibres(vec2 p) {
    float curl=Noise(p*vec2(18.,31.)+6.)-.5;
    vec2 bent=p+vec2(.004,.041)*curl;
    return .64*Noise(bent*vec2(39.,244.))+.36*Noise(bent*vec2(91.,607.)+19.);
}

float FibrePatina(vec2 p) {
    float curl=Noise(p*vec2(27.,19.)+3.)-.5;
    vec2 warped=p+vec2(.003,.021)*curl;
    float lengthwise=Noise(warped*vec2(108.,285.)+19.3);
    float crosswise=Noise(warped*vec2(173.,69.)-11.8);
    float torn=Noise(warped*vec2(251.,414.)+8.);
    return .46*lengthwise+.36*crosswise+.18*torn;
}

float VarnishGrain(vec2 p) {
    float curl=Noise(p*vec2(151.,265.)+3.2)-.5;
    vec2 bent=p+vec2(.00028,.00067)*curl;
    float fibres=Noise(bent*vec2(435.,1125.)+27.);
    float torn=Noise(bent*vec2(770.,1465.)-5.);
    float clusters=Noise(bent*vec2(151.,417.)+11.);
    return smoothstep(.19,.81,.53*fibres+.28*torn+.19*clusters);
}

#ifdef VARNISH_MICRODETAIL
float VarnishMicroFibres(vec2 p) {
    float bend=Noise(p*vec2(374.,510.)+9.6)-.5;
    vec2 curved=p+vec2(.00018,.00032)*bend;
    float thread=Noise(curved*vec2(622.,1626.)+23.);
    float split=Noise(curved*vec2(1090.,2100.)-6.7);
    return smoothstep(.14,.86,.62*thread+.38*split);
}
#endif

float WristVarnish(float length, float across, float facing) {
    return Band(length,.653,.684,.779,.819)*Band(across,.344,.390,.576,.655)
           *smoothstep(.65,.91,facing);
}

#ifdef VARNISH_MICRODETAIL
float WristPolishedCore(float length, float across, float facing) {
    return Band(length,.701,.711,.731,.753)*Band(across,.416,.440,.479,.517)
           *smoothstep(.76,.91,facing);
}
#endif

float ForewoodFlank(vec3 q, vec3 n) {
    return smoothstep(.695,.882,q.x)*smoothstep(.42,.82,abs(n.x));
}

float ForewoodVarnish(float length, float height, float flank) {
    return Band(length,.098,.195,.924,.985)*Band(height,.174,.256,.726,.825)*flank;
}

float WalnutMarks(vec2 p) {
    float wear=0.;
    wear=max(wear,0.68000*Stroke(p,vec2(0.03351,0.48838),vec2(0.01644,0.99986),vec2(0.06982,0.00140)));
    wear=max(wear,0.78000*Stroke(p,vec2(0.04748,0.52720),vec2(-0.05102,0.99870),vec2(0.07830,0.00222)));
    wear=max(wear,0.55000*Stroke(p,vec2(0.05889,0.49425),vec2(0.03554,0.99937),vec2(0.06714,0.00189)));
    wear=max(wear,0.69000*Stroke(p,vec2(0.06882,0.54698),vec2(-0.04181,0.99913),vec2(0.05431,0.00189)));
    wear=max(wear,0.60000*Stroke(p,vec2(0.07949,0.45081),vec2(0.06552,0.99785),vec2(0.05875,0.00205)));
    wear=max(wear,0.73000*Stroke(p,vec2(0.09905,0.53289),vec2(-0.04051,0.99918),vec2(0.05772,0.00197)));
    wear=max(wear,0.81000*Stroke(p,vec2(0.12035,0.50209),vec2(-0.02532,0.99968),vec2(0.06553,0.00238)));
    wear=max(wear,0.64000*Stroke(p,vec2(0.13605,0.55795),vec2(0.05530,0.99847),vec2(0.04784,0.00181)));
    wear=max(wear,0.54000*Stroke(p,vec2(0.14992,0.48505),vec2(0.08974,0.99597),vec2(0.04489,0.00156)));
    wear=max(wear,0.55000*Stroke(p,vec2(0.16389,0.53844),vec2(-0.07828,0.99693),vec2(0.05092,0.00197)));
    wear=max(wear,0.55000*Stroke(p,vec2(0.18621,0.57964),vec2(0.09328,0.99564),vec2(0.03719,0.00206)));
    wear=max(wear,0.72000*Stroke(p,vec2(0.54634,0.59494),vec2(0.37381,-0.92750),vec2(0.03289,0.00265)));
    wear=max(wear,0.84000*Stroke(p,vec2(0.56283,0.58167),vec2(0.20392,0.97899),vec2(0.04114,0.00240)));
    wear=max(wear,0.87000*Stroke(p,vec2(0.58451,0.62162),vec2(0.16293,-0.98664),vec2(0.03460,0.00257)));
    wear=max(wear,0.59000*Stroke(p,vec2(0.59596,0.57267),vec2(-0.20167,0.97945),vec2(0.03260,0.00183)));
    wear=max(wear,0.93000*Stroke(p,vec2(0.60957,0.64052),vec2(0.30861,-0.95119),vec2(0.02923,0.00259)));
    wear=max(wear,0.68000*Stroke(p,vec2(0.62203,0.62745),vec2(0.37372,-0.92754),vec2(0.02215,0.00210)));
    wear=max(wear,0.49000*Stroke(p,vec2(0.64650,0.65848),vec2(0.33418,0.94251),vec2(0.02541,0.00160)));
    return wear;
}

float WornScrapes(vec2 p, vec2 spacing) {
    vec2 cell=floor(p*spacing);
    vec2 centre=vec2(.23+.54*Hash(cell+5.6),.36+.28*Hash(cell-11.7));
    vec2 local=fract(p*spacing)-centre;
    float seed=Hash(cell+vec2(2.6,-13.4));
    float reach=.16+.17*Hash(cell+19.);
    float extent=abs(local.y)/reach;
    float slant=(.55*Hash(cell-8.)-.24)*local.y;
    float bend=.31*local.y*local.y*(Hash(cell+24.)-.38);
    float distanceToCut=abs(local.x-slant-bend);
    float chipWidth=max(.024,(.04+.106*Hash(cell+31.))*(1.-.6*clamp(extent,0.,1.)));
    float cut=(1.-smoothstep(.022,chipWidth,distanceToCut))*(1.-smoothstep(.29,1.,extent));
    return cut*smoothstep(.16,.76,seed);
}

float StockLength(float z) {
    return (.258-z)/(.258+.087);
}

vec4 Stock(vec3 p, vec3 q, vec3 n) {
    float length=StockLength(p.z);
    float facing=smoothstep(.28,.89,n.y);
    float zone=Band(length,-.015,.025,.91,1.04)*facing;
    if(zone<=0.) return vec4(0.);
    vec2 grain=vec2(length,q.x);
    float fibres=GrainFibres(grain);
    float heel=Band(length,.012,.048,.25,.34);
    float wrist=Band(length,.57,.62,.80,.88);
    float worn=Noise(grain*vec2(15.,48.)+3.4);
    float matte=zone*smoothstep(.35,.78,.68*worn+.29*fibres+.15*heel+.12*wrist);
    vec2 torn=grain+vec2(.010,.030)*(Noise(grain*vec2(85.,46.)+8.)-.5);
    float drag=smoothstep(.52,.76,Noise(torn*vec2(101.,23.)+11.))*(.59*heel+.43*wrist);
    float clusters=.37+.63*Noise(torn*vec2(16.,14.)+12.);
    float scars=WornScrapes(torn,vec2(84.,8.))*(.94*heel+.34+.59*wrist)*clusters;
    float fineScars=WornScrapes(torn+vec2(.041,.09),vec2(162.,19.))
                    *(.25+.49*heel+.27*wrist);
    float marks=zone*max(max(WalnutMarks(torn),drag),max(scars,fineScars))*(.48+.52*fibres);
    float polished=clamp(Band(length,.075,.18,.59,.711)
                         +.77*Band(length,.66,.735,.836,.942),0.,1.)*zone*(.74+.26*fibres);
    return vec4(zone,polished,matte,marks);
}

vec4 Forewood(vec3 p, vec3 q, vec3 n) {
    float side=smoothstep(.37,.85,abs(n.x))*smoothstep(-.58,.12,n.y);
    float length=1.-q.z;
    float zone=Band(length,.015,.09,.91,.99)*side;
    vec2 grain=vec2(q.z,q.y+.12*q.x);
    float fibres=GrainFibres(grain);
    float clusters=Noise(grain*vec2(25.,31.)+2.);
    float wear=.45*clusters+.55*fibres;
    float crossCut=WornScrapes(grain+.009*wear,vec2(71.,12.));
    float dragged=WornScrapes(grain.yx-.006*fibres,vec2(104.,25.));
    float situated=.69*Stroke(grain,vec2(.681,.620),vec2(-.28,1.),vec2(.051,.0059));
    situated=max(situated,.51*Stroke(grain,vec2(.652,.735),vec2(.24,1.),vec2(.036,.0048)));
    situated=max(situated,.55*Stroke(grain,vec2(.223,.673),vec2(-.29,1.),vec2(.038,.0039)));
    float scuff=max(max(.78*crossCut,.91*dragged)*(.34+.66*clusters),situated);
    float polish=zone*smoothstep(.22,.71,.55*Noise(grain*vec2(14.,38.)+3.)+.45*fibres);
    float matte=zone*max(scuff,smoothstep(.37,.86,.65*wear+.35*Noise(grain*vec2(78.,161.)))*.45);
    return vec4(zone,polish,wear,matte);
}

float RailForm(vec3 q) {
    float lateral=abs(2.*q.x-1.);
    float along=1.-q.z;
    float shoulder=clamp(abs(lateral-.803)/.160,0.,1.);
    float arc=cos(1.5707963*shoulder);
    return arc*arc*Band(along,.065,.142,.872,.968);
}

float MatteSteelLane(vec3 q) {
    float across=abs(2.*q.x-1.);
    float along=1.-q.z;
    return (1.-smoothstep(.092,.212,across))*Band(along,.08,.154,.728,.84);
}

float OxideFlecks(vec2 p) {
    vec2 warped=p+.00028*vec2(Noise(p*vec2(580.,883.)+6.),
                              Noise(p*vec2(690.,1090.)-8.));
    float grains=Noise(warped*vec2(2350.,3710.)+4.5);
    float fine=Noise(warped*vec2(4380.,5790.)-17.2);
    float clusters=Noise(warped*vec2(740.,1610.)+28.);
    return smoothstep(.235,.765,.55*grains+.30*fine+.15*clusters);
}

float SteelPits(vec2 face) {
    vec2 warped=face+.00053*vec2(Noise(face*vec2(498.,731.)+8.),Noise(face*vec2(508.,813.)-4.));
    float fine=Noise(warped*vec2(1418.,3020.)+6.);
    float clusters=Noise(warped*vec2(532.,1480.)-14.);
    return smoothstep(.43,.85,.57*fine+.43*clusters);
}

float SteelAbrasion(vec2 p) {
    vec2 warped=p+.00027*vec2(Noise(p*vec2(401.,731.)+7.3),
                              Noise(p*vec2(531.,862.)-4.2));
    float strokes=Noise(warped*vec2(431.,2250.)+17.4);
    float shortMarks=Noise(warped*vec2(1211.,1981.)-5.4);
    float wear=Noise(warped*vec2(2513.,2736.)+24.7);
    return smoothstep(.24,.76,.44*strokes+.37*shortMarks+.19*wear);
}

vec3 AbrasionSlopes(vec2 face, vec3 transverse, vec3 tangent, vec3 bitangent) {
    const float step=.000024;
    vec2 along=vec2(step,0.);
    vec2 across=vec2(0.,step);
    float dz=SteelAbrasion(face+along)-SteelAbrasion(face-along);
    float da=SteelAbrasion(face+across)-SteelAbrasion(face-across);
    vec3 gradient=(.000030/(2.*step))*(vec3(0.,0.,dz)+transverse*da);
    vec2 slope=clamp(-vec2(dot(gradient,tangent),dot(gradient,bitangent)),vec2(-.24),vec2(.24));
    return vec3((vec2(128.)+380.*slope)/255.,SteelAbrasion(face));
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
        float pits=SteelPits(face);
        float wear=q.x<.5 ? 1. : .64;
        float lateral=abs(2.*q.x-1.);
        float shoulder=Band(lateral,.662,.736,.857,.951)*Band(along,.065,.141,.872,.965);
        float rail=shoulder*top*wear*(.50+.50*clamp(shine,0.,1.))*(.76+.24*grains);
        float crust=smoothstep(.25,.82,.64*oxide+.34*pits);
        return vec4(top,max(.16*edge,min(1.,1.27*rail)),crust,.48*grains+.52*pits);
    }
    if(surface==3) {
        float outer=Band(abs(2.*q.x-1.),.82,.906,.963,.999)*top;
        float turn=top*max(Band(along,.01,.044,.086,.144),Band(along,.886,.926,.972,.999));
        return vec4(.89*max(top,forwardSide),max(edge*.39,outer*(.34+.66*grains))+turn*edge*.23,
                    oxide,grains);
    }
    if(surface==4) {
        float corner=Band(abs(2.*q.x-1.),.67,.86,.967,1.01);
        float shoulder=Band(abs(2.*q.z-1.),.64,.83,.963,1.01);
        float rub=max(edge*.71,top*max(corner,shoulder)*(.52+.48*grains));
        return vec4(max(top,.39*forwardSide),rub,oxide,grains);
    }
    if(surface==5) {
        float workingLength=Band(along,.455,.563,.915,.984);
        float turn=Band(q.y,.42,.57,.75,.93)*smoothstep(.26,.84,abs(n.x));
        float shoulder=max(.29*turn,Band(n.y,-.14,.08,.42,.68)*forwardSide);
        float trail=Band(along,.499,.550,.602,.673)
                   +.65*Band(along,.650,.698,.759,.809)
                   +.83*Band(along,.790,.832,.910,.971);
        float rub=workingLength*shoulder*(.48+.29*clamp(trail,0.,1.)+.21*grains)*(1.-.39*oxide);
        return vec4(workingLength*max(forwardSide,.76*turn),rub,oxide,grains);
    }
    float lip=Band(abs(2.*q.z-1.),.64,.82,.945,.995);
    float contact=lip*max(.59*top,forwardSide)*(.35+.65*grains);
    return vec4(max(forwardSide,top),max(edge*.72,contact),oxide,grains);
}

float ReturnFace(vec3 q,vec3 n) {
    return smoothstep(.41,.86,abs(n.x))*Band(q.z,.03,.110,.903,.972);
}

float ReturnCrease(vec3 q,vec3 n) {
    return Band(q.y,.409,.517,.663,.819)*ReturnFace(q,n);
}

float Relief(vec3 p,vec3 n) {
    vec3 q=clamp((p-lower)/max(upper-lower,vec3(.00001)),0.,1.);
    if(surface==0) {
        vec4 wood=Stock(p,q,n);
        vec2 grain=vec2(StockLength(p.z),q.x);
        float fibres=GrainFibres(grain)-.5;
        float fine=FibrePatina(grain)-.5;
        float micro=WristVarnish(grain.x,grain.y,n.y)
                   *(VarnishGrain(vec2(p.z,p.x))-.5);
#ifdef VARNISH_MICRODETAIL
        float polished=WristPolishedCore(grain.x,grain.y,n.y);
        float fibresUnderFilm=WristVarnish(grain.x,grain.y,n.y)
                              *(1.-.91*polished)*(VarnishMicroFibres(vec2(p.z,p.x))-.5);
        return -.000169*wood.w+(.000048*fibres+.000032*fine)*wood.x
               +.000032*micro+.000058*fibresUnderFilm;
#else
        return -.000169*wood.w+(.000048*fibres+.000032*fine)*wood.x+.000032*micro;
#endif
    }
    if(surface==1) {
        vec4 wood=Forewood(p,q,n);
        vec2 grain=vec2(q.z,q.y+.12*q.x);
        float fibres=GrainFibres(grain)-.5;
        float fine=FibrePatina(grain)-.5;
        float micro=ForewoodVarnish(1.-q.z,q.y,ForewoodFlank(q,n))
                   *(VarnishGrain(vec2(p.z,p.y+.31*p.x))-.5);
#ifdef VARNISH_MICRODETAIL
        float fibresUnderFilm=ForewoodVarnish(1.-q.z,q.y,ForewoodFlank(q,n))
                              *(VarnishMicroFibres(vec2(p.z,p.y+.31*p.x))-.5);
        return -.000101*wood.w*(.43+.57*wood.z)+(.000033*fibres+.000024*fine)*wood.x
               +.000034*micro+.000032*fibresUnderFilm;
#else
        return -.000101*wood.w*(.43+.57*wood.z)+(.000033*fibres+.000024*fine)*wood.x
               +.000034*micro;
#endif
    }
    if(surface==2) {
        float rail=RailForm(q);
        vec2 face=vec2(p.z,p.x+.62*p.y);
        float pits=SteelPits(face);
        float abrade=Noise(face*vec2(113.,2157.)+31.);
        float fine=OxideFlecks(face);
        float groove=MatteSteelLane(q);
        float profile=.000180*rail-(1.-rail)*(.000057*pits+.000026*fine)
                     -.000028*abrade*(1.-.36*rail)-.000111*groove;
        return smoothstep(.52,.93,n.y)*profile;
    }
    if(surface==3 || surface==4) {
        vec2 face=vec2(p.z,p.x+.62*p.y);
        float pits=SteelPits(face);
        return smoothstep(.33,.90,n.y)*(-.000031*pits-.000012*OxideFlecks(face));
    }
    if(surface==5) {
        vec2 face=vec2(p.z,p.x+.62*p.y);
        float exposed=Band(1.-q.z,.455,.563,.915,.984)*smoothstep(.36,.93,abs(n.x));
        float drawMarks=Noise(face*vec2(108.,2670.)+14.);
        return exposed*(.000014*(drawMarks-.5)-.000028*SteelPits(face));
    }
    if(surface==9) return -.000018*ReturnCrease(q,n);
    return 0.;
}

void main() {
    vec3 n=normalize(faceNormal);
    vec3 q=clamp((point-lower)/max(upper-lower,vec3(.00001)),0.,1.);
    if(surface==0) {
        fields=Stock(point,q,n);
    } else if(surface==1) {
        fields=Forewood(point,q,n);
    } else if(surface==7) {
        fields=vec4(0.);
    } else {
        fields=Steel(point,q,n);
    }
    vec3 grad=vec3(0.);
    if(surface<=5 || surface==9) {
        const float dx=.000024;
        vec3 stepX=vec3(dx,0.,0.);
        vec3 stepZ=vec3(0.,0.,dx);
        grad.x=(Relief(point+stepX,n)-Relief(point-stepX,n))/(2.*dx);
        grad.z=(Relief(point+stepZ,n)-Relief(point-stepZ,n))/(2.*dx);
        if(surface==1 || surface==5 || surface==9) {
            vec3 stepY=vec3(0.,dx,0.);
            grad.y=(Relief(point+stepY,n)-Relief(point-stepY,n))/(2.*dx);
        }
    }
    vec3 t=normalize(frameTangent.xyz-n*dot(n,frameTangent.xyz));
    vec3 b=cross(n,t)*sign(frameTangent.w);
    tangentSlope=(vec2(128.)+380.*clamp(-vec2(dot(grad,t),dot(grad,b)),vec2(-.30),vec2(.30)))/255.;
    float flank=smoothstep(.35,.88,abs(n.x));
    float fadedSide=smoothstep(.04,.40,n.x);
    if(surface==2) {
        float tip=Band(1.-q.z,.824,.879,.944,1.018);
        flank=tip*(1.-smoothstep(.24,.63,abs(2.*q.x-1.)))*smoothstep(.50,.93,n.y);
    }
    if(surface==0) {
        float length=StockLength(point.z);
        float wrist=Band(length,.60,.74,.93,1.10);
        float handledFinish=1.-smoothstep(.52,.86,length);
        flank*=mix(handledFinish,1.-.69*wrist,fadedSide);
    }
    float patina=.5;
    float finishOrLane=0.;
    woodTreatment=vec4(0.);
    finishRegions=vec3(0.);
    varnishRegions=vec4(0.);
    filmAbrasion=0.;
    varnishSurface=vec3(0.);
    if(surface==0) {
        float length=StockLength(point.z);
        patina=FibrePatina(vec2(length,q.x));
        woodTreatment.x=smoothstep(1.03,1.38,length)*fadedSide;
        float shoulder=Band(abs(n.x),.065,.265,.635,.894)*smoothstep(.29,.76,n.y);
        float burnished=Band(abs(n.x),.097,.147,.223,.302)*Band(length,.129,.199,.438,.514);
        float crest=Band(abs(n.x),.114,.155,.204,.260)*Band(length,.181,.247,.415,.490);
        woodTreatment.y=Band(length,.022,.109,.395,.517)*shoulder*(1.-.54*crest);
        woodTreatment.z=burnished*smoothstep(.87,.973,n.y);
        float stripCentre=.526+.031*smoothstep(.13,.29,length);
        float polishStrip=1.-smoothstep(0.011,0.026,abs(q.x-stripCentre));
        woodTreatment.w=polishStrip*Band(length,.218,.274,.418,.478);
        float heel=Band(length,.033,.075,.218,.281)*smoothstep(.47,.84,n.y);
        float wrist=Band(length,.627,.702,.846,.920)*smoothstep(.58,.89,n.y);
        finishRegions=vec3(heel,wrist,smoothstep(.550,.745,length));
        varnishRegions.x=Band(q.x,.538,.574,.674,.722)*Band(length,.625,.665,.813,.869)
                        *smoothstep(.44,.83,n.y);
        varnishRegions.y=Band(length,.692,.710,.729,.763)*Band(q.x,.374,.439,.498,.555)
                        *smoothstep(.67,.87,n.y)*(.87+.13*patina);
        float wornTail=Band(length,.722,.738,.788,.819);
        float wornToe=Band(length,.678,.692,.701,.712);
        varnishRegions.z=max(wornTail,.85*wornToe)*Band(q.x,.371,.421,.554,.615)
                        *smoothstep(.74,.897,n.y)*(.87+.13*patina);
#ifdef VARNISH_MICRODETAIL
        varnishRegions.w=WristPolishedCore(length,q.x,n.y);
#else
        varnishRegions.w=Band(length,.701,.711,.731,.753)*Band(q.x,.416,.440,.479,.517)
                        *smoothstep(.76,.91,n.y);
#endif
        float wornHalo=Band(length,.722,.734,.751,.763)*Band(q.x,.474,.496,.539,.571);
        float wornStart=Band(length,.687,.697,.706,.716)*Band(q.x,.411,.433,.484,.515);
        filmAbrasion=max(wornHalo,.60*wornStart)*smoothstep(.75,.91,n.y);
        float handled=WristVarnish(length,q.x,n.y);
        float wristFringe=handled*(1.-smoothstep(.08,.54,varnishRegions.w));
        varnishSurface=vec3(handled,VarnishGrain(vec2(point.z,point.x)),wristFringe);
        float polished=Band(length,.029,.170,.433,.520);
        float dry=Band(length,.471,.533,.630,.694);
        float remnant=Band(length,.674,.711,.752,.804);
        float wristFade=Band(length,.728,.761,.837,.899);
        finishOrLane=128./255.+(.356*polished-.469*dry+.046*remnant-.249*wristFade)*fields.x;
    } else if(surface==1) {
        patina=FibrePatina(vec2(q.z,q.y+.12*q.x));
        float length=1.-q.z;
        float shoulder=Band(length,.124,.188,.295,.424);
        float wornPolish=Band(length,.545,.641,.846,.963);
        float rubbedEnd=Band(length,.682,.765,.907,.978)*Band(q.y,.23,.36,.59,.76);
        float exposed=Band(length,.40,.57,.906,.983)*Band(q.y,.28,.44,.758,.91);
        woodTreatment.x=exposed*smoothstep(.51,.92,abs(n.x))*(.58+.42*patina);
        float sweptLength=Band(length,.115,.195,.434,.531)+.88*Band(length,.664,.738,.898,.971);
        float sweptHeight=Band(q.y,.341,.420,.539,.626);
        float wear=Noise(vec2(length,q.y)*vec2(21.,37.)+9.1);
        woodTreatment.y=sweptLength*sweptHeight*smoothstep(.79,.955,q.x)*(.58+.42*wear);
        float wornSurface=Band(length,.132,.226,.888,.969)*Band(q.y,.286,.397,.648,.758);
        float brokenFinish=smoothstep(.24,.68,Noise(vec2(length,q.y)*vec2(16.,23.)-3.6));
        float flankTilt=Band(n.y*sign(n.x),-.222,-.132,.094,.178);
        woodTreatment.z=wornSurface*flankTilt*smoothstep(.827,.968,q.x)*(.38+.62*brokenFinish);
        float lacquerShoulder=Band(q.y,.239,.339,.828,.913)*Band(length,.105,.201,.882,.973);
        float rubbedFlakes=Noise(vec2(length*18.,q.y*57.)+13.7);
        woodTreatment.w=lacquerShoulder*smoothstep(.744,.919,q.x)*(.78+.22*rubbedFlakes);
        float wornLength=Band(length,.075,.191,.892,.978)*smoothstep(.590,.878,q.x);
        float lowerRim=Band(q.y,.078,.162,.246,.347)*wornLength;
        float upperRim=Band(q.y,.754,.865,.928,.970)*wornLength;
        float matteShoulder=Band(q.y,.238,.307,.422,.521)
                           *Band(length,.083,.179,.881,.977)*smoothstep(.68,.925,q.x);
        finishRegions=vec3(lowerRim,upperRim,matteShoulder);
        float visibleFlank=ForewoodFlank(q,n);
        float uneven=.76+.24*rubbedFlakes;
        float wornLower=Band(length,.392,.540,.737,.865)*Band(q.y,.105,.181,.359,.487);
        float wornFlank=Band(length,.744,.779,.842,.887)*Band(q.y,.301,.422,.678,.799);
        varnishRegions.x=max(wornLower,.59*wornFlank)*visibleFlank*uneven;
        varnishRegions.y=Band(length,.851,.895,.952,.983)*Band(q.y,.277,.414,.757,.900)
                         *visibleFlank*uneven;
        varnishRegions.z=Band(length,.050,.136,.353,.493)*Band(q.y,.136,.239,.409,.501)
                         *visibleFlank*uneven;
        varnishRegions.w=Band(length,.235,.409,.530,.679)*Band(q.y,.637,.758,.867,.943)
                         *visibleFlank*uneven;
        filmAbrasion=Band(length,.429,.527,.678,.832)*Band(q.y,.205,.232,.293,.323)
                     *visibleFlank*(.86+.14*patina);
        float varnishedFlank=ForewoodVarnish(length,q.y,visibleFlank);
        float rubbedFinish=Band(length,.770,.838,.937,.973)*Band(q.y,.265,.355,.602,.695)
                            *visibleFlank*(.80+.20*rubbedFlakes);
        varnishSurface=vec3(varnishedFlank,VarnishGrain(vec2(point.z,point.y+.31*point.x)),rubbedFinish);
        finishOrLane=128./255.+(.234*shoulder+.429*wornPolish+.167*rubbedEnd)*fields.x;
    } else if(surface==2) {
        vec2 face=vec2(point.z,point.x+.62*point.y);
        vec2 scuffed=face+.00023*vec2(Noise(face*vec2(530.,710.)+19.),
                                       Noise(face*vec2(615.,950.)-8.));
        float wear=Noise(scuffed*vec2(1330.,2460.)+7.5);
        float oxidized=OxideFlecks(face);
        patina=smoothstep(.20,.80,.59*oxidized+.41*wear);
        finishOrLane=MatteSteelLane(q)*smoothstep(.50,.92,n.y);
        float railFace=Band(1.-q.z,.091,.167,.805,.925)*smoothstep(.44,.88,n.y);
        woodTreatment.x=Band(q.x,.032,.069,.146,.193)*railFace;
        woodTreatment.y=Band(q.x,.793,.846,.937,.979)*railFace;
        float outerTurns=max(Band(q.x,.046,.067,.116,.140),
                             Band(q.x,.867,.894,.952,.979));
        woodTreatment.z=outerTurns*Band(1.-q.z,.089,.162,.816,.943)
                        *Band(n.y,.22,.48,.760,.964);
        float rubbing=Noise(scuffed*vec2(731.,2491.)+19.7);
        float chips=Noise(scuffed*vec2(1127.,1653.)-4.8);
        woodTreatment.w=smoothstep(.16,.84,.49*rubbing+.29*chips+.22*oxidized);
        finishRegions=AbrasionSlopes(face,vec3(1.,.62,0.),t,b);
    } else if(surface>=3 && surface<=5) {
        patina=OxideFlecks(vec2(point.z,point.x+.62*point.y));
        if(surface==3) {
            float openShoulder=Band(1.-q.z,.453,.547,.827,.888)
                              *smoothstep(.958,.988,q.y)*smoothstep(.72,.94,n.y);
            woodTreatment.x=Band(q.x,.125,.142,.162,.184)*openShoulder;
            woodTreatment.y=Band(q.x,.822,.841,.870,.891)*openShoulder;
        }
        if(surface==5) {
            float broadFace=Band(q.y,.529,.602,.678,.782)*smoothstep(.45,.92,abs(n.x));
            float exposedLength=Band(1.-q.z,.474,.557,.907,.979);
            float preservedOxide=.76+.24*smoothstep(.608,.737,1.-q.z);
            finishOrLane=broadFace*exposedLength*preservedOxide*(.84+.16*patina);
            float lowerTurn=Band(q.y,.251,.317,.535,.625)*smoothstep(.708,.918,q.x);
            float darkLength=Band(1.-q.z,.425,.521,.922,.986);
            flank=lowerTurn*darkLength*(.913+.087*patina);
            float roundedSide=Band(q.y,.571,.697,.851,.953)*smoothstep(.54,.774,q.x);
            woodTreatment.x=roundedSide*exposedLength*(.87+.13*patina);
            float visibleSide=smoothstep(.68,.917,q.x);
            woodTreatment.y=Band(q.y,.487,.575,.744,.831)*visibleSide*exposedLength;
            woodTreatment.z=Band(q.y,.737,.830,.945,.991)*visibleSide*exposedLength;
        }
    } else if(surface==8) {
        patina=OxideFlecks(vec2(point.z,point.x+.62*point.y));
        float length=1.-q.z;
        float body=Band(q.y,.225,.372,.601,.767)*smoothstep(.635,.913,q.x);
        finishOrLane=body*(.78+.22*patina);
        float polishedFace=Band(q.y,.237,.366,.696,.819)*smoothstep(.53,.887,abs(n.x));
        float rubbed=Noise(vec2(1.-q.z,q.y)*vec2(5.,8.)+2.4);
        woodTreatment.x=polishedFace*(.89+.11*rubbed);
        woodTreatment.y=Band(q.y,.290,.368,.494,.576)
                       *Band(length,.101,.235,.718,.857)
                       *smoothstep(.63,.91,abs(n.x));
        float visibleFace=smoothstep(.57,.856,q.x)*smoothstep(.46,.86,abs(n.x));
        float lower=Band(q.y,.057,.102,.265,.345)*Band(length,.179,.343,.643,.794);
        float upper=Band(q.y,.552,.593,.694,.748)*Band(length,.074,.203,.535,.733);
        woodTreatment.z=(lower+.56*upper)*visibleFace*(.84+.16*patina);
        float oxideExtent=.72*(1.-smoothstep(.083,.150,length))
                         +smoothstep(.377,.728,length)*(1.-.18*smoothstep(.822,.990,length));
        woodTreatment.w=Band(q.y,.332,.395,.548,.618)*visibleFace*oxideExtent
                        *(.75+.25*rubbed);
        float exposedLower=Band(q.y,.071,.159,.269,.322)*Band(length,.372,.477,.613,.718);
        float exposedUpper=Band(q.y,.552,.608,.708,.762)*Band(length,.116,.223,.584,.754);
        float mottledFace=Band(q.y,.363,.394,.550,.630)*Band(length,.591,.711,.847,.932);
        float darkerFold=Band(q.y,.533,.598,.707,.765)*Band(length,.756,.822,.884,.921);
        finishRegions=vec3(exposedLower,exposedUpper,min(mottledFace+.55*darkerFold,1.))
                     *visibleFace*vec3(.88+.12*rubbed,.88+.12*rubbed,.84+.16*patina);
        vec2 face=vec2(point.z,point.y+.32*point.x);
        varnishRegions=vec4(AbrasionSlopes(face,vec3(.32,1.,0.),t,b),0.);
    }
    if(surface==9) {
        float side=ReturnFace(q,n);
        woodTreatment=vec4(ReturnCrease(q,n),
                           Band(q.y,.026,.071,.895,1.031)*side,
                           Band(q.y,.742,.819,.969,1.071)*side,
                           Band(q.y,-.012,.031,.168,.221)*side);
    }
    coverage=vec4(1.,flank,patina,finishOrLane);
}
