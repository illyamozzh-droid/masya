// ==UserScript==
// @name         Masya 3D — Living Cat Companion
// @namespace    masya.companion.3d
// @version      1.0.4
// @description  Настоящая 3D-кошка «Мася» (Scottish Highland Fold, 49 костей, Idle/Walk/Sleep) поверх всех сайтов (Windows + Android Tab A9+ / OnePlus 12, Meet/Zoom) с 4-й стеной, царапинами на стекле и порталом между устройствами.
// @author       Masya Project
// @match        *://*/*
// @require      https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js
// @require      https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/loaders/GLTFLoader.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// @updateURL    https://raw.githubusercontent.com/illyamozzh-droid/masya/main/masya.user.js
// @downloadURL  https://raw.githubusercontent.com/illyamozzh-droid/masya/main/masya.user.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (window.__MASYA_3D_ACTIVE__) return;
  window.__MASYA_3D_ACTIVE__ = true;

  // =========================================================================
  // 1. НАСТРОЙКИ (ВСТАВЬ СЮДА URL ТВОЕГО masya_rigged_light.glb!)
  // =========================================================================
  const CONFIG = {
    // Залей masya_rigged_light.glb (0.94 МБ) на GitHub raw / Cloudflare R2 / любой прямой URL
    // и вставь прямую ссылку сюда:
    glbUrl: 'https://raw.githubusercontent.com/illyamozzh-droid/masya/main/masya_rigged_light.glb?v=2',

    // Необязательно: URL Cloudflare Worker для портала (Tab A9+ ↔ OnePlus 12 ↔ ПК)
    portalWsUrl: '', // например: 'wss://masya-portal.yourname.workers.dev/ws'
    portalToken: '',
    deviceId: 'tab-a9', // на телефоне поставь 'oneplus-12', на ПК — 'pc'

    // Визуал и производительность (по умолчанию честные 60 FPS!)
    sizePx: 195,         // размер виджета Маси на экране (px)
    targetFps: 60,       // 60 (плавно) или 30 (Эко-режим на долгий созвон)
    maxDpr: 1.5,         // чётко на Tab A9+ и не греет батарею
    enabled: true,

    // Физика
    gravity: 1450,
    walkSpeed: 68,
    runSpeed: 210,
    jumpVelocity: -520,
    scrollImpulseThresh: 22,
    surfaceScanIntervalMs: 1400,
  };

  const Store = {
    get(k, fb) {
      try { if (typeof GM_getValue === 'function') return GM_getValue(k, fb); } catch (_) {}
      try { const v = localStorage.getItem('masya3d_' + k); return v === null ? fb : JSON.parse(v); } catch (_) { return fb; }
    },
    set(k, v) {
      try { if (typeof GM_setValue === 'function') return GM_setValue(k, v); } catch (_) {}
      try { localStorage.setItem('masya3d_' + k, JSON.stringify(v)); } catch (_) {}
    },
  };

  CONFIG.enabled = Store.get('enabled', CONFIG.enabled);
  CONFIG.targetFps = Store.get('fps', CONFIG.targetFps);
  CONFIG.glbUrl = Store.get('glbUrl', CONFIG.glbUrl);

  // =========================================================================
  // 2. SHADOW DOM: СЛОЙ КОШКИ + СЛОЙ ЦАРАПИН НА «СТЕКЛЕ»
  // =========================================================================
  const host = document.createElement('div');
  host.id = 'masya-3d-host';
  host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483640;overflow:hidden;';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }
    .scratches { position: fixed; inset: 0; pointer-events: none; }
    .scratch {
      position: fixed;
      width: 3px;
      background: linear-gradient(180deg, rgba(255,255,255,0), rgba(255,255,255,0.78), rgba(255,255,255,0.22), rgba(255,255,255,0));
      border-radius: 99px;
      filter: drop-shadow(0 0 2px rgba(60,31,17,0.35));
      opacity: 0.9;
      transition: opacity 6s ease-out;
      transform-origin: top center;
    }
    .masya-box {
      position: fixed;
      left: 0;
      top: 0;
      width: ${CONFIG.sizePx}px;
      height: ${CONFIG.sizePx}px;
      pointer-events: auto;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
      cursor: grab;
      will-change: transform;
      transform-origin: 50% 85%;
    }
    .masya-box.dragging {
      cursor: grabbing;
      transform-origin: 50% 25%;
    }
    canvas {
      width: 100%;
      height: 100%;
      display: block;
      pointer-events: none;
    }
    .bubble {
      position: absolute;
      left: 50%;
      top: -6px;
      transform: translateX(-50%) scale(0.9);
      font-size: 18px;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.35s ease;
      text-shadow: 0 1px 3px rgba(0,0,0,0.3);
    }
    .bubble.show { opacity: 1; transform: translateX(-50%) translateY(-10px) scale(1.08); }
  `;
  shadow.appendChild(style);

  const layer = document.createElement('div');
  layer.className = 'layer';
  shadow.appendChild(layer);

  const scratchLayer = document.createElement('div');
  scratchLayer.className = 'scratches';
  layer.appendChild(scratchLayer);

  const catBox = document.createElement('div');
  catBox.className = 'masya-box';
  layer.appendChild(catBox);

  const canvas = document.createElement('canvas');
  catBox.appendChild(canvas);

  const bubbleEl = document.createElement('div');
  bubbleEl.className = 'bubble';
  catBox.appendChild(bubbleEl);

  // Царапины на «стекле» (4-я стена)
  function spawnGlassScratches(cx, cy) {
    const baseAngle = -14 + Math.random() * 28;
    for (let i = 0; i < 4; i++) {
      const s = document.createElement('div');
      s.className = 'scratch';
      const h = 65 + Math.random() * 48;
      s.style.left = `${cx - 18 + i * 11 + (Math.random() - 0.5) * 3}px`;
      s.style.top = `${cy - h * 0.4 + Math.random() * 14}px`;
      s.style.height = `${h}px`;
      s.style.transform = `rotate(${baseAngle + (Math.random() - 0.5) * 5}deg)`;
      scratchLayer.appendChild(s);
      requestAnimationFrame(() => {
        s.style.opacity = '0';
      });
      setTimeout(() => s.remove(), 6500);
    }
  }

  // =========================================================================
  // 3. КЭШИРОВАНИЕ .GLB В INDEXEDDB (ОДИН РАЗ НА ВСЕ САЙТЫ)
  // =========================================================================
  function openCacheDb() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('masya_3d_cache_v2', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('files');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) { resolve(null); }
    });
  }

  async function fetchGlbWithCache(url) {
    const db = await openCacheDb();
    if (db) {
      const cached = await new Promise((res) => {
        const tx = db.transaction('files', 'readonly');
        const g = tx.objectStore('files').get(url);
        g.onsuccess = () => res(g.result || null);
        g.onerror = () => res(null);
      });
      if (cached) return cached;
    }
    const buf = await new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          responseType: 'arraybuffer',
          onload: (r) => r.status >= 200 && r.status < 300 ? resolve(r.response) : reject(new Error('HTTP ' + r.status)),
          onerror: () => reject(new Error('Network error')),
        });
      } else {
        fetch(url).then((r) => r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))).then(resolve, reject);
      }
    });
    if (db) {
      try {
        const tx = db.transaction('files', 'readwrite');
        tx.objectStore('files').put(buf, url);
      } catch (_) {}
    }
    return buf;
  }

  // =========================================================================
  // 4. THREE.JS СЦЕНА, СКЕЛЕТ (49 КОСТЕЙ) И АНИМАЦИИ (IDLE / WALK / SLEEP)
  // =========================================================================
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 10);
  camera.position.set(0, 0.28, 1.68);
  camera.lookAt(0, 0.12, 0);

  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CONFIG.maxDpr));
  renderer.setSize(CONFIG.sizePx, CONFIG.sizePx, false);
  if ('outputColorSpace' in renderer && THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
  else renderer.outputEncoding = THREE.sRGBEncoding;

  // Мягкий свет без тяжёлых теней (идеально для гладкой шерсти и Tab A9+)
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.88;
  scene.add(new THREE.HemisphereLight(0xf6f6f6, 0x9e958d, 0.78));
  const key = new THREE.DirectionalLight(0xfffdf9, 0.55);
  key.position.set(1.2, 2.2, 2.4);
  scene.add(key);

  let modelRoot = null;
  let mixer = null;
  let actions = {};
  let activeAction = null;
  let bones = { head: null, backLegs: [], tail: [] };

  function crossFadeTo(clipName, fadeSec = 0.25, timeScale = 1.0) {
    const next = actions[clipName] || actions.Idle;
    if (!next) return;
    next.timeScale = timeScale;
    if (next === activeAction) return;
    next.reset().play();
    if (activeAction) {
      activeAction.crossFadeTo(next, fadeSec, false);
    }
    activeAction = next;
  }

  async function loadMasyaModel(url) {
    if (!url || url.includes('YOUR_USER/YOUR_REPO')) {
      showBubble('⚙', 4.0);
      return;
    }
    try {
      const buf = await fetchGlbWithCache(url);
      const loader = new THREE.GLTFLoader();
      loader.parse(buf, '', (gltf) => {
        if (modelRoot) scene.remove(modelRoot);
        modelRoot = gltf.scene;

        // Авто-центровка и нормализация масштаба
        const box = new THREE.Box3().setFromObject(modelRoot);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 1.08 / maxDim;
        modelRoot.scale.setScalar(scale);
        modelRoot.position.sub(center.multiplyScalar(scale));
        modelRoot.position.y += 0.08;

        // Собираем ключевые кости для процедурной мимики и правки задних лап
        bones = { head: null, backLegs: [], tail: [] };
        modelRoot.traverse((obj) => {
          if (!obj.isBone) return;
          if (obj.name === 'Head') bones.head = obj;
          if (obj.name.startsWith('Back_Leg_Upper') || obj.name.startsWith('Back_Leg_Lower')) {
            bones.backLegs.push(obj);
          }
          if (obj.name.startsWith('Tail_Base') || obj.name.startsWith('Tail_Mid')) {
            bones.tail.push(obj);
          }
        });

        scene.add(modelRoot);

        mixer = new THREE.AnimationMixer(modelRoot);
        actions = {};
        for (const clip of gltf.animations || []) {
          actions[clip.name] = mixer.clipAction(clip);
        }
        crossFadeTo('Idle', 0.1, 1.0);
        showBubble('♥', 1.4);
      }, (err) => {
        console.warn('[Masya 3D] GLB parse error:', err);
      });
    } catch (e) {
      showBubble('⚠', 5.0);
      console.warn('[Masya 3D] Model load failed:', e);
    }
  }

  // =========================================================================
  // 5. ФИЗИКА, ПОВЕДЕНИЕ КОШКИ И 4-Я СТЕНА
  // =========================================================================
  const state = {
    x: Math.max(12, Math.min(Math.max(0, window.innerWidth - CONFIG.sizePx - 12), window.innerWidth * 0.65)),
    y: Math.max(40, window.innerHeight - CONFIG.sizePx * 0.94),
    vx: 0,
    vy: 0,
    yaw: 0.25,
    targetYaw: 0.25,
    name: 'idle', // idle | sleep | walk | run | jump | fall | drag | scratch
    timer: 4.5,
    onGround: true,
    groundType: 'floor',
    groundEl: null,
    dragging: false,
    dragStartAt: 0,
    dragOffsetX: 0,
    dragOffsetY: 0,
    lastPx: 0,
    lastPt: 0,
    tiltDeg: 0,
    squashX: 1,
    squashY: 1,
    pointerX: window.innerWidth * 0.5,
    pointerY: window.innerHeight * 0.5,
    platforms: [],
    lastScan: 0,
    bubbleTimer: 0,
    annoyed: 0,
  };

  function showBubble(sym, sec = 1.6) {
    bubbleEl.textContent = sym;
    bubbleEl.classList.add('show');
    state.bubbleTimer = sec;
  }

  function scanPlatforms(force = false) {
    const now = performance.now();
    if (!force && now - state.lastScan < CONFIG.surfaceScanIntervalMs) return;
    state.lastScan = now;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const nodes = document.querySelectorAll('header,nav,footer,[role="toolbar"],button,article,.card,.masya-platform');
    const found = [];
    for (let i = 0; i < nodes.length && found.length < 24; i++) {
      const el = nodes[i];
      if (el === host || el.contains(host)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 75 || r.height < 18 || r.top < 40 || r.top > vh - 16) continue;
      if (r.height > vh * 0.7 && r.width > vw * 0.8) continue;
      found.push({ el, left: Math.max(0, r.left), right: Math.min(vw, r.right), top: r.top });
    }
    state.platforms = found;
  }

  function setState(next, duration) {
    state.name = next;
    state.timer = duration ?? (3.0 + Math.random() * 4.5);
    if (next === 'idle') {
      state.vx = 0;
      crossFadeTo('Idle', 0.25, 1.0);
    } else if (next === 'sleep') {
      state.vx = 0;
      crossFadeTo('Sleep', 0.45, 0.9);
      showBubble('zZ', 2.2);
    } else if (next === 'walk') {
      crossFadeTo('Walk', 0.22, 1.0);
    } else if (next === 'run') {
      crossFadeTo('Walk', 0.16, 2.05); // тыгыдык!
    } else if (next === 'scratch') {
      state.vx = 0;
      state.targetYaw = 0.0; // смотрит прямо на тебя через стекло
      crossFadeTo('Idle', 0.2, 1.25);
      showBubble('💢', 1.2);
      setTimeout(() => spawnGlassScratches(state.x + CONFIG.sizePx * 0.5, state.y + CONFIG.sizePx * 0.42), 260);
    }
  }

  function chooseBehavior() {
    const r = Math.random();
    if (r < 0.42) {
      state.targetYaw = (Math.random() - 0.5) * 0.7;
      setState('idle', 4.5 + Math.random() * 6.0);
    } else if (r < 0.72) {
      setState('sleep', 8.0 + Math.random() * 10.0);
    } else if (r < 0.86) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      state.vx = dir * CONFIG.walkSpeed;
      state.targetYaw = dir > 0 ? 1.45 : -1.45;
      setState('walk', 2.6 + Math.random() * 3.0);
    } else if (r < 0.93) {
      const dir = Math.random() < 0.5 ? -1 : 1;
      state.vx = dir * CONFIG.runSpeed;
      state.targetYaw = dir > 0 ? 1.5 : -1.5;
      setState('run', 1.2 + Math.random() * 1.1);
    } else if (r < 0.97) {
      state.onGround = false;
      state.groundType = 'air';
      state.vy = CONFIG.jumpVelocity;
      state.vx = (Math.random() < 0.5 ? -1 : 1) * 110;
      state.targetYaw = state.vx > 0 ? 1.3 : -1.3;
      state.squashX = 0.88;
      state.squashY = 1.14;
      setState('jump', 1.2);
    } else {
      setState('scratch', 1.9);
    }
  }

  // Перетаскивание за шкирку (мышь + Android тач)
  catBox.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    catBox.setPointerCapture(e.pointerId);
    state.dragging = true;
    state.dragStartAt = performance.now();
    state.onGround = false;
    state.groundType = 'air';
    state.groundEl = null;
    state.dragOffsetX = e.clientX - state.x;
    state.dragOffsetY = e.clientY - state.y;
    state.lastPx = e.clientX;
    state.lastPt = performance.now();
    state.vx = 0;
    state.vy = 0;
    catBox.classList.add('dragging');
    state.targetYaw = 0.0;
    crossFadeTo('Idle', 0.15, 0.55);
    setState('drag', 99);
  });

  catBox.addEventListener('pointermove', (e) => {
    if (!state.dragging) return;
    const now = performance.now();
    const dt = Math.max(8, now - state.lastPt) / 1000;
    state.vx = (e.clientX - state.lastPx) / dt;
    state.lastPx = e.clientX;
    state.lastPt = now;
    const maxX = Math.max(0, window.innerWidth - CONFIG.sizePx);
    state.x = Math.max(0, Math.min(maxX, e.clientX - state.dragOffsetX));
    state.y = Math.max(0, Math.min(window.innerHeight - CONFIG.sizePx * 0.85, e.clientY - state.dragOffsetY));
  });

  function endDrag(e) {
    if (!state.dragging) return;
    const heldMs = performance.now() - state.dragStartAt;
    state.dragging = false;
    catBox.classList.remove('dragging');
    try { catBox.releasePointerCapture(e.pointerId); } catch (_) {}
    state.tiltDeg = 0;
    state.vx = Math.max(-260, Math.min(260, state.vx * 0.32));
    setState('fall', 2.0);
    // Если долго таскали — обижается и убегает!
    if (heldMs > 1800) {
      state.annoyed = Math.min(1, state.annoyed + 0.4);
      showBubble('!', 1.2);
    }
  }
  catBox.addEventListener('pointerup', endDrag);
  catBox.addEventListener('pointercancel', endDrag);

  window.addEventListener('pointermove', (e) => {
    state.pointerX = e.clientX;
    state.pointerY = e.clientY;
  }, { passive: true });

  // Выпрыгивает с края экрана при возвращении на вкладку!
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !CONFIG.enabled) return;
    const fromLeft = Math.random() < 0.5;
    state.x = fromLeft ? 0 : Math.max(0, window.innerWidth - CONFIG.sizePx);
    state.y = Math.max(60, window.innerHeight * 0.65);
    state.vx = fromLeft ? 155 : -155;
    state.vy = -310;
    state.targetYaw = fromLeft ? 1.45 : -1.45;
    state.onGround = false;
    state.groundType = 'air';
    crossFadeTo('Walk', 0.1, 1.7);
    setState('jump', 1.2);
  });

  // Скролл-инерция
  let lastScrollY = window.scrollY;
  window.addEventListener('scroll', () => {
    const sy = window.scrollY;
    const dy = sy - lastScrollY;
    lastScrollY = sy;
    if (state.dragging || !CONFIG.enabled) return;
    if (Math.abs(dy) >= CONFIG.scrollImpulseThresh && state.groundType === 'platform') {
      state.onGround = false;
      state.groundType = 'air';
      state.groundEl = null;
      state.vy = -190;
      showBubble('!', 0.9);
      setState('fall', 2.0);
    }
    scanPlatforms(false);
  }, { passive: true });

  // Отвязанное событие masya:react (наглый характер: иногда игнорирует!)
  window.addEventListener('masya:react', (e) => {
    const type = e?.detail?.type || 'pet';
    if (!CONFIG.enabled || state.dragging) return;
    if (type === 'pet' && Math.random() < 0.22) {
      // Демонстративно отворачивается спиной!
      state.targetYaw = Math.PI;
      setState('idle', 3.5);
      showBubble('😒', 1.5);
      return;
    }
    if (type === 'pet') { showBubble('♥', 1.8); setState('idle', 3.8); }
    else if (type === 'scratch') { setState('scratch', 1.9); }
    else if (type === 'run') {
      const dir = Math.random() < 0.5 ? -1 : 1;
      state.vx = dir * CONFIG.runSpeed;
      state.targetYaw = dir > 0 ? 1.5 : -1.5;
      setState('run', 1.8);
    } else if (type === 'sleep') { setState('sleep', 12.0); }
    else if (type === 'jump' && state.onGround) {
      state.onGround = false;
      state.groundType = 'air';
      state.vy = CONFIG.jumpVelocity;
      setState('jump', 1.2);
    }
  });

  // =========================================================================
  // 6. ПОРТАЛ МЕЖДУ УСТРОЙСТВАМИ (CLOUDFLARE WORKER WEBSOCKET)
  // =========================================================================
  let ws = null;
  function connectPortal() {
    if (!CONFIG.portalWsUrl) return;
    try {
      const u = `${CONFIG.portalWsUrl}?device=${encodeURIComponent(CONFIG.deviceId)}&token=${encodeURIComponent(CONFIG.portalToken)}`;
      ws = new WebSocket(u);
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'enter') {
          const fromLeft = msg.side === 'left';
          state.x = fromLeft ? 0 : Math.max(0, window.innerWidth - CONFIG.sizePx);
          state.y = Math.max(40, window.innerHeight * (msg.yRatio || 0.72));
          state.vx = fromLeft ? (msg.speed || 180) : -(msg.speed || 180);
          state.vy = -260;
          state.onGround = false;
          state.groundType = 'air';
          state.targetYaw = fromLeft ? 1.45 : -1.45;
          setState('run', 1.5);
        } else if (msg.type === 'react') {
          window.dispatchEvent(new CustomEvent('masya:react', { detail: msg.detail || { type: 'pet' } }));
        }
      };
      ws.onclose = () => setTimeout(connectPortal, 5000);
    } catch (_) {}
  }

  // =========================================================================
  // 7. МЕНЮ TAMPERMONKEY
  // =========================================================================
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('Мася: Показать / Скрыть', () => {
      CONFIG.enabled = !CONFIG.enabled;
      host.style.display = CONFIG.enabled ? '' : 'none';
      Store.set('enabled', CONFIG.enabled);
    });
    GM_registerMenuCommand('Мася: 60 FPS ↔ 30 FPS (Эко)', () => {
      CONFIG.targetFps = CONFIG.targetFps === 60 ? 30 : 60;
      Store.set('fps', CONFIG.targetFps);
      showBubble(CONFIG.targetFps === 60 ? '60' : '30', 1.5);
    });
    GM_registerMenuCommand('Мася: Поцарапать экран', () => setState('scratch', 1.9));
    GM_registerMenuCommand('Мася: Проверить Walk', () => { const d = Math.random()<0.5?-1:1; state.vx=d*CONFIG.walkSpeed; state.targetYaw=d>0?1.45:-1.45; setState('walk', 5.0); });
    GM_registerMenuCommand('Мася: Проверить Sleep', () => setState('sleep', 8.0));
    GM_registerMenuCommand('Мася: Указать URL модели (.glb)', () => {
      const next = prompt('Прямая ссылка на masya_rigged_light.glb:', CONFIG.glbUrl);
      if (next && next.trim()) {
        CONFIG.glbUrl = next.trim();
        Store.set('glbUrl', CONFIG.glbUrl);
        loadMasyaModel(CONFIG.glbUrl);
      }
    });
  }

  // =========================================================================
  // 8. ГЛАВНЫЙ ЦИКЛ (60 FPS / 30 FPS ECO / 0 FPS В ФОНЕ)
  // =========================================================================
  let lastTs = performance.now();
  let lastRenderTs = 0;

  function tick(ts) {
    requestAnimationFrame(tick);
    if (!CONFIG.enabled || document.hidden) {
      lastTs = ts;
      return;
    }

    const minFrameMs = state.name === 'sleep' ? 45 : (1000 / CONFIG.targetFps);
    if (ts - lastRenderTs < minFrameMs) return;
    lastRenderTs = ts;

    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;

    if (state.bubbleTimer > 0) {
      state.bubbleTimer -= dt;
      if (state.bubbleTimer <= 0) bubbleEl.classList.remove('show');
    }

    const floorY = Math.max(0, window.innerHeight - CONFIG.sizePx * 0.94);
    const maxX = Math.max(0, window.innerWidth - CONFIG.sizePx);

    if (state.dragging) {
      const targetTilt = Math.max(-24, Math.min(24, -state.vx * 0.045));
      state.tiltDeg += (targetTilt - state.tiltDeg) * Math.min(1, dt * 11);
    } else if (!state.onGround) {
      const prevFoot = state.y + CONFIG.sizePx * 0.94;
      state.vy += CONFIG.gravity * dt;
      state.x = Math.max(0, Math.min(maxX, state.x + state.vx * dt));
      state.y += state.vy * dt;
      state.tiltDeg = 0;

      if (state.vy > 0) {
        const foot = state.y + CONFIG.sizePx * 0.94;
        const cx = state.x + CONFIG.sizePx * 0.5;
        let landed = false;
        for (const p of state.platforms) {
          if (cx >= p.left + 10 && cx <= p.right - 10 && prevFoot <= p.top + 10 && foot >= p.top) {
            state.y = p.top - CONFIG.sizePx * 0.94;
            state.vy = 0; state.vx = 0;
            state.onGround = true; state.groundType = 'platform'; state.groundEl = p.el;
            state.squashX = 1.12; state.squashY = 0.86;
            setState('idle', 3.5 + Math.random() * 4.0);
            landed = true;
            break;
          }
        }
        if (!landed && state.y >= floorY) {
          state.y = floorY; state.vy = 0; state.vx = 0;
          state.onGround = true; state.groundType = 'floor'; state.groundEl = null;
          state.squashX = 1.12; state.squashY = 0.86;
          setState('idle', 4.0 + Math.random() * 4.5);
        }
      }
    } else {
      state.tiltDeg = 0;
      state.timer -= dt;
      if (state.groundType === 'platform' && state.groundEl) {
        const r = state.groundEl.getBoundingClientRect();
        const cx = state.x + CONFIG.sizePx * 0.5;
        if (r.width < 20 || cx < r.left || cx > r.right || r.top > window.innerHeight) {
          state.onGround = false; state.groundType = 'air'; state.groundEl = null;
          setState('fall', 2.0);
        } else {
          state.y = r.top - CONFIG.sizePx * 0.94;
        }
      } else {
        state.y = floorY;
      }

      if (state.name === 'walk' || state.name === 'run') {
        state.x += state.vx * dt;
        if (state.x <= 0) { state.x = 0; state.vx = Math.abs(state.vx); state.targetYaw = 1.45; }
        else if (state.x >= maxX) { state.x = maxX; state.vx = -Math.abs(state.vx); state.targetYaw = -1.45; }
      }

      if (state.timer <= 0) {
        scanPlatforms(false);
        chooseBehavior();
      }
    }

    state.squashX += (1 - state.squashX) * Math.min(1, dt * 10);
    state.squashY += (1 - state.squashY) * Math.min(1, dt * 10);
    state.yaw += (state.targetYaw - state.yaw) * Math.min(1, dt * 7);

    // Обновляем реальные кости (49 шт.)
    if (mixer) mixer.update(dt);
    if (modelRoot) {
      modelRoot.rotation.y = state.yaw;
      // Мягко сглаживаем излишний изгиб задних лап из авто-рига
      for (const b of bones.backLegs) {
        b.rotation.z = Math.max(-0.35, Math.min(0.35, b.rotation.z));
      }
      // В покое голова слегка следит за курсором/пальцем
      if (bones.head && state.name === 'idle') {
        const dx = (state.pointerX - (state.x + CONFIG.sizePx * 0.5)) / 420;
        const dy = (state.pointerY - (state.y + CONFIG.sizePx * 0.4)) / 420;
        // Gentle non-compounding look nudge (does not accumulate drift!)
        bones.head.rotation.y = Math.max(-0.4, Math.min(0.4, bones.head.rotation.y * 0.92 + dx * 0.08));
      }
    }

    renderer.render(scene, camera);
    catBox.style.transform =
      `translate3d(${state.x.toFixed(1)}px, ${state.y.toFixed(1)}px, 0) rotate(${state.tiltDeg.toFixed(1)}deg) scale(${state.squashX.toFixed(3)}, ${state.squashY.toFixed(3)})`;
  }

  host.style.display = CONFIG.enabled ? '' : 'none';
  scanPlatforms(true);
  loadMasyaModel(CONFIG.glbUrl);
  connectPortal();
  requestAnimationFrame(tick);
})();