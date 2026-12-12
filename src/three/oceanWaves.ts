import { TSUNAMI_PROFILE } from '../sim/tsunamiProfile'

/** Shared geometry + shading waves: neither normals nor tsunami fronts are
 * drawn as a different surface from the water they belong to.
 */
export const OCEAN_WAVES_GLSL = /* glsl */ `
  vec2 oceanGradient(vec2 p) {
    vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.xx+q.yz)*q.zy)*2.0-1.0;
  }
  // Aperiodic gradient noise and its analytic derivatives. Two shared fields
  // bend the wave coordinates, without detaching normals from displacement.
  vec3 oceanNoise(vec2 p) {
    vec2 i=floor(p),f=fract(p);
    vec2 u=f*f*f*(f*(f*6.0-15.0)+10.0);
    vec2 du=30.0*f*f*(f*(f-2.0)+1.0);
    vec2 a=oceanGradient(i),b=oceanGradient(i+vec2(1.0,0.0));
    vec2 c=oceanGradient(i+vec2(0.0,1.0)),d=oceanGradient(i+1.0);
    float va=dot(a,f),vb=dot(b,f-vec2(1.0,0.0));
    float vc=dot(c,f-vec2(0.0,1.0)),vd=dot(d,f-1.0);
    float lo=mix(va,vb,u.x),hi=mix(vc,vd,u.x);
    vec2 grad=mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
    grad+=du*vec2(mix(vb-va,vd-vc,u.y),hi-lo);
    return vec3(grad,mix(lo,hi,u.y));
  }
  vec4 waterWave(vec2 p, vec2 direction, float wavelength, float amplitude, float speed, float time, float footprint, float seed) {
    float k = 6.283185307 / wavelength;
    vec2 across = vec2(-direction.y,direction.x);
    float bend = dot(p,across)*k*.19 + seed - time*.043;
    float packet = dot(p,direction)*k*.071 + seed*2.7 - time*.061;
    float phase = dot(p, direction) * k - time * speed + seed + sin(bend)*1.1;
    vec2 phaseGradient = direction*k + across*k*.209*cos(bend);
    float envelope = .56 + .44*sin(packet);
    vec2 envelopeGradient = direction*k*.03124*cos(packet);
    // Gaussian pixel-footprint integration, not a distance-only cutoff.
    // Short waves disappear into statistical roughness before Nyquist.
    float filterWidth = k * footprint;
    float filtered = exp(-.5*filterWidth*filterWidth);
    // A bounded harmonic sharpens the crest and broadens the trough. Filter
    // each harmonic separately: nonlinear crest shaping must not restore
    // high frequencies that the fundamental's footprint filter removed.
    float harmonicFilter=exp(-2.0*filterWidth*filterWidth);
    float shape=sin(phase)*filtered-.22*cos(phase*2.0)*harmonicFilter;
    float derivative=cos(phase)*filtered+.44*sin(phase*2.0)*harmonicFilter;
    float height = shape*amplitude*envelope;
    vec2 gradient = amplitude*(derivative*phaseGradient*envelope + shape*envelopeGradient);
    return vec4(gradient,height,max(0.0,sin(phase))*envelope);
  }
  vec4 oceanWaves(vec2 p, float time, vec2 wind, float footprint) {
    vec3 warpX=oceanNoise(p*.0019+vec2(time*.007,13.7));
    vec3 warpZ=oceanNoise(mat2(.8,-.6,.6,.8)*p*.0019+vec2(47.1,-time*.005));
    // Coordinate Jacobian keeps the displaced surface and its normals paired.
    vec2 zx=transpose(mat2(.8,-.6,.6,.8))*warpZ.xy;
    mat2 jacobian=mat2(1.0+warpX.x*.57,zx.x*.57,warpX.y*.57,1.0+zx.y*.57);
    p+=vec2(warpX.z,warpZ.z)*300.0;
    footprint*=max(length(jacobian[0]),length(jacobian[1]));
    vec2 d = normalize(wind + vec2(0.0001));
    mat2 turn = mat2(0.86,-0.51,0.51,0.86);
    vec4 a = waterWave(p, d, 419.0, 4.2, .383, time, footprint, 1.73);
    vec4 b = waterWave(p, turn*d, 271.0, 2.8, .477, time, footprint, 4.19);
    vec4 c = waterWave(p, transpose(turn)*d, 173.0, 1.9, .597, time, footprint, 9.31);
    vec4 e = waterWave(p, turn*turn*d, 109.0, 1.4, .752, time, footprint, 2.57);
    vec4 f = waterWave(p, transpose(turn)*d, 67.0, 1.05, .959, time, footprint, 6.13);
    vec4 g = waterWave(p, d, 41.3, .82, 1.22, time, footprint, 3.87);
    vec4 h = waterWave(p, mat2(.6,.8,-.8,.6)*d, 25.7, .62, 1.55, time, footprint, 8.43);
    vec4 j = waterWave(p, -turn*d, 15.1, .31, 2.02, time, footprint, 5.79);
    vec3 total=a.xyz+b.xyz+c.xyz+e.xyz+f.xyz+g.xyz+h.xyz+j.xyz;
    // An advected, non-periodic chop field makes the small wind sea
    // irregular instead of merely adding another family of parallel swells.
    vec3 chop=oceanNoise(p*.047-d*time*.19+vec2(37.2));
    float chopFilter=exp(-.5*pow(footprint*.17,2.0));
    total+=vec3(chop.xy*.115,chop.z*2.45)*chopFilter;
    mat2 crossSea=mat2(.6,-.8,.8,.6);
    vec3 shortChop=oceanNoise(crossSea*p*.14+d.yx*time*.31+81.7);
    float shortFilter=exp(-.5*pow(footprint*.48,2.0));
    total+=vec3(transpose(crossSea)*shortChop.xy*.077,shortChop.z*.55)*shortFilter;
    vec3 ripples=oceanNoise(p*.39-d*time*.67-53.1);
    total+=vec3(ripples.xy*.0585,ripples.z*.15)*exp(-.5*pow(footprint*1.3,2.0));
    float crest=max(max(e.w,f.w),max(g.w,h.w));
    return vec4(transpose(jacobian)*total.xy,total.z,crest);
  }
  // Low deep-water wave train, leading drawdown and trailing crests. Green's
  // law amplifies it over the shelf; a depth cap turns it into a shallow bore
  // rather than the former uniform 95-metre-high annular wall.
  vec3 tsunamiWave(vec2 p, float depth, vec4 wave) {
    if (wave.z < 0.0 || wave.w < 0.001 || depth < 0.05) return vec3(0.0);
    vec2 delta = p - wave.xy;
    float radius = length(delta);
    float width = ${TSUNAMI_PROFILE.width.toFixed(1)} + wave.z * ${TSUNAMI_PROFILE.spread.toFixed(3)};
    float q = (radius - wave.z) / width;
    float crestWidth = q > 0.0 ? ${TSUNAMI_PROFILE.crestWidth.toFixed(2)} : 0.85;
    float lead = exp(-q*q/(crestWidth*crestWidth));
    float dq = (q-1.25)/1.25, fq = (q+2.8)/1.35;
    float drawdown = exp(-dq*dq);
    float following = exp(-fq*fq);
    float shape = lead - drawdown * 0.32 + following * 0.38;
    float derivative = -2.0*q*lead/(crestWidth*crestWidth) + 0.64*(q-1.25)/1.5625*drawdown
      - 0.76*(q+2.8)/1.8225*following;
    float amplitude = min(wave.w * ${TSUNAMI_PROFILE.amplitude.toFixed(1)} * clamp(pow(500.0/max(depth,3.0),0.25),1.0,3.0), depth * 0.65);
    return vec3(delta / max(1.0,radius) * derivative * amplitude / width, shape * amplitude);
  }
`
