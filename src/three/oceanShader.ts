import { GLSL_NOISE } from '../lib/noise'
import { OCEAN_WAVES_GLSL } from './oceanWaves'
import { TSUNAMI_PROFILE } from '../sim/tsunamiProfile'
import { foamSpan } from './hydrothermal'
import { PUGET_GLSL } from './puget'

const COMMON = /* glsl */ `
  uniform float uTime, uExtent, uMaskTexel;
  uniform sampler2D tMask;
  uniform vec2 uWind;
  uniform vec4 uWave;
  uniform float uSkyWeather;
  uniform float uRegional,uRegionalTime;
  uniform sampler2D tRegionalCoast;
  ${PUGET_GLSL}
  ${GLSL_NOISE}
  ${OCEAN_WAVES_GLSL}
  vec4 shoreField(vec2 world) {
    vec2 uv = (world / (uExtent * 2.0) + 0.5) * (1.0-uMaskTexel) + uMaskTexel*0.5;
    vec4 field=texture2D(tMask, clamp(uv, uMaskTexel*0.5, 1.0-uMaskTexel*0.5));
    // The moving ice and shore occlude this sea-level surface by depth.
    // Leave a small underlap at narrow passages between survey samples.
    if(uRegional>.5 && uRegionalTime>.62 && inSalishSea(world)){
      float inlet=1.-texture2D(tRegionalCoast,world/56000.+.5).g;
      float uncover=smoothstep(.62,.72,uRegionalTime);
      float basin=(13.+inlet*112.)*uncover;
      if(field.r<basin)field=vec4(basin,0.,0.,basin*3.);
    }
    return field;
  }
`

