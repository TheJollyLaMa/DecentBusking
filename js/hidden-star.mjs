// Hidden stars: tiny glowing points far from the song cluster that each hold an
// interactive page. From the one aligned camera pose the page covers the whole
// screen edge to edge, its sky is transparent, and the live cluster keeps
// twinkling behind it.

export const HIDDEN_STARS = Object.freeze([
  Object.freeze({
    id: '2026-11-28',
    title: 'I Spy · Decent Town Square · Squash Hall and the New Year sale',
    src: './hype/2026-11-28/scene.html?embed=1&v=20261229-new-year',
    // Close-ups a link can arrive at; the first is what a plain ?ispy= link has always opened.
    posters: Object.freeze(['psyche', 'supporters', 'issues', 'new-year']),
    position: Object.freeze([-70, 46, 105]),
    look: Object.freeze([0, 0, -20]),
    // Where the cluster should appear in the artwork, in artwork coordinates
    // (-1…1, x right, y up): the open sky between the DMTv roof and the moon.
    artSkyPoint: Object.freeze([2 * 1088 / 1880 - 1, 0.72]),
    // World width of the page; its height follows the viewport's aspect.
    width: 1.6,
    artWidth: 1880,
    artHeight: 1000,
  }),
]);

export const HIDDEN_STAR_PARAM = 'ispy';

export function hiddenStarFromSearch(search = '', stars = HIDDEN_STARS) {
  const id = new URLSearchParams(search).get(HIDDEN_STAR_PARAM);
  return id ? stars.find(star => star.id === id) || null : null;
}

/** The poster a deep link lands on: ?ispy=<star>&poster=supporters. Null when the visitor just flew in. */
export function hiddenStarPoster(search = '', star = HIDDEN_STARS[0]) {
  if (hiddenStarFromSearch(search)?.id !== star.id) return null;
  const poster = new URLSearchParams(search).get('poster');
  return star.posters.includes(poster) ? poster : star.posters[0];
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => scale(a, 1 / Math.hypot(...a));
const lookBasis = forward => {
  const right = norm(cross(forward, [0, 1, 0]));
  return { forward, right, up: cross(right, forward) };
};

// The star page is shaped like the viewport so it covers the whole screen.
// Inside it the artwork is as large as fits between the site header
// (safeTop, CSS px) and the radio player (safeBottom); the plaza continues
// beneath the player. Returns the
// page size and where the artwork's sky point lands in page coordinates.
export function hiddenStarFrame(star, { viewWidth, viewHeight, safeTop = 0, safeBottom = 0 }) {
  const w = Math.max(1, viewWidth);
  const h = Math.max(1, viewHeight);
  const above = Math.min(Math.max(0, safeTop), h * 0.25);
  const band = Math.max(h * 0.5, h - above - Math.max(0, safeBottom));
  const scale = Math.min(w / star.artWidth, band / star.artHeight);
  const left = (w - star.artWidth * scale) / 2;
  const top = above + (band - star.artHeight * scale) / 2;
  const [ax, ay] = star.artSkyPoint;
  const px = left + ((ax + 1) / 2) * star.artWidth * scale;
  const py = top + ((1 - ay) / 2) * star.artHeight * scale;
  return {
    width: star.width,
    height: (star.width * h) / w,
    pageWidth: w,
    pageHeight: h,
    safeTop: above,
    safeBottom: h - above - band,
    art: { left, top, scale },
    skyPoint: [(px / w) * 2 - 1, 1 - (py / h) * 2],
  };
}

// Camera pose from which the framed page (star merged with hiddenStarFrame)
// exactly fills the viewport and the cluster (star.look) sits behind the
// page's sky point. No roll, so OrbitControls' lookAt keeps the same view.
export function hiddenStarPose(star, { aspect, fovDeg = 60 }) {
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * aspect;
  const distance = Math.max(star.height / 2 / tanV, star.width / 2 / tanH);
  const offsetUp = 0;
  const toLook = norm(sub(star.look, star.position));
  let yaw = Math.atan2(toLook[0], -toLook[2]);
  let pitch = Math.asin(toLook[1]);
  const build = (y, p) => {
    const forward = [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
    const basis = lookBasis(forward);
    const camera = sub(sub(star.position, scale(forward, distance)), scale(basis.up, -offsetUp));
    return { ...basis, distance, offsetUp, camera };
  };
  const error = pose => {
    const [x, y] = projectToStarPage(star, pose, star.look);
    return [x - star.skyPoint[0], y - star.skyPoint[1]];
  };
  for (let i = 0; i < 12; i++) {
    const e = error(build(yaw, pitch));
    if (Math.hypot(...e) < 1e-10) break;
    const h = 1e-6;
    const ey = error(build(yaw + h, pitch));
    const ep = error(build(yaw, pitch + h));
    const j = [[(ey[0] - e[0]) / h, (ep[0] - e[0]) / h], [(ey[1] - e[1]) / h, (ep[1] - e[1]) / h]];
    const det = j[0][0] * j[1][1] - j[0][1] * j[1][0];
    yaw -= (j[1][1] * e[0] - j[0][1] * e[1]) / det;
    pitch -= (-j[1][0] * e[0] + j[0][0] * e[1]) / det;
  }
  return build(yaw, pitch);
}

// Where a world point lands on the star page (-1…1) from a pose.
export function projectToStarPage(star, pose, point) {
  const rel = sub(point, pose.camera);
  const z = dot(rel, pose.forward);
  return [
    (dot(rel, pose.right) / z) * (pose.distance / (star.width / 2)),
    ((dot(rel, pose.up) / z) * pose.distance + (pose.offsetUp || 0)) / (star.height / 2),
  ];
}

const CSS3D_URL = 'https://unpkg.com/three@0.128.0/examples/js/renderers/CSS3DRenderer.js';
const FLIGHT_MS = 3600;
const REVEAL_DISTANCE = 7;
const BASE_FOG = 0.006;
const CLEAR_FOG = 0.0022;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.append(script);
  });
}

