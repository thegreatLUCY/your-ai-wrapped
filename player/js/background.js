// Full-bleed WebGL background: soft flowing shapes in the slide palette, grain,
// pointer bend + tap ripple, and an ink-bloom crossfade between palettes.

const VERT = `attribute vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

const FRAG = `
precision highp float;
uniform vec2 res; uniform float time;
uniform vec3 gA, a1, a2, a3; uniform float sA;   // outgoing palette + shape seed
uniform vec3 gB, b1, b2, b3; uniform float sB;   // incoming palette + shape seed
uniform vec2 bloomC; uniform float bloomR;        // transition circle (uv space)
uniform vec2 ptr; uniform float ptrAmt;
uniform vec3 ripple;                              // xy = uv, z = age (s), <0 = none
uniform float style;                              // 0 paper, 1 midnight, 2 riso
uniform float frame;

float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),u.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float v=0., a=.5; for(int i=0;i<5;i++){ v+=a*noise(p); p=p*2.03+17.1; a*=.5; } return v; }

// Three drifting, domain-warped blobs -> weights for the three inks.
vec3 field(vec2 uv, float seed){
  float t = time*.17;
  vec2 q = vec2(fbm(uv*1.6+seed+t), fbm(uv*1.6-seed*1.3-t));
  vec2 w = uv + (q-.5)*.55;
  vec3 f;
  for(int i=0;i<3;i++){
    float fi=float(i);
    vec2 c = vec2(.5+.34*sin(t*(1.+fi*.37)+seed*3.1+fi*2.1), .5+.38*cos(t*(.8+fi*.29)+seed*1.7+fi*1.3));
    c.y = mix(.15,.85,c.y);
    float d = length((w-c)*vec2(1.,.62));
    f[i] = smoothstep(.42+fi*.03, .02, d);
  }
  return f;
}

vec3 paint(vec2 uv, vec3 g, vec3 c1, vec3 c2, vec3 c3, float seed){
  vec3 f = field(uv, seed);
  vec3 col = g;
  if(style < .5){            // paper: translucent inks, multiplied
    col *= mix(vec3(1.), c1, f.x*.92);
    col *= mix(vec3(1.), c2, f.y*.85);
    col *= mix(vec3(1.), c3, f.z*.8);
    col = mix(col, g, .08);
    // brightness floor: deep inks (blue, green) lift back toward the paper so dark type stays legible
    float pl = dot(col, vec3(.299,.587,.114));
    col = mix(col, g, clamp((.62 - pl)/.45, 0., 1.)*.55);
  } else if(style < 1.5){    // midnight: additive glow on black
    col += c1*pow(f.x,1.6)*.95 + c2*pow(f.y,1.6)*.85 + c3*pow(f.z,1.8)*.75;
    col += (c1+c2)*.04*fbm(uv*3.+time*.05);
    // soft luminance ceiling (~0.3): yellow/cyan/green glows keep their colour but can't wash out white type
    float lum = dot(col, vec3(.299,.587,.114));
    col *= 1.25/(1. + lum/.3);
  } else {                   // riso: halftone dots, two inks, misregistered
    vec2 cell = uv*vec2(res.x/res.y,1.)*72.;
    vec2 gp = fract(cell)-.5; float dotd = length(gp);
    float k1 = smoothstep(.25,1.,f.x)*.55 + smoothstep(.4,1.,f.z)*.15, k2 = smoothstep(.3,1.,f.y)*.5 + smoothstep(.4,1.,f.z)*.12;
    vec2 cell2 = (uv+vec2(.004,-.003))*vec2(res.x/res.y,1.)*72.;
    float dot2 = length(fract(cell2*mat2(.966,-.259,.259,.966))-.5);
    col *= mix(vec3(1.), mix(vec3(1.),c1,.5), smoothstep(sqrt(k1)*.62, sqrt(k1)*.62-.06, dotd));
    col *= mix(vec3(1.), mix(vec3(1.),c2,.45), smoothstep(sqrt(k2)*.62, sqrt(k2)*.62-.06, dot2));
  }
  return col;
}

void main(){
  vec2 uv = gl_FragCoord.xy/res; uv.y = 1.-uv.y;
  vec2 asp = vec2(res.x/res.y,1.);
  // pointer bend
  vec2 d = (uv-ptr)*asp; float k = exp(-dot(d,d)*7.);
  uv -= (uv-ptr)*k*.22*ptrAmt;
  // tap ripple
  if(ripple.z >= 0.){ vec2 rd=(uv-ripple.xy)*asp; float r=length(rd);
    float wave = sin(r*38.-ripple.z*11.)*exp(-ripple.z*1.8)*exp(-r*3.)*.018;
    uv += normalize(rd+1e-5)*wave; }
  vec3 A = paint(uv, gA,a1,a2,a3,sA);
  vec3 B = paint(uv, gB,b1,b2,b3,sB);
  // ink bloom: wobbly circle grows from bloomC
  vec2 bd = (uv-bloomC)*asp;
  float edge = bloomR + (fbm(normalize(bd+1e-5)*3.+time*.3)-.5)*.12*bloomR;
  float m = smoothstep(edge, edge-.04, length(bd));
  vec3 col = mix(A, B, m);
  // glow toward pointer
  col += (style>.5 && style<1.5 ? .05 : .035)*k*ptrAmt;
  // grain (animated, deterministic per frame)
  float g = h21(gl_FragCoord.xy + frame*17.13) - .5;
  col += g*(style>.5 && style<1.5 ? .07 : .085);
  // vignette
  float v = length((gl_FragCoord.xy/res-.5)*vec2(.9,1.));
  col *= 1. - v*v*(style>.5 && style<1.5 ? .55 : .18);
  gl_FragColor = vec4(col,1.);
}`;

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

export function createBackground(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false });
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog); gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = {}; const u = (n) => (U[n] ??= gl.getUniformLocation(prog, n));

  function render(s) {
    gl.viewport(0, 0, width, height);
    gl.uniform2f(u('res'), width, height);
    gl.uniform1f(u('time'), s.time);
    gl.uniform1f(u('frame'), s.frame);
    gl.uniform1f(u('style'), s.style);
    const [ga, a1, a2, a3] = s.from.map(hex), [gb, b1, b2, b3] = s.to.map(hex);
    gl.uniform3fv(u('gA'), ga); gl.uniform3fv(u('a1'), a1); gl.uniform3fv(u('a2'), a2); gl.uniform3fv(u('a3'), a3);
    gl.uniform3fv(u('gB'), gb); gl.uniform3fv(u('b1'), b1); gl.uniform3fv(u('b2'), b2); gl.uniform3fv(u('b3'), b3);
    gl.uniform1f(u('sA'), s.seedFrom); gl.uniform1f(u('sB'), s.seedTo);
    gl.uniform2f(u('bloomC'), s.bloom[0], s.bloom[1]); gl.uniform1f(u('bloomR'), s.bloomR);
    gl.uniform2f(u('ptr'), s.ptr[0], s.ptr[1]); gl.uniform1f(u('ptrAmt'), s.ptrAmt);
    gl.uniform3f(u('ripple'), s.ripple[0], s.ripple[1], s.ripple[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return canvas;
  }
  return { canvas, render };
}
