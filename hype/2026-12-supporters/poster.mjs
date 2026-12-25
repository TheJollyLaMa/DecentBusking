// "'Tis the season to be decent": the holiday Supporter poster. The painted scene is one picture; the
// ornaments are drawn on top from each project's own art, so they stay crisp, sway on their
// threads and can be tapped. A small shader makes the painted swirls breathe and the bulbs twinkle.
import { SUPPORTER_TOKENS, supporterArtUrl, editionLabel } from '../../js/supporter-tokens.mjs';

export const POSTER = Object.freeze({ width: 1536, height: 1024 });
const here = path => new URL(path, import.meta.url).href;
const RINGS = ['#ff4f9a', '#ff9a2e', '#19c5c0', '#a6d93b', '#ffd34d'];

// Where each ornament hangs, in poster pixels: thread start, bauble centre, radius.
const HANG = Object.freeze({
  70: { x: 818, from: 660, y: 758, r: 50 },
  71: { x: 252, from: 478, y: 632, r: 56 },
  72: { x: 420, from: 214, y: 294, r: 54 },
  73: { x: 142, from: 262, y: 412, r: 50 },
  74: { x: 1014, from: 192, y: 266, r: 51 },
  75: { x: 876, from: 474, y: 592, r: 74 },
  76: { x: 1424, from: 292, y: 426, r: 50 },
  77: { x: 1172, from: 246, y: 324, r: 55 },
  78: { x: 755, from: 185, y: 260, r: 52 },
  79: { x: 1038, from: 478, y: 576, r: 56 },
  80: { x: 1302, from: 270, y: 404, r: 56 },
  81: { x: 136, from: 488, y: 588, r: 48 },
  82: { x: 373, from: 534, y: 652, r: 55 },
  83: { x: 1350, from: 545, y: 640, r: 56 },
  84: { x: 236, from: 716, y: 798, r: 48 },
  85: { x: 842, from: 322, y: 409, r: 51 },
  250: { x: 1008, from: 355, y: 426, r: 49 },
});

const burstPath = (outer, inner, points) => Array.from({ length: points * 2 }, (_, i) => {
  const a = (Math.PI * i) / points - Math.PI / 2;
  const q = i % 2 ? inner : outer;
  return `${i ? 'L' : 'M'}${(Math.cos(a) * q).toFixed(1)} ${(Math.sin(a) * q).toFixed(1)}`;
}).join('') + 'Z';

const escape = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function ornament(entry, index, href) {
  const { x, from, y, r } = HANG[entry.id];
  const drop = y - from;
  const tag = Math.round(entry.name.length * 9.6 + 22);
  const big = entry.id === 75 ? 1.18 : 1;
  return `<a class="orn" data-supporter="${entry.id}" href="${escape(href(entry))}" target="_top" tabindex="0"
    aria-label="${escape(entry.name)} ${editionLabel(entry)}: add to your basket">
  <g transform="translate(${x} ${from})"><g class="orn-swing" style="--lag:${(-index * 0.37).toFixed(2)}">
    <path class="orn-thread" d="M0 0V${drop - r - 10}"/>
    <g transform="translate(0 ${drop})"><g class="orn-body">
      <circle class="orn-halo" r="${r + 15}"/>
      <path class="orn-cap" d="M-9 ${-r - 4}v-9a9 6 0 0 1 18 0v9z"/>
      <circle class="orn-ink" r="${r + 6}"/>
      <circle class="orn-ring" r="${r + 1.5}" stroke="${RINGS[index % RINGS.length]}"/>
      <clipPath id="orn-${entry.id}"><circle r="${r - 3}"/></clipPath>
      <image href="${supporterArtUrl(entry)}" x="${3 - r}" y="${3 - r}" width="${2 * r - 6}" height="${2 * r - 6}" clip-path="url(#orn-${entry.id})" preserveAspectRatio="xMidYMid slice"/>
      <path class="orn-gloss" d="M${-r * 0.68} ${-r * 0.3}A${r * 0.76} ${r * 0.76} 0 0 1 ${-r * 0.12} ${-r * 0.74}"/>
      <g class="orn-tag" transform="translate(0 ${r + 9}) scale(${big})"><rect x="${-tag / 2}" y="-15" width="${tag}" height="31" rx="9"/><text y="8">${escape(entry.name)}</text></g>
      <g class="orn-price" transform="translate(${(r * 0.88).toFixed(1)} ${(-r * 0.8).toFixed(1)})" hidden><path d="${burstPath(29, 23, 12)}"/><text y="7"></text></g>
      <g class="orn-tick" transform="translate(${(-r * 0.84).toFixed(1)} ${(-r * 0.76).toFixed(1)})"><circle r="19"/><text y="8">✓</text></g>
    </g></g>
  </g></g></a>`;
}