function glowTexture(THREE) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,250,225,1)');
  g.addColorStop(0.18, 'rgba(255,215,120,.9)');
  g.addColorStop(0.45, 'rgba(232,183,74,.25)');
  g.addColorStop(1, 'rgba(232,183,74,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(255,240,200,.75)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(size / 2, 6); ctx.lineTo(size / 2, size - 6);
  ctx.moveTo(6, size / 2); ctx.lineTo(size - 6, size / 2);
  ctx.stroke();
  return new THREE.CanvasTexture(canvas);
}

const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createHiddenStar({ THREE, scene, camera, controls, renderer, star = HIDDEN_STARS[0] }) {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const center = new THREE.Vector3(...star.position);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture(THREE), color: 0xffffff, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false,
  }));
  sprite.position.copy(center);
  sprite.scale.setScalar(2.4);
  sprite.userData.hiddenStar = star.id;
  scene.add(sprite);

  let cssRenderer = null;
  let cssScene = null;
  let cssObject = null;
  let iframe = null;
  let loading = null;
  let state = 'free';
  let posterOnArrival = null;
  let flight = null;
  let parkedPose = null;
  let homeView = null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hidden-star-exit';
  button.textContent = '✦ Back to the cluster';
  button.hidden = true;
  button.addEventListener('click', () => flyOut());
  document.body.append(button);

  // The site header and radio player stay while visiting; the artwork sits
  // between them and the plaza runs on beneath both.
  function headerHeight() {
    const h = window.innerHeight || 1;
    let bottom = 0;
    for (const el of document.querySelectorAll('decent-header, #artist-filter-bar, .watch-party.is-collapsed')) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.bottom < h * 0.5) bottom = Math.max(bottom, r.bottom);
    }
    return bottom;
  }
  function radioPlayerHeight() {
    const h = window.innerHeight || 1;
    let bottom = h;
    for (const el of document.querySelectorAll('decent-foot, #radio-footer')) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.top > h * 0.5) bottom = Math.min(bottom, r.top);
    }
    return h - bottom;
  }

  let frame = null;
  let lastPlayerCheck = 0;
  const currentFrame = () => ({ ...star, ...hiddenStarFrame(star, {
    viewWidth: window.innerWidth, viewHeight: window.innerHeight, safeTop: headerHeight(), safeBottom: radioPlayerHeight(),
  }) });
  function measureFrame() {
    frame = currentFrame();
    return frame;
  }

  function sizePage() {
    if (!iframe || !frame) return;
    iframe.width = frame.pageWidth;
    iframe.height = frame.pageHeight;
    // On the root so the exit button and the radio's sky screen behind the square share one band.
    document.documentElement.style.setProperty('--star-top', `${Math.round(frame.safeTop)}px`);
    document.documentElement.style.setProperty('--star-bottom', `${Math.round(frame.safeBottom)}px`);
    try {
      iframe.contentDocument?.documentElement.style.setProperty('--safe-top', `${frame.safeTop}px`);
      iframe.contentDocument?.documentElement.style.setProperty('--safe-bottom', `${frame.safeBottom}px`);
    } catch { /* cross-origin page: it keeps its own layout */ }
  }

  function pose() {
    const p = hiddenStarPose(measureFrame(), { aspect: camera.aspect, fovDeg: camera.fov });
    const back = new THREE.Vector3(...p.forward).negate();
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(new THREE.Vector3(...p.right), new THREE.Vector3(...p.up), back));
    return { position: new THREE.Vector3(...p.camera), quaternion, forward: new THREE.Vector3(...p.forward) };
  }

  function placePage() {
    parkedPose ||= pose();
    if (!cssObject) return;
    cssObject.position.copy(center);
    cssObject.quaternion.copy(parkedPose.quaternion);
    sizePage();
    cssObject.scale.setScalar(frame.width / frame.pageWidth);
  }

  function ensurePage() {
    loading ||= (THREE.CSS3DRenderer ? Promise.resolve() : loadScript(CSS3D_URL)).then(() => {
      cssRenderer = new THREE.CSS3DRenderer();
      cssRenderer.setSize(window.innerWidth, window.innerHeight);
      cssRenderer.domElement.className = 'hidden-star-layer';
      renderer.domElement.after(cssRenderer.domElement);
      cssScene = new THREE.Scene();
      iframe = document.createElement('iframe');
      iframe.src = star.src;
      iframe.title = star.title;
      iframe.className = 'hidden-star-page';
      iframe.setAttribute('allowtransparency', 'true');
      iframe.addEventListener('load', () => {
        sizePage();
        iframe.contentWindow?.addEventListener('keydown', event => { if (event.key === 'Escape') flyOut(); });
        // The shopping close-up fills the top of the screen, so the way back moves to its curb.
        iframe.contentDocument?.addEventListener('dbusk:square-closeup', event => {
          button.classList.toggle('is-low', ['supporters', 'new-year', 'issues'].includes(event.detail.view));
          document.dispatchEvent(new CustomEvent('dbusk:star-closeup', { detail: event.detail }));
        });
        // Stay in the listening session on an ordinary click. The anchors also
        // work as normal deep links in the standalone square or a new tab.
        iframe.contentDocument?.addEventListener('click', event => {
          const card = event.target.closest?.('[data-campaign-tour]')?.getAttribute('data-campaign-tour');
          if (!['referrals', 'pinning'].includes(card) || event.defaultPrevented || event.button !== 0 ||
              event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || state !== 'parked') return;
          event.preventDefault();
          flyOut(() => document.dispatchEvent(new CustomEvent('dbusk:tutorial:start', { detail: { card } })));
        });
        if (state === 'parked') showArrivalView();
      });
      cssObject = new THREE.CSS3DObject(iframe);
      cssScene.add(cssObject);
      placePage();
    }).catch(error => {
      loading = null;
      console.warn('[hidden-star]', error.message);
    });
    return loading;
  }

  function setUrl(on) {
    const url = new URL(window.location.href);
    if (on) url.searchParams.set(HIDDEN_STAR_PARAM, star.id);
    else for (const name of [HIDDEN_STAR_PARAM, 'poster', 'basket']) url.searchParams.delete(name);
    window.history.replaceState(window.history.state, '', url);
  }

  function startFlight(to, done) {
    const from = { position: camera.position.clone(), quaternion: camera.quaternion.clone() };
    if (controls) controls.enabled = false;
    flight = { from, to, start: performance.now(), duration: reducedMotion ? 0 : FLIGHT_MS, done };
  }

  function showArrivalView() {
    iframe?.contentDocument?.dispatchEvent(new CustomEvent('dbusk:square-view', { detail: { poster: posterOnArrival } }));
  }

  // Nothing in the square keeps playing (or holding the radio quiet) once the visitor has left.
  function leaveSquare() {
    iframe?.contentDocument?.dispatchEvent(new CustomEvent('dbusk:square-leave'));
  }

  function flyIn() {
    if (state === 'flying-in' || state === 'parked') return;
    homeView ||= { position: camera.position.clone(), target: controls?.target.clone() };
    posterOnArrival = hiddenStarPoster(window.location.search, star);
    setUrl(true);
    void ensurePage();
    state = 'flying-in';
    parkedPose = pose();
    placePage();
    startFlight(parkedPose, () => {
      state = 'parked';
      camera.position.copy(parkedPose.position);
      camera.quaternion.copy(parkedPose.quaternion);
      // Aim the (disabled) orbit controls through the star so their per-frame
      // update keeps the parked view steady.
      if (controls) controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), 6);
      button.hidden = false;
      showArrivalView();
    });
  }

  function flyOut(afterExit, destination) {
    if (!destination && state !== 'parked' && state !== 'flying-in') return;
    leaveSquare();
    setUrl(false);
    button.hidden = true;
    const target = destination?.target || homeView?.target || new THREE.Vector3();
    const position = destination?.position || homeView?.position || new THREE.Vector3(0, 8, 28);
    if (destination) homeView = { position: position.clone(), target: target.clone() };
    const view = camera.clone();
    view.position.copy(position);
    view.lookAt(target);
    state = 'flying-out';
    startFlight({ position, quaternion: view.quaternion }, () => {
      state = 'free';
      if (controls) {
        controls.target.copy(target);
        controls.enabled = true;
      }
      afterExit?.();
    });
  }

  function release() {
    leaveSquare();
    state = 'free';
    button.hidden = true;
    setUrl(false);
    if (controls) {
      controls.target.copy(camera.position).add(new THREE.Vector3(0, 0, -6).applyQuaternion(camera.quaternion));
      controls.enabled = true;
    }
  }

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let down = null;
  renderer.domElement.addEventListener('pointerdown', event => { down = [event.clientX, event.clientY]; });
  renderer.domElement.addEventListener('click', event => {
    if (state !== 'free' || !sprite.visible || !down || Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 6) return;
    pointer.set((event.clientX / window.innerWidth) * 2 - 1, -(event.clientY / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    if (raycaster.intersectObject(sprite).length) flyIn();
  });
  window.addEventListener('keydown', event => { if (event.key === 'Escape' && state === 'parked') flyOut(); });

  function update(now = performance.now()) {
    if (flight) {
      const t = flight.duration ? Math.min(1, (now - flight.start) / flight.duration) : 1;
      const k = ease(t);
      camera.position.lerpVectors(flight.from.position, flight.to.position, k);
      // Bow the path outward so the cluster stays in view during the swoop.
      camera.position.y += Math.sin(Math.PI * k) * 6;
      camera.quaternion.copy(flight.from.quaternion).slerp(flight.to.quaternion, Math.min(1, k * 1.15));
      if (t >= 1) {
        const { done } = flight;
        flight = null;
        done();
      }
    } else if (state === 'parked' && parkedPose) {
      if (camera.position.distanceToSquared(parkedPose.position) > 1e-6) release();
      else camera.quaternion.copy(parkedPose.quaternion);
      // The radio player and header change height; keep the artwork between them.
      if (now - lastPlayerCheck > 500) {
        lastPlayerCheck = now;
        const next = frame && currentFrame();
        if (next && (Math.abs(next.safeBottom - frame.safeBottom) > 2 || Math.abs(next.safeTop - frame.safeTop) > 2)) resize();
      }
    }

    document.body.classList.toggle('hidden-star-visiting', state === 'flying-in' || state === 'parked');
    const distance = camera.position.distanceTo(center);
    const parkedDistance = parkedPose ? parkedPose.position.distanceTo(center) : 1;
    const near = Math.max(0, Math.min(1, (parkedDistance + REVEAL_DISTANCE - distance) / REVEAL_DISTANCE));
    sprite.material.opacity = (1 - near) * (0.75 + 0.25 * Math.sin(now / 420));
    sprite.scale.setScalar(2.4 * (1 + 0.18 * Math.sin(now / 650)));
    if (scene.fog) scene.fog.density = BASE_FOG + (CLEAR_FOG - BASE_FOG) * Math.max(near, Math.max(0, Math.min(1, (40 - distance) / 30)));

    if (distance < 40 && !loading) void ensurePage();
    if (!cssRenderer || !cssObject) return;
    const facing = parkedPose ? camera.getWorldDirection(new THREE.Vector3()).dot(parkedPose.forward) : 0;
    const visible = near > 0 && facing > 0.2;
    cssRenderer.domElement.style.display = visible ? '' : 'none';
    if (!visible) return;
    iframe.style.opacity = state === 'parked' ? '1' : String(Math.min(1, near * 1.4));
    iframe.style.pointerEvents = state === 'parked' || (near > 0.85 && facing > 0.9) ? 'auto' : 'none';
    cssRenderer.render(cssScene, camera);
  }

  function resize() {
    cssRenderer?.setSize(window.innerWidth, window.innerHeight);
    parkedPose = pose();
    placePage();
    if (state === 'parked' && parkedPose) camera.position.copy(parkedPose.position);
  }

  return { update, resize, flyIn, flyOut,
    flyHome: (position, target) => flyOut(null, { position, target }),
    get state() { return state; } };
}
