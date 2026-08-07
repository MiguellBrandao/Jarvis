import { simplexNoise4D } from './noise.glsl.js'

/**
 * Vertex shader.
 *
 * A esfera é deslocada radialmente por ruído simplex em três oitavas. A normal
 * é recalculada a partir de duas amostras tangentes — sem isso a iluminação
 * fresnel continuaria a ser a de uma esfera lisa e o relevo não se veria.
 */
export const orbVertexShader = /* glsl */ `
// uTime é uma fase acumulada em JS (dt * velocidade do estado), não o tempo
// absoluto. Isto evita um salto visual quando a velocidade do ruído muda
// ao trocar de estado.
uniform float uTime;
uniform float uAmplitude;    // RMS suavizado, 0..1
uniform vec3  uBands;        // graves / médios / agudos
uniform float uNoiseScale;
uniform float uDisplace;     // relevo de repouso
uniform float uSpike;        // reatividade aos agudos (consoantes)
uniform float uTurbulence;   // 0 = ondulado, 1 = cristas (estado "a pensar")

varying vec3  vNormal;
varying vec3  vViewDir;
varying float vDisplacement;

${simplexNoise4D}

float field(vec3 p) {
  float t = uTime;
  float n  =        snoise(vec4(p * uNoiseScale,        t));
  n += 0.50 * snoise(vec4(p * uNoiseScale * 2.1, t * 1.4));
  n += 0.25 * snoise(vec4(p * uNoiseScale * 4.3, t * 2.0 + 11.0));
  n /= 1.75;

  // abs() cria cristas afiadas em vez de ondas suaves — dá a sensação de
  // turbulência interna sem mexer na velocidade do ruído.
  return mix(n, abs(n) * 2.0 - 1.0, uTurbulence);
}

vec3 displace(vec3 p) {
  float amount = uDisplace + uAmplitude * 0.42 + uBands.z * uSpike;
  return p * (1.0 + field(p) * amount);
}

// Um vetor qualquer perpendicular a v, sem singularidades nos polos.
vec3 orthogonal(vec3 v) {
  return normalize(abs(v.x) > abs(v.z)
    ? vec3(-v.y, v.x, 0.0)
    : vec3(0.0, -v.z, v.y));
}

void main() {
  vec3 p  = normalize(position);
  vec3 t1 = orthogonal(p);
  vec3 t2 = normalize(cross(p, t1));
  const float eps = 0.035;

  vec3 d  = displace(p);
  vec3 d1 = displace(normalize(p + t1 * eps));
  vec3 d2 = displace(normalize(p + t2 * eps));

  // (t1, t2, p) é uma base direta, logo esta normal aponta para fora.
  vNormal = normalize(normalMatrix * normalize(cross(d1 - d, d2 - d)));
  vDisplacement = length(d) - 1.0;

  vec4 mvPosition = modelViewMatrix * vec4(d, 1.0);
  vViewDir = normalize(-mvPosition.xyz);

  gl_Position = projectionMatrix * mvPosition;
}
`

/**
 * Fragment shader.
 *
 * Deliberadamente sem luz direcional. O fresnel é simétrico em torno do eixo da
 * câmara, por isso não produz volume — e é isso que se quer aqui: o orb deve
 * ler-se como luz contida, não como um objeto iluminado. O relevo do ruído
 * aparece sobretudo na silhueta.
 *
 * Consequência assumida: com o alpha base a 0.30 o interior deixa passar o
 * fundo, por isso sobre fundos claros o orb fica lavado. Se um dia isso
 * incomodar, é o 0.30 no cálculo do alpha que se sobe — não a iluminação.
 */
export const orbFragmentShader = /* glsl */ `
uniform vec3  uColorA;
uniform vec3  uColorB;
uniform vec3  uColorRim;
uniform float uFresnelPower;
uniform float uRimStrength;
uniform float uOpacity;

varying vec3  vNormal;
varying vec3  vViewDir;
varying float vDisplacement;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewDir);

  float facing  = clamp(dot(n, v), 0.0, 1.0);
  float fresnel = pow(1.0 - facing, uFresnelPower);
  float relief  = smoothstep(-0.10, 0.14, vDisplacement);

  vec3 color = mix(uColorA, uColorB, relief);
  color += uColorRim * fresnel * uRimStrength;
  color += uColorB * pow(facing, 3.0) * 0.18;   // núcleo iluminado por dentro

  float alpha = clamp(uOpacity * (0.30 + fresnel * 0.95 + relief * 0.25), 0.0, 1.0);

  gl_FragColor = vec4(color, alpha);

  #include <colorspace_fragment>
}
`
