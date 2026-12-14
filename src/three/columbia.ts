import { Vector3, type Texture } from 'three'
import { clamp, smoothstep } from '../lib/noise'
import { activeSegment, plateScale as scale, regionalFractures, regionalVents as vents, ruptureSpan, ruptureWidth } from '../sim/columbiaFractures'
import { fissures } from '../sim/fissure'
import { inSalishSea, PUGET_GLSL, pugetHeight } from './puget'

export type RegionalVent=Vector3 & {segment?:number}
const feeders=fissures.flatMap(s=>{
  const rows=[]
  for(let z=s.lo+45;z<s.hi-35;z+=58){
    const main=regionalFractures(z).find(line=>line.strength)!
    rows.push({z,x:main.x,segment:main.segment})
  }
  return rows
})

/** The same NNW en echelon feeders as the arrival maps. Only update the
 * short active part of the curtain; the jet system owns its particle pool. */
export function columbiaVents(out:RegionalVent[],p:number,repeat:boolean,height:(x:number,z:number)=>number){
  const [cx,cz,length,start]=vents[activeSegment(p,repeat)]
  const age=repeat ? p : p-start
  let count=0
  if(age<.125)for(const row of feeders){
    const dz=row.z*length/ruptureSpan
    if(age<.005+Math.abs(dz)*.00065)continue
    const wx=(cx+.31*dz-398)*scale+row.x,wz=(cz+dz-407)*scale
    const vent:RegionalVent=out[count]??new Vector3()
    vent.segment=row.segment
    out[count++]=vent.set(wx,height(wx,wz)+4,wz)
  }
  out.length=count
  return 1-smoothstep(.055,.125,age)
}

/** Sample only the three vertices under the camera or jet. Keep the CPU
 * collision surface in step with COLUMBIA_RELIEF without streaming a mesh. */
export function regionalHeight(x:number,y:number,z:number,progress:number,flow:Texture,geo:Texture,
  cracks?:Texture,eruption=-1,cooled=false,history?:Texture){
  const edge=Math.max(Math.abs(x),Math.abs(z))
  const fx=x/scale+511.5,fz=z/scale+511.5
  function sample(tex:Texture,c:number,u=fx,v=fz,width=1024){
    const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j
    const data=tex.userData.pixels as Uint8ClampedArray
    const n=(j*width+i)*4+c,m=n+width*4
    return ((1-b)*((1-a)*data[n]+a*data[n+4])+b*((1-a)*data[m]+a*data[m+4]))/255
  }
  const p=Math.min(1,progress*1.5),t=Math.max(0,progress*3-2)
  function withIce(ground:number){
    if(!history?.userData.pixels || t<.2 || t>=1 || z>=-30 || edge>=34950)return ground
    const channel=(c:number)=>sample(history!,c,fx+128,fz+128,1280)
    const arrival=channel(0),retreat=channel(1),surface=channel(2)*1800
    const ice=smoothstep(arrival-.02,arrival+.04,t)*(1-smoothstep(retreat-.03,retreat+.04,t))
    return ground+ice*smoothstep(0,60,surface)*(1-smoothstep(32100,34950,edge))*Math.max(0,surface-ground)
  }
  if(edge>=26900 || y<=0)return withIce(y)
  function sheet(c:number,start:number,duration:number){
    const f=sample(flow,c)
    return f>=.961 ? 0 : smoothstep(0,.025,p-start-f*255/235*duration)
  }
  const main=sheet(1,.234,.444)
  let delta=9*sheet(0,.032,.139)+41*main+12*sheet(2,.727,.193)
  if(t>0){
    const salish=inSalishSea(x,z)
    const g=salish ? 1 : sample(geo,1)
    const erosion=smoothstep(.16,.54,t)*(1-smoothstep(.03,.58,g))
    const wave=(t-.55-.084*clamp((10300-x+z*.38)/26000,0,1))/.116
    const wash=smoothstep(0,.48,wave)*(1-smoothstep(.24,.66,g))
    const weathered=clamp((sample(geo,3)*255-128)/127,0,1)
    const sediment=smoothstep(0,.23,t)
    delta+=(41*(weathered-main)+42*weathered*(1-wash))*sediment+smoothstep(.09,.45,t)*Math.max(0,sample(geo,2)*1780-y)
    delta=delta*(1-erosion*.89)-Math.min(y*.52,110)*erosion
    const grade=smoothstep(.2,.52,t)*(1-smoothstep(.095,.24,g))
    delta+=(Math.max(2,38+x*.0027)-y-delta)*grade
    if(salish){
      const depth=1-sample(geo,1)
      const weight=smoothstep(0,.2,depth)
      const bed=pugetHeight(t,y+delta,depth)
      delta+=(bed-y-delta)*weight
    }
  }
  if(eruption>=0 || cooled){
    const f=sample(flow,2)
    if(f<.961)delta+=19*(cooled ? 1 : smoothstep(0,.018,eruption-.04-f*.78))
  }
  if(cracks?.userData.pixels){
    const [cx,cz,length,start]=vents[activeSegment(p,eruption>=0)]
    const dz=z/scale+407-cz
    const u=(x+(398-cx-.31*dz)*scale)/ruptureWidth*512+255.5,v=dz/length*1024+511.5
    const age=(eruption>=0 ? eruption : p-start)-Math.abs(dz)*.00065
    if(age>0 && age<.14 && u>=0 && u<511 && v>=0 && v<1023){
      const opened=smoothstep(0,.006,age)*(1-smoothstep(.06,.14,age))
      delta+=opened*(38*sample(cracks,1,u,v,512)-76*sample(cracks,0,u,v,512))
    }
  }
  const lowland=inSalishSea(x,z) ? 1-sample(geo,1) : 0
  return withIce(y+delta*(1-smoothstep(23700,26900,edge))*Math.max(smoothstep(0,40,y),smoothstep(0,.2,lowland)))
}

