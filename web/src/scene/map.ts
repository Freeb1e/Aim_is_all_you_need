import * as T from 'three'

// AWMH is a compact indexed, Z-up mesh. No coordinates are rescaled here.
// Only the visibility mesh enters the client, never a packaged game world.
export type GeometryData = { mesh: ArrayBuffer; ambient?: ArrayBuffer }
let raw: Promise<GeometryData> | undefined
async function readLight() {
  try {
    const r = await fetch('/api/ambient')
    if (r.status !== 200) return
    const buf = await r.arrayBuffer()
    if (buf.byteLength < 32) return
    const [magic, x, y, z] = new Uint32Array(buf, 0, 4)
    if (magic === 0x4f414941 && buf.byteLength === 32 + x * y * z) return buf
  } catch {
    /* Ambient light is an optional viewer feature. */
  }
}
export function readWorld() {
  if (!raw)
    raw = Promise.all([fetch('/api/mesh'), readLight()])
      .then(async ([r, ambient]) => {
        if (!r.ok) throw new Error('Mirage 地图缓存缺失')
        const b = await r.arrayBuffer()
        const h = new DataView(b)
        if (h.getUint32(0, true) !== 0x484d5741 || h.getUint32(4, true) !== 1)
          throw new Error('三维几何格式不匹配')
        return { mesh: b, ambient }
      })
      .catch((e) => {
        raw = undefined
        throw e
      })
  return raw
}

export function makeMap({ mesh: raw, ambient }: GeometryData) {
  const [, x, y, z] = ambient ? new Uint32Array(ambient, 0, 4) : [0, 1, 1, 1]
  const [ox, oy, oz, interval] = ambient ? new Float32Array(ambient, 16, 4) : [0, 0, 0, 1]
  const light = new T.Data3DTexture(ambient ? new Uint8Array(ambient, 32) : new Uint8Array([182]), x, y, z)
  light.format = T.RedFormat
  light.minFilter = light.magFilter = T.LinearFilter
  light.unpackAlignment = 1
  light.needsUpdate = true
  const [, , nv, nt] = new Uint32Array(raw, 0, 4)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(raw, 16, nv * 3), 3))
  g.setIndex(new T.BufferAttribute(new Uint32Array(raw, 16 + nv * 12, nt * 3), 1))
  const geometry = g.toNonIndexed()
  g.dispose()
  geometry.computeVertexNormals()
  const material = new T.MeshLambertMaterial({ side: T.DoubleSide, color: 0xf0e1cb })
  const cutPoint = new T.Vector3(),
    cutNormal = new T.Vector3()
  const cut = { point: { value: cutPoint }, normal: { value: cutNormal }, xray: { value: 0 } }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      cutPoint: cut.point,
      cutNormal: cut.normal,
      xray: cut.xray,
      roomLight: { value: light },
      roomOffset: { value: new T.Vector3(ox, oy, oz) },
      roomSize: { value: new T.Vector3(x, y, z).multiplyScalar(interval) },
    })
    shader.vertexShader =
      'varying vec3 mapPosition;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nmapPosition = position;')
    shader.fragmentShader = [
      'varying vec3 mapPosition;',
      'uniform vec3 cutPoint,cutNormal; uniform float xray;',
      'uniform highp sampler3D roomLight; uniform vec3 roomOffset,roomSize;',
      'float hashNoise(vec2 p){ vec3 p3=fract(vec3(p.xyx)*0.1031); p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z); }',
      'float paper(vec2 p){vec2 a=floor(p),w=smoothstep(0.,1.,fract(p)); return mix(mix(hashNoise(a),hashNoise(a+vec2(1.,0.)),w.x),mix(hashNoise(a+vec2(0.,1.)),hashNoise(a+vec2(1.)),w.x),w.y);}',
      'float gridLine(vec2 p){vec2 a=abs(fract(p-.5)-.5)/max(vec2(.0001),fwidth(p)); return 1.-min(min(a.x,a.y),1.);}',
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'vec3 off=mapPosition-cutPoint;',
          'if(dot(off,cutNormal)>10.0 && off.z>-58.)discard;',
          'if(xray>0. && mod(gl_FragCoord.x+2.*gl_FragCoord.y,5.)>1.)discard;',
          'vec3 face=normalize(cross(dFdx(mapPosition),dFdy(mapPosition)));',
          'vec3 af=abs(face); vec2 uv=af.z>.66?mapPosition.xy:(af.x>af.y?mapPosition.yz:mapPosition.xz);',
          'float floorMix=smoothstep(.66,.95,af.z);',
          'float room=texture(roomLight,(mapPosition+face*12.-roomOffset)/roomSize).r;',
          'float daylight=smoothstep(.20,.84,room);',
          'vec3 warm=vec3(.83,.57,.33); vec3 cool=vec3(.28,.475,.655);',
          'float alcove=smoothstep(-682.,-606.,mapPosition.x)*smoothstep(-1820.,-1740.,mapPosition.y)*(1.-smoothstep(-1270.,-1170.,mapPosition.y));',
          'float shadowTint=(1.-smoothstep(-1950.,-1800.,mapPosition.x));',
          'vec3 stucco=mix(warm,cool, max(alcove*.74,shadowTint*.44));',
          'float wear=paper(uv/114.)*.47+paper(uv/26.)*.32+paper(uv*.24)*.21;',
          'float awning=smoothstep(-730.,-640.,mapPosition.x)*smoothstep(140.,335.,mapPosition.y);',
          'stucco=mix(stucco,vec3(.81,.38,.23),awning*.68);',
          'vec3 masonry=mix(stucco,vec3(.69,.612,.52),floorMix);',
          'float blocks=hashNoise(floor((uv+vec2(64.*floor(uv.y/64.),0.))/vec2(128.,64.)));',
          'masonry*=.938+blocks*.088;',
          'float strokes=gridLine(uv/64.)*(1.-smoothstep(.1,.5,length(fwidth(uv/64.))));',
          'float noise=hashNoise(floor(uv*.68));',
          'masonry*=1.-strokes*mix(.065,.16,floorMix);',
          'masonry*=.962+noise*.064;',
          'masonry*=.8+wear*.42;',
          'masonry*=mix(vec3(.32,.38,.47),vec3(1.14,1.13,1.1),daylight);',
          'masonry*=.86+.14*smoothstep(-250.,42.,mapPosition.z);',
          'diffuseColor.rgb=masonry;',
        ].join('\n'),
      ),
    ].join('\n')
  }
  const map = new T.Mesh(geometry, material)
  map.frustumCulled = false
  map.castShadow = true
  map.receiveShadow = true
  material.addEventListener('dispose', () => light.dispose())
  return Object.assign(map, { cut })
}