const CSS = `
@font-face{font-family:"Tis Season Lettering";src:url("${here('./lettering.woff2')}") format("woff2");font-display:swap}
.tis-poster{--loop:8s;position:relative;width:${POSTER.width}px;height:${POSTER.height}px;overflow:hidden;background:#141038;user-select:none;-webkit-user-select:none}
.tis-poster>*{position:absolute;inset:0;width:100%;height:100%;display:block}
.tis-poster>canvas{pointer-events:none}
.orn{cursor:pointer;outline:none;-webkit-tap-highlight-color:transparent}
.orn-swing{transform-origin:0 0;animation:orn-swing var(--loop) ease-in-out infinite;animation-delay:calc(var(--lag) * var(--loop) / 4)}
@keyframes orn-swing{0%,100%{transform:rotate(2.6deg)}50%{transform:rotate(-2.6deg)}}
.orn-body{transition:transform .22s cubic-bezier(.3,1.6,.5,1)}
.orn-thread{stroke:#ffe9a8;stroke-width:2.5;fill:none;filter:drop-shadow(0 0 1px #141038)}
.orn-cap{fill:#e8b74a;stroke:#141038;stroke-width:3}
.orn-ink{fill:#141038}
.orn-ring{fill:none;stroke-width:6}
.orn-halo{fill:#ffe27a;opacity:0;transition:opacity .2s}
.orn-gloss{fill:none;stroke:#fff;stroke-width:5;stroke-linecap:round;opacity:.72}
.orn-tag rect{fill:#fdf1d3;stroke:#141038;stroke-width:3}
.orn-tag text,.orn-price text,.orn-tick text{font-family:"Tis Season Lettering","Trebuchet MS",sans-serif;text-anchor:middle;fill:#141038}
.orn-tag text{font-size:24px}
.orn-price path{fill:#ffd34d;stroke:#141038;stroke-width:3;stroke-linejoin:round}
.orn-price text{font-size:22px}
.orn-price[data-wide] text{font-size:18px}
.orn-tick{opacity:0;transition:opacity .15s}
.orn-tick circle{fill:#1fae6b;stroke:#141038;stroke-width:3}
.orn-tick text{fill:#fff;font-size:24px}
.orn:is(:hover,:focus-visible) .orn-body{transform:scale(1.12)}
.orn:is(:hover,:focus-visible) .orn-halo{opacity:.55}
.orn.is-picked .orn-halo{opacity:.9}
.orn.is-picked .orn-tick{opacity:1}
.orn.is-out{cursor:default}
.orn.is-out .orn-body{opacity:.5}
.tis-says path{fill:#fffdf6;stroke:#141038;stroke-width:3;stroke-linejoin:round}
.tis-says text{font:21px "Tis Season Lettering","Trebuchet MS",sans-serif;text-anchor:middle;fill:#141038}
.tis-star{transform-box:fill-box;transform-origin:center;animation:tis-breathe calc(var(--loop) / 2) ease-in-out infinite}
@keyframes tis-breathe{0%,100%{transform:scale(.92)}50%{transform:scale(1.1)}}
@media (prefers-reduced-motion:reduce){.orn-swing,.tis-says path{fill:#fffdf6;stroke:#141038;stroke-width:3;stroke-linejoin:round}
.tis-says text{font:21px "Tis Season Lettering","Trebuchet MS",sans-serif;text-anchor:middle;fill:#141038}
.tis-star{animation:none}.orn-body{transition:none}}
`;