/** RGB = relative arrival in three successive regional flood episodes.
 * 255 denotes dry ground. The two clocks compress long quiescent intervals;
 * an optional Erupt cycle sends a fresh pulse over the last footprint. */
export const COLUMBIA_CLOCK = /* glsl */`
  ${PUGET_GLSL}
  uniform float uColumbia;
  uniform float uRegionalDeposit;
  uniform float uRiftTime;
  uniform sampler2D tLavaHeatMap;
  vec4 rupture(vec2 ground,float p){
    vec3 vent=p<.225 ? vec3(594.,487.,76.) : p<.723 ? vec3(561.,458.,94.) : vec3(532.,432.,62.);
    vec2 plate=ground*(1024./56000.)+vec2(398.,407.);
    float dz=plate.y-vent.y;
    float age=(uRiftTime>=0. ? uRiftTime : p-(p<.225 ? 0. : p<.723 ? .224 : .719))-abs(dz)*.00065;
    vec2 uv=vec2((plate.x-vent.x-.31*dz)*(56000./1024./${ruptureWidth}.),dz/vent.z)+.5;
    if(age<=0. || age>=.14 || any(greaterThan(abs(uv-.5),vec2(.5))))return vec4(0.);
    return vec4(texture2D(tLavaHeatMap,uv).rgb,age);
  }
  float coverFraction(float f){
    return (1.-step(.961,f))*max(uRegionalDeposit,smoothstep(0.,.018,uRiftTime-.04-f*.78));
  }
  float basaltTime(float p){return min(1.,p*1.5);}
  float recentTime(float p){return max(0.,p*3.-2.);}
  float weatheredContact(float a){return clamp((a*255.-128.)/127.,0.,1.);}
  float mapWeight(vec2 p){return 1.-smoothstep(23700.,26900.,max(abs(p.x),abs(p.y)));}
  float glaciation(float t){return smoothstep(.31,.55,t)*(1.-smoothstep(.79,.96,t));}
  float scourTime(float t,vec2 p){
    return (t-.55-.084*clamp((10300.-p.x+p.y*.38)/26000.,0.,1.))/.116;
  }
  vec3 floodAges(vec3 field,float progress){
    vec3 travel=field*(255./235.);
    vec3 age=progress-vec3(.032,.234,.727)-travel*vec3(.139,.444,.193);
    return mix(age,vec3(-1.),step(vec3(.961),field));
  }
`

