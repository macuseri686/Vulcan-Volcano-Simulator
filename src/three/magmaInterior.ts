import * as THREE from 'three'
import type { VolcanoType } from '../sim/data'
import { clamp, GLSL_NOISE, smoothstep } from '../lib/noise'
import { chamberBodyGeometry, chamberCavityGeometry, chamberFill, magmaConduitGeometry, updateChamberBody } from './chamberGeometry'

export function magmaHeightOpacity(height: number, bottom: number, top: number) {
  return 1 - .88 * smoothstep(.2, .95, (height - bottom) / Math.max(.001, top - bottom))
}

function magmaMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uRise: { value: 1 },
      uBottom: { value: -1 }, uTop: { value: 1 } },
    vertexShader: `
      attribute float aAlong;
      varying float vAlong;
      varying vec3 vLocal;
      varying vec3 vView;
      void main() {
        vAlong = aAlong;
        vLocal = position;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vView = view.xyz;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uRise;
      uniform float uBottom;
      uniform float uTop;
      varying float vAlong;
      varying vec3 vLocal;
      varying vec3 vView;
      ${GLSL_NOISE}
      float moltenField(vec3 p) {
        return (vnoise(p.xy) + vnoise(p.yz + 17.3) + vnoise(p.zx - 11.7)) / 3.0;
      }
      void main() {
        vec3 p = vLocal * 12.0;
        // Upwelling core, descending margins and laterally circulating crust.
        float up = 1.0 - smoothstep(0.1, 0.8, length(vLocal.xz));
        p.y += uTime * mix(0.20, -0.38, up);
        p.xz += vec2(sin(uTime * 0.23 + p.y), cos(uTime * 0.19 - p.y)) * 0.3;
        float field = moltenField(p + (moltenField(p * 0.63) - 0.5) * 2.0);
        float cracks = 1.0 - smoothstep(0.015, 0.04 + fwidth(field), abs(field - 0.49));
        float melt = smoothstep(0.38, 0.64, field);
        vec3 col = mix(vec3(0.12, 0.018, 0.006), vec3(2.0, 0.25, 0.012), melt);
        col += cracks * vec3(1.3, 0.23, 0.012);
        vec3 surfaceCross = cross(dFdx(vView), dFdy(vView));
        vec3 n = surfaceCross * inversesqrt(max(dot(surfaceCross, surfaceCross), 1e-12));
        if (n.z < 0.0) n = -n;
        float shape = 0.28 + 0.72 * max(0.0, dot(n, normalize(vec3(-0.4, 0.7, 0.6))));
        col *= shape;
        float height = (vLocal.y-uBottom)/max(.001,uTop-uBottom);
        float topFade = 1.0-.88*smoothstep(.2,.95,height);
        if (vAlong > uRise) discard;
        gl_FragColor = vec4(col, uOpacity*topFade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
}

/** Closed rising magma body, enclosing cavity, feeder and crooked vent path. */
export class MagmaInterior {
  readonly group = new THREE.Group()
  private body = new THREE.Mesh(chamberBodyGeometry(), magmaMaterial())
  private conduit = new THREE.Mesh(magmaConduitGeometry(), magmaMaterial())
  private feeder = new THREE.Mesh(magmaConduitGeometry(true), magmaMaterial())
  private cavity = new THREE.Mesh(chamberCavityGeometry(), new THREE.MeshBasicMaterial({
    color: 0x8e8375, transparent: true, opacity: 0, depthTest: false,
    depthWrite: false, wireframe: true,
  }))

  constructor(scene: THREE.Scene) {
    this.group.visible = false
    this.group.renderOrder = 8
    // The faint rock boundary shows the still-empty space above the liquid.
    // There is no second sill/disc.
    for (const mesh of [this.cavity, this.feeder, this.body, this.conduit]) {
      mesh.renderOrder = mesh === this.cavity ? 7 : 8
      mesh.frustumCulled = false
      this.group.add(mesh)
    }
    scene.add(this.group)
  }

  update(type: VolcanoType, baseY: number, ventY: number, progress: number, time: number, reservoir = progress) {
    const p = clamp(progress, 0, 1)
    const visibility = smoothstep(0, 0.10, p) * (1 - smoothstep(0.88, 1, p))
    this.group.visible = visibility > 0.001
    if (!this.group.visible) return visibility
    const radius = clamp(type.profile.radius * 0.18, 420, 1450)
    const halfHeight = Math.max(radius * 0.72, Math.min(1100, type.profile.height * 0.30))
    const centreY = baseY - halfHeight * 1.05
    for (const mesh of [this.body, this.cavity]) {
      mesh.position.set(0, centreY, 0)
      mesh.scale.set(radius, halfHeight, radius)
    }
    const fill = chamberFill(reservoir)
    updateChamberBody(this.body.geometry, fill, time)
    this.cavity.material.opacity = visibility * 0.045
    this.feeder.position.set(0, centreY - halfHeight * 1.95, 0)
    this.feeder.scale.set(radius, halfHeight * 1.04, radius)
    const bottom = centreY + halfHeight * 0.18
    this.conduit.position.set(0, bottom, 0)
    this.conduit.scale.set(radius, Math.max(1, ventY - bottom), radius)
    this.conduit.material.uniforms.uRise.value = smoothstep(.06, .13, p)
    this.conduit.visible = p > .06
    for (const mesh of [this.feeder, this.body, this.conduit]) {
      mesh.material.uniforms.uTime.value = time
      mesh.material.uniforms.uOpacity.value = visibility * (mesh === this.body ? 0.16 : 0.20)
      mesh.material.uniforms.uBottom.value = mesh === this.body ? -1 : 0
      mesh.material.uniforms.uTop.value = mesh === this.body ? fill
        : mesh === this.conduit ? Math.max(.01, mesh.material.uniforms.uRise.value) : 1
    }
    return visibility
  }

  hide() { this.group.visible = false }

  dispose() {
    this.group.removeFromParent()
    for (const mesh of [this.cavity, this.feeder, this.body, this.conduit]) {
      mesh.geometry.dispose()
      mesh.material.dispose()
    }
  }
}