const VERTEX = 'attribute vec2 p;varying vec2 v;void main(){v=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
// Every time term is a whole number of turns per loop, so the last frame meets the first.
const FRAGMENT = `precision highp float;varying vec2 v;uniform sampler2D art,mask;uniform float t;
const float TAU=6.2831853;
vec3 hue(vec3 c,float a){const vec3 k=vec3(.57735);float s=sin(a),q=cos(a);return c*q+cross(k,c)*s+k*dot(k,c)*(1.-q);}
void main(){
  vec4 m=texture2D(mask,v);
  float x=v.x*TAU,y=v.y*TAU,a=t*TAU;
  vec2 d=vec2(sin(y*2.6+x*.8+a)+.6*sin(y*4.3-x*1.7-a*2.),cos(x*3.1-y*.9-a)+.6*sin(x*4.7+y*2.2+a*2.));
  vec3 c=texture2D(art,v+d*m.r*vec2(.0031,.0046)).rgb;
  float sway=sin(x*1.5+y*1.2+a);
  c=mix(c,hue(c,sway*.34),m.r);
  c*=1.+m.r*.07*sin(x*2.-y*3.-a);
  float light=max(c.r,max(c.g,c.b)),cell=.5+.5*sin(v.x*131.+2.*sin(v.y*97.));
  float bulb=smoothstep(.72,.97,light)*m.g;
  c+=bulb*c*(.55*sin(a*2.+cell*TAU)+.1);
  gl_FragColor=vec4(c,1.);}`;

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${src}`));
    image.src = src;
  });
}

// Returns draw(phase) with phase in 0…1, or null when WebGL is unavailable and the still picture stays.
async function createMelt(canvas, art) {
  const options = { alpha: false, antialias: false, preserveDrawingBuffer: true };
  const smooth = canvas.getContext('webgl2', options); // Mipmaps for this picture size, so it stays clean when small.
  const gl = smooth || canvas.getContext('webgl', options);
  if (!gl) return null;
  const mask = await loadImage(here('./melt-mask.png'));
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  for (const [unit, name, image] of [[0, 'art', art], [1, 'mask', mask]]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    if (smooth) gl.generateMipmap(gl.TEXTURE_2D);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, smooth ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.uniform1i(gl.getUniformLocation(program, name), unit);
  }
  const phase = gl.getUniformLocation(program, 't');
  return value => {
    if (gl.isContextLost()) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform1f(phase, value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

/**
 * Builds the poster inside `host`. `href(entry)` is each ornament's plain link; `onPick(entry, event)` may
 * preventDefault to handle a tap in place. Returns controls for live prices, picked state and motion.
 */
export async function mountPoster(host, { href = () => '#', onPick = () => {}, loopSeconds = 8 } = {}) {
  const document = host.ownerDocument;
  if (!document.getElementById('tis-poster-css')) {
    const style = document.createElement('style');
    style.id = 'tis-poster-css';
    style.textContent = CSS;
    document.head.append(style);
  }
  host.classList.add('tis-poster');
  host.style.setProperty('--loop', `${loopSeconds}s`);
  host.innerHTML = `<img src="${here('./base.webp')}" alt="Bob the elephant is dressed as a holiday tree by mantises and chipmunk monks. Sixteen Supporter tokens and a DVert collaboration hang as ornaments." draggable="false">
    <canvas width="${POSTER.width}" height="${POSTER.height}" aria-hidden="true" hidden></canvas>
    <svg viewBox="0 0 ${POSTER.width} ${POSTER.height}" role="group" aria-label="Supporter tokens for sale">
      <image class="tis-star" href="${here('../2026-11-28/art/ens-sm.png')}" x="191" y="246" width="70" height="78"/>
      <g class="tis-says" aria-hidden="true" transform="translate(17 -9)"><path d="M429 536h118a15 15 0 0 1 15 15v32a15 15 0 0 1-15 15h-118a15 15 0 0 1-15-15v-32a15 15 0 0 1 15-15h62l22-34 4 34z"/><text x="488" y="562">I’ve never felt</text><text x="488" y="585">so supported!</text></g>
      ${SUPPORTER_TOKENS.map((entry, i) => ornament(entry, i, href)).join('')}</svg>`;
  const byId = new Map([...host.querySelectorAll('.orn')].map(node => [Number(node.dataset.supporter), node]));
  host.addEventListener('click', event => {
    const node = event.target.closest?.('.orn');
    if (node) onPick(SUPPORTER_TOKENS.find(entry => entry.id === Number(node.dataset.supporter)), event);
  });
  host.querySelector('svg').addEventListener('keydown', event => {
    if (event.key === ' ' && event.target.closest?.('.orn')) { event.preventDefault(); event.target.closest('.orn').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }
  });

  // Fit each tag to the lettering once the font is in.
  document.fonts?.load('24px "Tis Season Lettering"').then(() => {
    for (const node of byId.values()) {
      const text = node.querySelector('.orn-tag text');
      const width = text.getComputedTextLength() + 22;
      const rect = node.querySelector('.orn-tag rect');
      rect.setAttribute('width', width.toFixed(1));
      rect.setAttribute('x', (-width / 2).toFixed(1));
    }
  }).catch(() => {});

  const canvas = host.querySelector('canvas');
  let draw = null;
  let phase = 0;
  let frame = 0;
  let playing = false;
  const ready = (async () => {
    const art = host.querySelector('img');
    await art.decode();
    draw = await createMelt(canvas, art);
    if (draw) { draw(phase); canvas.hidden = false; }
  })().catch(error => console.warn('[supporter-poster] still picture only:', error.message));
  const tick = now => {
    frame = 0;
    if (!playing) return;
    // Half the display rate is plenty for a slow drift.
    if (!tick.last || now - tick.last > 30) { tick.last = now; phase = (now / (loopSeconds * 1000)) % 1; draw?.(phase); }
    frame = requestAnimationFrame(tick);
  };

  return {
    ready,
    /** How wide the poster appears, in screen pixels, so the moving layer is painted at that size. */
    setDetail(pixels) {
      const width = Math.min(POSTER.width, Math.max(256, Math.ceil(pixels / 128) * 128));
      if (canvas.width === width) return;
      canvas.width = width;
      canvas.height = Math.round(width / POSTER.width * POSTER.height);
      draw?.(phase);
    },
    /** One exact frame, used to export the looping picture. */
    drawPhase: value => draw?.(value),
    setPlaying(on) {
      playing = Boolean(on) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
      for (const animation of host.getAnimations({ subtree: true })) if (animation.animationName) playing ? animation.play() : animation.pause();
      if (playing && !frame) frame = requestAnimationFrame(tick);
    },
    /** status: { price: '$10', available: 99 } per token id; a missing or sold-out edition is dimmed. */
    setStatus(id, status) {
      const node = byId.get(id);
      if (!node) return;
      const price = node.querySelector('.orn-price');
      price.removeAttribute('hidden');
      price.toggleAttribute('data-wide', (status?.price || '').length > 3);
      price.querySelector('text').textContent = status?.price || '—';
      node.classList.toggle('is-out', !status?.price);
      const entry = SUPPORTER_TOKENS.find(entry => entry.id === id);
      const label = `${entry.name} ${editionLabel(entry)}`;
      node.setAttribute('aria-label', status?.price
        ? `${label}, ${status.price}: add to your basket`
        : `${label} is not on sale right now`);
    },
    setPicked(id, quantity) {
      const node = byId.get(id);
      if (!node) return;
      node.classList.toggle('is-picked', quantity > 0);
      node.setAttribute('aria-pressed', String(quantity > 0));
      node.querySelector('.orn-tick text').textContent = quantity > 1 ? `×${quantity}` : '✓';
    },
  };
}