export const COLUMBIA_RELIEF = /* glsl */`
  float regionalIce=0.;
  if(uColumbia>.5){
    vec2 uv=position.xz/56000.+.5;
    vec3 field=texture2D(tLavaFootprint,uv).rgb;
    vec4 geo=texture2D(tCoverMask,uv);
    float inlet=inSalishSea(position.xz) ? 1.-geo.g : 0.;
    if(inlet>0.)geo.g=1.;
    float p=basaltTime(uFormation), t=recentTime(uFormation);
    vec3 sheets=smoothstep(vec3(0.),vec3(.025),floodAges(field,p));
    float bed=dot(sheets,vec3(9.,41.,12.));
    float channel=1.-smoothstep(.03,.58,geo.g);
    float erosion=smoothstep(.16,.54,t)*channel;
    float wash=smoothstep(.0,.48,scourTime(t,position.xz))*(1.-smoothstep(.24,.66,geo.g));
    float weathered=weatheredContact(geo.a);
    float silt=(41.*(weathered-sheets.g)+42.*weathered*(1.-wash))*smoothstep(0.,.23,t);
    float rise=smoothstep(.09,.45,t)*max(0.,geo.b*1780.-position.y);
    float delta=(bed+silt+rise)*(1.-erosion*.89)-min(position.y*.52,110.)*erosion;
    // Grade the channel floor continuously toward the Pacific. Interpolate
    // through the banks rather than painting river water up steep cliffs.
    float grade=smoothstep(.2,.52,t)*(1.-smoothstep(.095,.24,geo.g));
    delta=mix(delta,max(2.,38.+position.x*.0027)-position.y,grade);
    float basin=smoothstep(0.,.2,inlet)*step(.001,position.y);
    if(basin>0.){
      float scour=smoothstep(.48,.70,t)*smoothstep(.015,.46,inlet);
      float floorY=mix(position.y+delta,-8.-129.*inlet,scour);
      delta=mix(delta,floorY-position.y,basin);
    }
    vec4 crack=rupture(position.xz,p);
    float opened=smoothstep(0.,.006,crack.a)*(1.-smoothstep(.06,.14,crack.a));
    delta+=opened*(38.*crack.g-76.*crack.r)+19.*coverFraction(field.b);
    transformed.y+=delta*mapWeight(position.xz)*max(basin,smoothstep(0.,40.,position.y));
    if(t>.2 && t<1. && position.z< -30.){
      vec3 history=texture2D(tIceHistory,(position.xz/70000.+.5)*vec2(1.,2.)).rgb;
      float surface=history.b*1800.;
      float edge=max(abs(position.x),abs(position.z));
      float ice=smoothstep(history.r-.02,history.r+.04,t)*(1.-smoothstep(history.g-.03,history.g+.04,t));
      regionalIce=ice*smoothstep(0.,60.,surface)*(1.-smoothstep(32100.,34950.,edge));
      transformed.y+=regionalIce*max(0.,surface-transformed.y);
    }
  }
`

