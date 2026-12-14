/* three.js ships no typings for examples/jsm; declare the addons we use. */

declare module 'three/addons/objects/Sky.js' {
  export class Sky {
    constructor()
    material: any
    geometry: any
    scale: any
    position: any
    [key: string]: any
  }
}

declare module 'three/addons/controls/OrbitControls.js' {
  export class OrbitControls {
    constructor(object: any, domElement?: any)
    [key: string]: any
  }
}

declare module 'three/addons/loaders/HDRLoader.js' {
  export class HDRLoader {
    constructor(manager?: any)
    [key: string]: any
  }
}

declare module 'three/addons/postprocessing/EffectComposer.js' {
  export class EffectComposer {
    constructor(renderer: any, renderTarget?: any)
    [key: string]: any
  }
}

declare module 'three/addons/postprocessing/RenderPass.js' {
  export class RenderPass {
    constructor(...args: any[])
    [key: string]: any
  }
}

declare module 'three/addons/postprocessing/UnrealBloomPass.js' {
  export class UnrealBloomPass {
    constructor(...args: any[])
    [key: string]: any
  }
}

declare module 'three/addons/postprocessing/OutputPass.js' {
  export class OutputPass {
    constructor(...args: any[])
    [key: string]: any
  }
}

declare module 'three/addons/postprocessing/SMAAPass.js' {
  export class SMAAPass {
    constructor(...args: any[])
    [key: string]: any
  }
}

declare module 'three/addons/postprocessing/ShaderPass.js' {
  export class ShaderPass {
    constructor(...args: any[])
    render(renderer: import('three').WebGLRenderer, writeBuffer: import('three').WebGLRenderTarget,
      readBuffer: import('three').WebGLRenderTarget, deltaTime: number, maskActive: boolean): void
    [key: string]: any
  }
}