export const OCEAN_VERTEX = /* glsl */ `
  attribute float aWaveSpacing;
  varying vec3 vWorld;
  uniform vec3 uCam;
  ${COMMON}
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    #ifdef TSUNAMI_PATCH
      float width = ${TSUNAMI_PROFILE.width.toFixed(1)}+uWave.z*${TSUNAMI_PROFILE.spread.toFixed(3)};
      wp = vec4(uWave.x+position.x*max(0.0,uWave.z+position.y*width),
        modelMatrix[3].y,uWave.y+position.z*max(0.0,uWave.z+position.y*width),1.0);
    #endif
    vec2 w = wp.xz;
    vec4 field = shoreField(w);
    float depth = max(0.0, field.r);
    vec4 waves = oceanWaves(w, uTime, uWind, aWaveSpacing*.65);
    float shallow = smoothstep(0.0, 18.0, depth);
    float distanceFade = 1.0 - smoothstep(10000.0, 30000.0, length(w - uCam.xz));
    float weather = 1.0 + uSkyWeather * 0.65;
    vec3 tsunami = tsunamiWave(w, depth, uWave);
    float shorePhase = field.a * 0.075 + uTime * 1.15;
    float shoreSwell = sin(shorePhase) * min(1.5, depth * 0.35) * (1.0 - smoothstep(12.0, 50.0, depth)) *
      exp(-.5*pow(aWaveSpacing*.075,2.0));
    wp.y += 0.08 + waves.z * shallow * distanceFade * weather + shoreSwell + tsunami.z;
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

export const OCEAN_FRAGMENT = /* glsl */ `
  precision highp float;
  varying vec3 vWorld;
  uniform vec3 uCam, uSunDir, uSunColor, uDeep, uShallow, uSky, uSkyTop, uFog;
  uniform float uCameraHeight;
  uniform float uClosedVent;
  uniform float uFogDensity, uDaylight, uHasPanorama;
  uniform sampler2D tNormal, tPanorama, tBubbles;
  ${COMMON}
  void main() {
    vec2 w = vWorld.xz;
    // Once the rim seals, neither waves nor residual bubble foam can
    // cross the scalloped divide into the lower, lava-filled crater.
    if(uClosedVent>.5 && dot(w,w)<13000.){
      float a=atan(w.y,w.x);
      if(length(w)<99.*(1.+.09*sin(3.*a)+.045*cos(7.*a))) discard;
    }
    if(uWave.z>=0.0 && uWave.w>.001) {
      float q=(length(w-uWave.xy)-uWave.z)/(${TSUNAMI_PROFILE.width.toFixed(1)}+uWave.z*${TSUNAMI_PROFILE.spread.toFixed(3)});
      #ifndef TSUNAMI_PATCH
        // Keep a small underlap below the patch's polygonal outer edges, so
        // its circular cutout cannot expose hairline cracks between meshes.
        if(q> -4.9 && q<2.9) discard;
      #endif
    }
    float camDist = length(uCam - vWorld);
    float footprint = max(length(dFdx(w)),length(dFdy(w)));
    vec4 field = shoreField(w);
    float depth = max(0.0, field.r);
    vec4 waves = oceanWaves(w, uTime, uWind, footprint);
    vec2 g = waves.xy * smoothstep(0.0, 18.0, depth) * (1.0 + uSkyWeather * 0.65);
    vec2 wind = normalize(uWind+vec2(.0001));
    vec2 flow = w-wind*uTime*4.5;
    float gust = clamp(.5+oceanNoise(w*.0023+wind*uTime*.008).z*1.6,0.0,1.0);
    float turbulence = clamp(.5+oceanNoise(mat2(.8,-.6,.6,.8)*flow*.014+27.3).z*1.5 *
      exp(-.5*pow(footprint*.04,2.0)),0.0,1.0);
    vec3 tsunami = tsunamiWave(w, depth, uWave);
    g += tsunami.xy;
    float shorePhase = field.a * 0.075 + uTime * 1.15;
    float shoreStrength = min(1.5, depth * 0.35) * (1.0 - smoothstep(12.0, 50.0, depth));
    float surfFilter = exp(-.5*pow(footprint*.075,2.0));
    g += field.gb * cos(shorePhase) * 0.075 * shoreStrength * surfFilter;
    // Ripples are resolved only near the camera. At orbit scale their
    // variance contributes to a broad highlight instead of a crosshatch.
    float detailFade = 1.0 - smoothstep(1.0, 12.0, footprint);
    mat2 turn = mat2(0.8,-0.6,0.6,0.8);
    vec2 drift = uWind*uTime;
    vec2 warp = vec2(vnoise(w*.0017+uTime*.006),vnoise(w*.0021-uTime*.004)) * .7;
    vec2 n1 = texture2D(tNormal, w * 0.006 + drift * 0.008 + warp).xy * 2.0 - 1.0;
    vec2 n2 = texture2D(tNormal, turn * w * 0.017 - uWind.yx * uTime * 0.013 + warp.yx).xy * 2.0 - 1.0;
    vec2 n3 = texture2D(tNormal, turn * w * 0.043 + uTime * 0.019 - warp).xy * 2.0 - 1.0;
    g += (n1 * 0.48 + n2 * 0.32 + n3 * 0.2) * detailFade * (0.24 + uSkyWeather * 0.18);
    vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 V = normalize(uCam - vWorld);
    float fresnel = 0.02 + 0.74 * pow(1.0 - clamp(dot(N,V),0.0,1.0),5.0);
    vec3 R = reflect(-V,N);
    vec3 reflection = mix(uSky, uSkyTop, pow(clamp(R.y,0.0,1.0),0.55));
    reflection *= 0.015 + uDaylight * 0.985;
    if (uHasPanorama > 0.5 && uSkyWeather < 0.95) {
      vec2 photoUV = vec2(atan(R.z,R.x)/6.283185307+0.5, asin(clamp(R.y,-1.0,1.0))/3.14159265+0.5);
      vec3 photo = min(texture2D(tPanorama,photoUV).rgb,vec3(4.0)) * uDaylight * 0.35;
      // A wind-roughened sea reflects a broad sky lobe, not a sharp HDR
      // panorama stretched over slow, mirror-smooth undulations.
      reflection = mix(reflection,photo,0.22*(1.0-uSkyWeather));
    }
    vec3 overcast = mix(vec3(0.22,0.27,0.3),vec3(0.08,0.11,0.14),uSkyWeather) * (0.015+uDaylight*0.985);
    reflection = mix(reflection,overcast,uSkyWeather * 0.85);
    // Beer-Lambert absorption: depth changes water colour continuously rather
    // than selecting one flat turquoise strip along a quantized mask.
    vec3 transmission = exp(-depth * vec3(0.034,0.017,0.011));
    vec3 bottom = mix(vec3(0.10,0.125,0.105),uShallow,0.5);
    vec3 body = uDeep * (1.0-transmission) + bottom * transmission;
    body *= 0.025 + uDaylight * 0.975;
    float faceLight = clamp(dot(N,normalize(uSunDir+vec3(.0,.35,.0))),0.0,1.0);
    body *= .72 + faceLight*.38;
    float crestLight = smoothstep(-.5,3.5,waves.z) * (.3+turbulence*.7);
    body += uShallow * crestLight * .12 * uDaylight * smoothstep(2.0,25.0,depth);
    vec3 col = mix(body,reflection,fresnel);
    float sunDot = max(0.0,dot(R,uSunDir));
    float normalVariance = dot(dFdx(N),dFdx(N))+dot(dFdy(N),dFdy(N));
    float roughVariance = .025 + gust*.035 + .04*(1.0-detailFade);
    float sunPower = 2.0 / (roughVariance + normalVariance*6.0);
    col += uSunColor * uDaylight * pow(sunDot,sunPower) * (sunPower/180.0);

    // Shore-normal surf, not concentric bands in a low-bit-depth depth map.
    // The front travels landward; laced whitewash trails behind each crest.
    vec2 shoreFlow = field.gb;
    vec2 foamP = w - shoreFlow * uTime * 3.5;
    float lace = vnoise(foamP * 0.11 + vnoise(foamP * 0.027) * 2.0);
    float bubbles = vnoise(foamP * 0.31 + 31.0);
    float phase = shorePhase + (vnoise(w*0.018)-0.5)*0.9;
    float front = mix(.105,pow(max(0.0,sin(phase)),14.0),surfFilter);
    float wash = smoothstep(-0.6,0.2,sin(phase-0.6)) * (1.0-smoothstep(0.5,1.0,sin(phase-0.6)));
    float breaker = (1.0-smoothstep(9.0,35.0,depth)) * smoothstep(-0.3,1.5,field.r) *
      (1.0-smoothstep(170.0,320.0,max(0.0,field.a)));
    float shoreFoam = breaker * (front * (0.5+lace*0.5) + wash * smoothstep(0.4,0.74,lace)*0.48);
    float contact = (1.0-smoothstep(0.0,2.5,depth)) * smoothstep(0.35,0.7,lace) * 0.35;
    // Intermittent open-water breaking plus older, wind-stretched foam.
    // The coverage tends to its mean when crests become sub-pixel, rather
    // than vanishing and leaving the distant sea polished like glass.
    float crestBreak = smoothstep(.66,.90,waves.w) *
      smoothstep(.38,.72,turbulence) * (.30+gust*.70);
    float resolvedCaps = smoothstep(.12,.46,crestBreak) *
      (.25+.75*lace);
    float resolved = exp(-.5*pow(footprint*.13,2.0));
    float capCoverage = mix(.003+gust*.009,resolvedCaps,resolved);
    float foamStreak = clamp(.5+oceanNoise(vec2(dot(flow,wind)*.026,
      dot(flow,vec2(-wind.y,wind.x))*.048)).z*1.7,0.0,1.0);
    // Whitecaps are aerated, translucent foam, not opaque white paint. Seen
    // from directly above there is no bright foam wall to catch the sun, so
    // their albedo and coverage fall back toward the grey sea.
    float viewUp = clamp(dot(N,V),0.0,1.0);
    float topDown = smoothstep(.45,.95,viewUp);
    // Keep the breakup soft: hard holes and islands shred the crest field
    // into thin scratch-like strands when it is viewed from above.
    float foamBreakup = .62+.38*smoothstep(.25,.65,
      oceanNoise(w*.0053+wind*uTime*.01+19.4).z*1.6+.5);
    float oldFoam = smoothstep(.72,.92,foamStreak) * smoothstep(.48,.80,turbulence)*.07*resolved*foamBreakup;
    float caps = (capCoverage*foamBreakup + oldFoam) * (.55+uSkyWeather*.45) * smoothstep(4.0,25.0,depth);
    float bore = smoothstep(0.2,0.55,max(0.0,tsunami.z)/max(1.0,depth)) *
      (1.0-smoothstep(20.0,65.0,depth)) * smoothstep(0.3,0.75,lace);
    float waveQ=(length(w-uWave.xy)-uWave.z)/(${TSUNAMI_PROFILE.width.toFixed(1)}+uWave.z*${TSUNAMI_PROFILE.spread.toFixed(3)});
    // A narrow aerated lip on the tall crest, not foam across the entire
    // long-wave shoulder. Broken coverage avoids an opaque white hoop.
    float crestLip=exp(-pow((waveQ-.015)/.095,2.0))*
      smoothstep(8.0,35.0,max(0.0,tsunami.z))*
      (.45+.55*smoothstep(.25,.75,.5+oceanNoise(w*.018+uTime*.08).z));
    crestLip*=step(0.0,uWave.z)*smoothstep(.01,.1,uWave.w);
    // The long front must remain readable offshore, without painting a
    // breaking white foam ring over deep water. A raised, lighter water face
    // grades back into the ordinary ocean on either side of the wave train.
    float waveFront = smoothstep(1.5,9.0,max(0.0,tsunami.z));
    col = mix(col,col*1.22+vec3(.018,.055,.060)*uDaylight,waveFront*.65);
    // Grazing views see the white, aerated crest wall; overhead views see
    // mostly the darker water between bubbles. Keep both at the same coverage.
    float openFoam = clamp(caps,0.0,0.70) * mix(1.15,.24,topDown) + bore*.7;
    float foam = clamp(shoreFoam + contact + openFoam + crestLip*mix(.85,.5,topDown),0.0,0.95);
    foam *= 0.8 + bubbles * 0.2;
    vec2 bubbleUv=.5+(w+vec2(turbulence-.5,gust-.5)*46.)/${foamSpan.toFixed(1)};
    float upwelling=texture2D(tBubbles,bubbleUv).r;
    float froth=0.;
    if(upwelling>.01){
      vec2 driftP=w-wind*uTime*2.4;
      float curl=vfbm(driftP*.032+vec2(foamStreak,turbulence)*.83);
      float web=1.-smoothstep(.012,.094,abs(curl-.48));
      float broken=smoothstep(.27,.74,curl*.76+lace*.26+.17*foamStreak);
      froth=smoothstep(.01,.82,upwelling)*(.09+.62*broken+.24*web)*(.48+.52*bubbles);
      col+=vec3(.012,.084,.09)*upwelling*uDaylight;
    }
    foam=max(foam,froth);
    vec3 crestColor = mix(vec3(0.70,0.78,0.80),vec3(0.30,0.38,0.39),topDown*.9) *
      (0.025+uDaylight*0.975);
    vec3 surfColor = vec3(0.82,0.89,0.91) * (0.025+uDaylight*0.975);
    vec3 foamColor = mix(crestColor,surfColor,
      clamp((shoreFoam+contact+crestLip*.65+froth)/max(1e-3,foam),0.0,1.0));
    col = mix(col,foamColor,foam);
    if(uRegional>.5 && uRegionalTime>.62 && inSalishSea(w)){
      // Juan de Fuca clears before Admiralty Inlet. Pale glacial lakes
      // give way to marine water moving from the strait into the Sound.
      float south=smoothstep(-9000.,-2400.,w.y);
      float arrival=mix(.735,.893+.059*south,smoothstep(-11700.,-9250.,w.x)*smoothstep(-10300.,-8680.,w.y));
      float fresh=1.-smoothstep(arrival,arrival+.038,uRegionalTime);
      col=mix(col,vec3(.14,.39,.4)*(.06+.94*uDaylight)*(.74+.43*turbulence),fresh*.62*smoothstep(-15800.,-13700.,w.x));
      float boundary=texture2D(tRegionalCoast,w/56000.+.5).r*8.23;
      float width=clamp(length(fwidth(w))*.031,.87,2.3);
      col+=vec3(.66,.53,.32)*(1.-smoothstep(.36*width,width,boundary))*smoothstep(4200.,16500.,camDist);
    }
    float fog = 1.0-exp(-camDist*camDist*uFogDensity*uFogDensity);
    if(uRegional>.5)fog=max(fog,smoothstep(34600.,43500.,length(w)));
    col = mix(col,uFog,clamp(fog,0.0,1.0));
    float opacity = 1.0-exp(-depth*0.13);
    if(uRegional>.5)opacity=max(opacity,smoothstep(35200.,37500.,length(w)));
    opacity = max(opacity,foam*0.92);
    // Avoid an opaque sheet popping across the near plane on surfacing.
    opacity *= smoothstep(0.,6.,uCameraHeight);
    if (opacity < 0.008) discard;
    gl_FragColor = vec4(col,opacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