export const COLUMBIA_SURFACE = /* glsl */`
  if(uColumbia>.5){
    vec2 ground=vTerrainPos.xz;
    float tongues=landFbm(ground*.0014+macro2*.28);
    float p=basaltTime(uFormation), t=recentTime(uFormation);
    vec3 ages=floodAges(floodField,p)+(.5-tongues)*.043*smoothstep(vec3(.005),vec3(.115),floodField);
    vec3 flow=smoothstep(vec3(0.),vec3(.004),ages)*
      (1.-smoothstep(vec3(.016,.038,.018),vec3(.056,.091,.072),ages));
    float advancing=max(flow.x,max(flow.y,flow.z))*(1.-smoothstep(.97,1.,p));
    float episode=p<.225 ? 0. : p<.723 ? 1. : 2.;
    float feeder=episode<.5 ? floodField.r : episode<1.5 ? floodField.g : floodField.b;
    float fresh=coverFraction(floodField.b);
    float cooling=0.;
    if(uRiftTime>=0.){
      float age=uRiftTime-.04-floodField.b*.78;
      cooling=smoothstep(.025,.174,age+.052*(tongues-.5));
      advancing=smoothstep(0.,.012,age)*(1.-cooling)*(1.-step(.961,floodField.b));
      feeder=floodField.b;
    }
    float source=(1.-smoothstep(.001,.014,feeder))*advancing;
    float basalt=clamp(lavaStone,0.,1.);
    float lowland=1.-smoothstep(180.,590.,vElev);
    vec3 ranges=mix(vec3(.15,.126,.093),vec3(.048,.087,.039),lowland);
    ranges*=.32+macro2*.52+macro3*.22+tongues*.8;
    vec4 geography=texture2D(tCoverMask,ground/56000.+.5);
    float inlet=inSalishSea(ground) ? 1.-geography.g : 0.;
    if(inlet>0.)geography.g=1.;
    float cover=weatheredContact(geography.a);
    float contact=smoothstep(.03,.97,cover+cover*(1.-cover)*((tongues-.5)*1.52+macro3-.5));
    basalt=mix(basalt,contact,smoothstep(0.,.21,t));
    float inside=mapWeight(ground);
    float ridge=smoothstep(250.,820.,vElev+180.*(tongues-.5));
    float stone=max(ridge,1.-smoothstep(.5,.94,projectionNormal.y));
    ranges=mix(ranges,(rockCol*1.53+rockPhoto*3.4)*(.54+.65*tongues+.24*lumRock),stone);
    float mantle=clamp((tongues-.22)*1.5+macro2*.19,0.,1.);
    vec3 cooled=mix(vec3(.016,.014,.015),vec3(.112,.084,.055),mantle);
    cooled*=.42+macro3*.64+grain*.45;
    cooled*=1.-.18*step(floodField.b,.96)*smoothstep(.0,.06,ages.b);
    col=mix(ranges,cooled,basalt)*(.53+.53*projectionNormal.y);
    if(t>0.){
      float g=max(0.,geography.g+(tongues-.5)*.115+(macro3-.5)*.045);
      float silt=smoothstep(.0,.24,t+.075*(tongues-.5))*basalt;
      float cut=smoothstep(.16,.54,t)*(1.-smoothstep(.05,.56,g));
      float wave=scourTime(t,ground);
      float floodway=1.-smoothstep(.23,.69,g+.14*(tongues-.5));
      float wash=smoothstep(0.,.47,wave)*floodway;
      float wall=max(cut,wash)*inside;
      float beds=landNoise(vec2(vElev*.042+tongues*1.72,macro3*2.1+ground.x*.00047));
      vec3 layers=mix(rockCol*.63,rockPhoto*4.8+vec3(.066,.052,.035),beds);
      layers*=.5+.37*lumRock+.5*macro2;
      vec3 loess=mix(vec3(.13,.085,.046),vec3(.36,.265,.142),tongues)*(.66+.29*grain+.33*macro3);
      float shrubs=landFbm(ground*.0046+macro3);
      loess=mix(loess,ranges,smoothstep(.36,.76,shrubs+wall*.16)*.56);
      col=mix(col,loess,silt*.94);
      col=mix(col,layers,wall*mix(.46,1.,basalt)*(.51+.48*smoothstep(.28,.66,beds+stone*.35)));
      col=mix(col,ranges,stone*smoothstep(.12,.44,t)*(1.-wall));
      float cold=glaciation(t);
      float sheet=smoothstep(.04,.67,vSheet+(tongues-.5)*.13);
      // Wetter western ranges support ice below the interior snowline.
      float interior=smoothstep(-4500.,3000.,ground.x);
      float limit=1750.+interior*1290.+clamp(ground.y*.058,-240.,510.);
      float alpine=smoothstep(limit,limit+425.,geography.b*3825.+cold*1050.+(tongues-.5)*450.);
      float ice=max(sheet,alpine*smoothstep(.25,.46,t)*inside);
      vec3 glacier=mix(vec3(.22,.45,.59),vec3(.91,.96,1.),clamp(tongues+.3*grain,0.,1.));
      col=mix(col,glacier*(.83+.22*lumSnow),ice);
      float surge=smoothstep(0.,.15,fract(wave))*(1.-smoothstep(.35,.88,fract(wave)));
      surge*=step(0.,wave)*(1.-step(3.,wave))*floodway*basalt;
      float stream=(1.-smoothstep(.052,.17,g))*smoothstep(.2,.52,t)*(1.-ice);
      vec3 water=mix(vec3(.014,.078,.105),vec3(.16,.26,.245),surge);
      water*=.67+.37*shrubs+.44*landNoise(ground*.016+uShoreTime*.06);
      water+=vec3(.34,.39,.4)*surge*smoothstep(.55,.76,landNoise(ground*.006+uShoreTime*.47));
      col=mix(col,water,inside*max(stream,surge));
    }
    // The optional eruption is younger than the loess and the glacial
    // channels. Keep its solid substrate even when radiant heat reaches zero.
    float plates=landNoise(ground*.006+vec2(tongues*2.,macro2));
    vec3 cap=mix(cooled,rockCol*.74+rockPhoto*1.85,.46)*(.39+.83*plates+.32*macro2);
    col=mix(col,cap,fresh);
    if(advancing>.001){
      float slabs=landFbm(ground*.0022+vec2(uShoreTime*.095,tongues*.58));
      float seams=1.-smoothstep(.01,.079,abs(slabs-.48));
      float liquid=.035+.58*smoothstep(.41,.71,slabs)+seams*.29;
      float nearVent=1.-smoothstep(.008,.055,feeder);
      float crust=landNoise(ground*.071+vec2(uShoreTime*.3,tongues));
      liquid*=mix(1.,.12+.53*crust,nearVent);
      liquid*=mix(1.,.13+seams*.92,cooling);
      totalEmissiveRadiance+=vec3(4.7,.48,.018)*advancing*liquid+
        vec3(.46,.068,.004)*source*crust;
    }
    vec4 crack=rupture(ground,p);
    float opened=smoothstep(0.,.006,crack.a)*(1.-smoothstep(.06,.14,crack.a));
    float broken=max(crack.r,crack.g)*opened;
    col=mix(col,rockCol*(.14+.58*crack.g),broken);
    totalEmissiveRadiance*=1.-broken*.96;
    float fire=crack.b*smoothstep(.005,.014,crack.a)*(1.-smoothstep(.05,.104,crack.a));
    float pulse=landNoise(vec2(ground.y*.011,uShoreTime*1.2));
    totalEmissiveRadiance+=vec3(2.7,.42,.009)*fire*(.15+macro3)*(.12+pulse*1.4);
    // Modern boundaries are a cartographic overlay, not Miocene features.
    float width=clamp(length(fwidth(ground))*.031,.87,2.3);
    float riverside=smoothstep(.18,.52,t)*(1.-smoothstep(.16,.39,geography.g));
    width*=1.-.38*riverside;
    float dist=geography.r*8.23;
    float ink=inside*smoothstep(4200.,16500.,groundDistance)*(1.-.74*riverside)*(1.-advancing);
    float border=(1.-smoothstep(width*.36,width,dist))*ink;
    col*=1.-.7*ink*(1.-smoothstep(width,width*1.84,dist));
    totalEmissiveRadiance+=vec3(.66,.53,.32)*border;
  }
`