export function addSky(scene: T.Scene) {
  const dome = new T.Mesh(
    new T.SphereGeometry(9000, 32, 20),
    new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      vertexShader:
        'varying vec3 w; void main(){ w=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: [
        'varying vec3 w; void main(){vec3 d=normalize(w-cameraPosition);float sun=pow(max(dot(d,normalize(vec3(.6,-.6,.75))),0.),6.);',
        'vec3 col=mix(vec3(.86,.87,.81),vec3(.20,.42,.60),smoothstep(-.05,.75,d.z));',
        'vec2 plane=cameraPosition.xy+d.xy*(cameraPosition.z+480.)/max(.002,-d.z);',
        'vec2 cells=abs(fract(plane/128.-.5)-.5)/max(vec2(.0001),fwidth(plane/128.));',
        'float grid=1.-smoothstep(.15,.85,min(cells.x,cells.y));',
        'vec3 ground=vec3(.034,.048,.062)+.027*grid+vec3(.04,.05,.06)*(1.+d.z);',
        'gl_FragColor=vec4(mix(ground,col+vec3(1.,.8,.48)*sun*.15,smoothstep(-.15,.035,d.z)),1.);',
        '#include <colorspace_fragment>',
        '}',
      ].join('\n'),
    }),
  )
  scene.add(dome)
  scene.fog = new T.FogExp2(0xb9cddd, 0.000315)
  const hemi = new T.HemisphereLight(0xeaf4ff, 0xa0adc2, 1.56)
  hemi.position.set(0, 0, 1)
  const sun = new T.DirectionalLight(0xffedcf, 2.56)
  sun.position.set(650, -650, 1040)
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.camera.near = 30
  sun.shadow.camera.far = 5300
  sun.shadow.normalBias = 0.52
  sun.shadow.bias = -0.00015
  sun.shadow.radius = 2.2
  Object.assign(sun.shadow.camera, { left: -1820, right: 1820, bottom: -1820, top: 1820 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.castShadow = true
  const bounce = new T.DirectionalLight(0xc9e0ff, 0.64)
  bounce.position.set(-0.75, 0.45, 0.95)
  scene.add(sun, sun.target, bounce, hemi)
  return sun
}

export function freeTree(node: T.Object3D) {
  const materials = new Set<T.Material>()
  const geometries = new Set<T.BufferGeometry>()
  node.traverse((o) => {
    if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points) {
      if (o.geometry) geometries.add(o.geometry)
      for (const mat of Array.isArray(o.material) ? o.material : [o.material]) materials.add(mat)
    }
    if (o instanceof T.DirectionalLight) o.shadow.dispose()
  })
  for (const m of materials) m.dispose()
  for (const g of geometries) g.dispose()
}

export function xyz(a: number[]) {
  return new T.Vector3(a[0], a[1], a[2])
}
export function dir(yaw: number, pitch: number) {
  const y = (yaw * Math.PI) / 180,
    p = (pitch * Math.PI) / 180
  return new T.Vector3(Math.cos(y) * Math.cos(p), Math.sin(y) * Math.cos(p), -Math.sin(p))
}
