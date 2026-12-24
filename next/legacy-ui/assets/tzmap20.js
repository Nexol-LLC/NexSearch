/* Интерактивная карта часовых поясов России для «Главной».
   Субъекты РФ: Natural Earth admin-1 (public domain) + hflabs/region (CC-BY-SA).
   Города: GeoNames (CC-BY) + hflabs/city (CC-BY-SA). Всё локально, без сети.
   Зависимости: d3 (v7) и d3-geo, подключаются перед этим файлом. */
(function () {
  'use strict';

  const PALETTE = {
    2: '#f472b6', 3: '#60a5fa', 4: '#34d399', 5: '#a3e635', 6: '#fbbf24',
    7: '#fb923c', 8: '#f87171', 9: '#c084fc', 10: '#818cf8', 11: '#2dd4bf', 12: '#e879f9'
  };
  /* Подписи крупных городов на карте. Остальные появляются при приближении. */
  const LABELS = {
    'Калининград': [0, -23, 'middle'],
    'Санкт-Петербург': [-14, -15, 'end'],
    'Москва': [0, 36, 'middle'],
    'Казань': [0, 36, 'middle'],
    'Екатеринбург': [0, -19, 'middle'],
    'Омск': [0, -19, 'middle'],
    'Новосибирск': [0, 38, 'middle'],
    'Красноярск': [0, -19, 'middle'],
    'Иркутск': [0, 38, 'middle'],
    'Якутск': [0, -19, 'middle'],
    'Владивосток': [0, 40, 'middle'],
    'Магадан': [0, -19, 'middle'],
    'Петропавловск-Камчатский': [-12, -20, 'end'],
    'Анадырь': [0, -21, 'middle']
  };
  const ALIASES = {
    'питер': 'Санкт-Петербург', 'спб': 'Санкт-Петербург', 'петербург': 'Санкт-Петербург',
    'мск': 'Москва', 'екб': 'Екатеринбург', 'нск': 'Новосибирск', 'владик': 'Владивосток',
    'крд': 'Краснодар', 'нн': 'Нижний Новгород', 'уфа': 'Уфа', 'сочи': 'Сочи'
  };

  const W = 1000, H = 570;
  /* подписи у краёв и тесных мест: ручные поправки, чтобы текст не вылезал за рамку и не накладывался */
  const LABEL_OVERRIDE = {
    'калининград': [12, -10, 'start'],
    'санкт-петербург': [12, 18, 'start'],
    'екатеринбург': [10, -8, 'start'],
    'омск': [-4, 22, 'end'],
    'магадан': [-14, -16, 'end'],
    'петропавловск-камчатский': [-8, 46, 'end']
  };
  function labelPos20(name, px, py, us) {
    /* смещения — в экранных пикселях; края проверяем тоже в пикселях карты */
    const k = us || 1;
    let [dx, dy, anchor] = LABEL_OVERRIDE[name] || LABEL_NORM[name] || [0, 0, 'middle'];
    const sx = px / k, sy = py / k, sw = W / k, sh = H / k;
    if (anchor === 'middle' && sx > sw - 70) { anchor = 'end'; dx = -12; }
    if (anchor === 'middle' && sx < 60) { anchor = 'start'; dx = 12; }
    if (anchor === 'end' && sx < 130) { anchor = 'start'; dx = 12; }
    if (anchor === 'start' && sx > sw - 120) { anchor = 'end'; dx = -12; }
    if (sy + dy < 20) dy = 26;
    if (sy + dy > sh - 8) dy = -19;
    return [dx, dy, anchor];
  }
  let geo = null, cities = [], loadPromise = null;
  const offsetCache = new Map();

  const norm = (value) => String(value || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
  const LABEL_NORM = {};
  for (const key of Object.keys(LABELS)) LABEL_NORM[norm(key)] = LABELS[key];
  const titleOf = (c) => (c && (c.ru || c.name)) || '';
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const pad2 = (n) => String(n).padStart(2, '0');

  function offsetOf(tz) {
    if (!tz) return 0;
    if (offsetCache.has(tz)) return offsetCache.get(tz);
    let off = 0;
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date());
      const raw = (parts.find((p) => p.type === 'timeZoneName') || {}).value || 'GMT';
      const m = raw.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
      if (m) off = (m[1] === '-' ? -1 : 1) * (parseInt(m[2], 10) + (m[3] ? parseInt(m[3], 10) / 60 : 0));
    } catch (e) { off = 0; }
    offsetCache.set(tz, off);
    return off;
  }
  function offsetLabel(off) {
    const n = Math.round(Number(off) || 0);
    if (n === 3) return 'UTC+3 · МСК';
    if (n > 3) return `UTC+${n} · МСК+${n - 3}`;
    if (n < 3) return `UTC+${n} · МСК−${3 - n}`;
    return `UTC+${n}`;
  }
  function timeHM(tz) {
    try {
      return new Intl.DateTimeFormat('ru-RU', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    } catch (e) { return '—'; }
  }

  async function loadData(base) {
    if (geo && cities.length) return { geo, cities };
    if (!loadPromise) {
      loadPromise = Promise.all([
        fetch(`${base}russia_tz.geo.json`).then((r) => { if (!r.ok) throw new Error('Не удалось загрузить карту часовых поясов'); return r.json(); }),
        fetch(`${base}russia_cities.json`).then((r) => { if (!r.ok) throw new Error('Не удалось загрузить список городов'); return r.json(); })
      ]).then(([g, c]) => {
        geo = g;
        cities = c.map((city, i) => ({ ...city, _i: i, _name: norm(city.ru || city.name), _en: norm(city.name) }));
        return { geo, cities };
      }).catch((error) => { loadPromise = null; throw error; });
    }
    return loadPromise;
  }

  function resolveCity(value) {
    if (!value) return null;
    if (typeof value === 'object') {
      return cities.find((c) => String(c.id) === String(value.id)) || value;
    }
    const raw = String(value), q = norm(raw);
    let hit = cities.find((c) => String(c.id) === raw);
    if (!hit) hit = cities.find((c) => c._name === q || c._en === q);
    if (!hit && ALIASES[q]) hit = cities.find((c) => c._name === norm(ALIASES[q]));
    if (!hit && q) hit = cities.find((c) => c._name.startsWith(q) || c._en.startsWith(q));
    return hit || null;
  }

  function search(query) {
    const q = norm(query);
    if (!cities.length) return [];
    const sorted = cities.slice().sort((a, b) => (b.pop || 0) - (a.pop || 0));
    if (!q) return sorted.slice(0, 60);
    const aliasTarget = ALIASES[q] ? norm(ALIASES[q]) : '';
    const rows = [];
    for (const c of cities) {
      const ru = c._name, en = c._en;
      let rank = 99;
      if ((aliasTarget && ru === aliasTarget) || ru === q || en === q) rank = 0;
      else if (ru.startsWith(q) || en.startsWith(q)) rank = 1;
      else if (ru.includes(q) || en.includes(q)) rank = 2;
      else if (aliasTarget && ru.startsWith(aliasTarget)) rank = 0;
      if (rank < 99) rows.push([rank, c]);
    }
    rows.sort((a, b) => a[0] - b[0] || (b[1].pop || 0) - (a[1].pop || 0) || a[1]._name.localeCompare(b[1]._name, 'ru'));
    return rows.slice(0, 60).map((r) => r[1]);
  }

  function render(container, opts = {}) {
    const base = opts.base || '/assets/';
    opts = opts || {};
    return loadData(base).then(() => {
      const seq = (container._nxRenderSeq = (container._nxRenderSeq || 0) + 1);
      if (typeof container._nxTzClean === 'function') { try { container._nxTzClean(); } catch (e) { /* ignore */ } }

      container.innerHTML = '';
      container.classList.add('nx-tzmap');
      container._selectedCity = resolveCity(opts.selected) || cities.find((c) => c._name === 'москва') || cities[0] || null;

      const proj = d3.geoConicEqualArea().parallels([52, 64]).rotate([-100, 0]);
      proj.fitExtent([[10, 8], [W - 10, H - 10]], geo);
      const path = d3.geoPath(proj);
      const NS = 'http://www.w3.org/2000/svg';
      const mk = (n, a) => { const e = document.createElementNS(NS, n); if (a) for (const k in a) e.setAttribute(k, a[k]); return e; };

      const canvas = document.createElement('div');
      canvas.className = 'nx-tz-canvas';
      const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet', role: 'img', 'aria-label': 'Карта часовых поясов России' });
      const world = mk('g', {});
      svg.appendChild(world);
      canvas.appendChild(svg);
      container.appendChild(canvas);

      const defs = mk('defs');
      const glow = mk('filter', { id: 'nxTzGlow', x: '-30%', y: '-30%', width: '160%', height: '160%' });
      glow.innerHTML = '<feGaussianBlur stdDeviation="16" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>';
      defs.appendChild(glow);
      svg.insertBefore(defs, world);

      /* лёгкая сетка меридианов и параллелей */
      const grat = mk('path', { class: 'nx-tz-grat', d: path(d3.geoGraticule10()), fill: 'none' });
      world.appendChild(grat);

      const gRegions = mk('g', { class: 'nx-tz-regions' });
      const gCities = mk('g', { class: 'nx-tz-cities' });
      const gLabels = mk('g', { class: 'nx-tz-labels' });
      const gSelection = mk('g', { class: 'nx-tz-selection' });
      world.append(gRegions, gCities, gLabels, gSelection);

      const tip = document.createElement('div');
      tip.className = 'nx-tz-tip';
      canvas.appendChild(tip);

      const controls = document.createElement('div');
      controls.className = 'nx-tz-controls';
      controls.innerHTML = '<button type="button" data-act="in" title="Приблизить" aria-label="Приблизить">+</button><button type="button" data-act="out" title="Отдалить" aria-label="Отдалить">−</button><button type="button" data-act="fit" title="Вся Россия" aria-label="Вся Россия">⟲</button>';
      canvas.appendChild(controls);

      const state = { scale: 1, tx: 0, ty: 0, band: null };
      const clampView = () => {
        state.scale = Math.max(1, Math.min(10, state.scale));
        if (state.scale <= 1.001) { state.scale = 1; state.tx = 0; state.ty = 0; return; }
        state.tx = Math.min(0, Math.max(W - W * state.scale, state.tx));
        state.ty = Math.min(0, Math.max(H - H * state.scale, state.ty));
      };
      const applyT = (animate) => {
        if (animate) {
          world.style.transition = 'transform .42s cubic-bezier(.2,.8,.2,1)';
          clearTimeout(world._nxTrans);
          world._nxTrans = setTimeout(() => { world.style.transition = ''; }, 460);
        } else world.style.transition = '';
        world.setAttribute('transform', `translate(${state.tx.toFixed(2)} ${state.ty.toFixed(2)}) scale(${state.scale.toFixed(4)})`);
      };
      const showTip = (html, ev) => {
        tip.innerHTML = html;
        tip.classList.add('on');
        const box = canvas.getBoundingClientRect();
        const tw = tip.offsetWidth || 200, th = tip.offsetHeight || 54;
        const left = Math.max(8, Math.min(box.width - tw - 8, ev.clientX - box.left + 14));
        const top = Math.max(8, Math.min(box.height - th - 8, ev.clientY - box.top + 14));
        tip.style.left = `${left}px`;
        tip.style.top = `${top}px`;
      };
      const hideTip = () => tip.classList.remove('on');
      const svgPoint = (ev) => {
        const box = svg.getBoundingClientRect();
        return [((ev.clientX - box.left) / box.width) * W, ((ev.clientY - box.top) / box.height) * H];
      };

      /* ---------- субъекты и часовые пояса ---------- */
      const regions = [];
      for (const f of geo.features) {
        const off = parseInt(String(f.properties.tz).replace(/[^\d-]/g, ''), 10) || 0;
        const d = path(f);
        if (!d) continue;
        const p = mk('path', { d, fill: PALETTE[off] || '#94a3b8', class: 'nx-tz-reg', 'data-iso': f.properties.iso });
        regions.push({ iso: f.properties.iso, off, name: f.properties.nameRu || f.properties.iso, el: p, feature: f });
        p.addEventListener('mousemove', (ev) => {
          showTip(`<b>${esc(f.properties.nameRu || f.properties.iso)}</b><span>${esc(offsetLabel(off))} · ${esc(timeHM(`Etc/GMT-${off}`))}</span>`, ev);
        });
        p.addEventListener('mouseleave', hideTip);
        p.addEventListener('click', () => {
          if (suppressClick) return;
          /* центр самого крупного контура субъекта → ближайший город */
          const polys = f.geometry.type === 'Polygon' ? [f] : (f.geometry.coordinates || []).map((coords) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: coords } }));
          let bestPoly = polys[0], bestArea = -1;
          for (const poly of polys) { const area = path.area(poly); if (area > bestArea) { bestArea = area; bestPoly = poly; } }
          const b = path.bounds(bestPoly);
          if (!b || !b.every((pt) => pt.every(isFinite))) return;
          const cx = (b[0][0] + b[1][0]) / 2, cy = (b[0][1] + b[1][1]) / 2;
          let best = null, bestDist = Infinity;
          for (const pt of pts) {
            const dist = (pt.xy[0] - cx) ** 2 + (pt.xy[1] - cy) ** 2;
            if (dist < bestDist) { bestDist = dist; best = pt.c; }
          }
          if (best && typeof opts.onSelect === 'function') opts.onSelect(best);
        });
        gRegions.appendChild(p);
      }

      /* ---------- города ---------- */
      const pts = [];
      let maxPop = 1;
      for (const c of cities) {
        const xy = proj([c.lon, c.lat]);
        if (!xy || !xy.every(isFinite) || xy[0] < -30 || xy[0] > W + 30 || xy[1] < -30 || xy[1] > H + 30) continue;
        maxPop = Math.max(maxPop, c.pop || 0);
        pts.push({ c, xy });
      }
      const ptById = new Map(pts.map((p) => [String(p.c.id), p]));
      const cityEls = new Map();
      for (const pt of pts) {
        const c = pt.c;
        const r = 2.4 + 5.8 * Math.sqrt((c.pop || 0) / maxPop);
        const el = mk('circle', { cx: pt.xy[0].toFixed(1), cy: pt.xy[1].toFixed(1), r: r.toFixed(2), class: 'nx-tz-city', 'data-id': c.id, 'data-pop': c.pop || 0 });
        cityEls.set(String(c.id), { el, baseR: r, pt });
        gCities.appendChild(el);
      }
      gCities.addEventListener('mousemove', (ev) => {
        const id = ev.target && ev.target.dataset && ev.target.dataset.id;
        if (!id) return;
        const pt = ptById.get(String(id)); if (!pt) return;
        const c = pt.c;
        showTip(`<b>${esc(titleOf(c))}</b><span>${esc(timeHM(c.tz))} · ${esc(offsetLabel(offsetOf(c.tz)))}</span>`, ev);
      });
      gCities.addEventListener('mouseleave', hideTip);
      gCities.addEventListener('click', (ev) => {
        if (suppressClick) return;
        const id = ev.target && ev.target.dataset && ev.target.dataset.id;
        if (!id) return;
        const pt = ptById.get(String(id));
        if (pt && typeof opts.onSelect === 'function') opts.onSelect(pt.c);
      });

      /* ---------- подписи крупных городов ---------- */
      const labelById = new Map();
      for (const pt of pts) {
        const c = pt.c;
        if (!LABEL_NORM[c._name]) continue;
        const [px, py] = pt.xy;
        const [dx, dy, anchor] = labelPos20(c._name, px, py, unitScaleOf());
        const t = mk('text', { x: (px + dx).toFixed(1), y: (py + dy).toFixed(1), 'text-anchor': anchor, class: 'nx-tz-lab' });
        t._dx = dx; t._dy = dy;
        t.textContent = titleOf(c);
        gLabels.appendChild(t);
        labelById.set(String(c.id), t);
      }

      /* ---------- маркер выбранного города ---------- */
      const selG = mk('g', { class: 'nx-tz-selmark' });
      const selPulse = mk('circle', { r: 16, class: 'nx-tz-pulse' });
      const selDot = mk('circle', { r: 7.5, class: 'nx-tz-pindot' });
      const selLab = mk('text', { class: 'nx-tz-sellab' });
      selG.append(selPulse, selDot, selLab);
      selG.style.display = 'none';
      gSelection.appendChild(selG);

      const visibleLabels = new Set();
      function unitScaleOf() {
        const rect = svg.getBoundingClientRect();
        return rect.width > 30 ? W / rect.width : 2.2;
      }
      function refreshCities() {
        const s = state.scale;
        const selected = container._selectedCity;
        const selectedId = selected ? String(selected.id) : '';
        const us = unitScaleOf();
        const sw = W / us, sh = H / us;
        for (const pt of pts) {
          const rec = cityEls.get(String(pt.c.id)); if (!rec) continue;
          const isSelected = String(pt.c.id) === selectedId;
          const vis = s <= 1.05 ? (pt.c.pop || 0) >= 45000 : s < 1.8 ? (pt.c.pop || 0) >= 15000 : s < 3 ? (pt.c.pop || 0) >= 5000 : true;
          const show = vis || isSelected;
          rec.el.style.display = show ? '' : 'none';
          rec.el.setAttribute('r', (rec.baseR / Math.pow(s, 0.35)).toFixed(2));
          rec.el.classList.toggle('nx-tz-sel', isSelected);
        }
        /* --- подписи: проверяем пересечения в экранных пикселях, чтобы текст не налезал и не вылезал за рамку --- */
        const rects = [];
        const rectOf = (sx, sy, text, fs, anchor) => {
          const w = text.length * fs * 0.58, h = fs * 1.05;
          const x1 = anchor === 'start' ? sx : anchor === 'end' ? sx - w : sx - w / 2;
          return { x1, x2: x1 + w, y1: sy - fs * 0.92, y2: sy + fs * 0.2 };
        };
        const fits = (r) => r.x1 >= 1 && r.x2 <= sw - 1 && r.y1 >= 1 && r.y2 <= sh - 1 &&
          !rects.some((q) => r.x1 < q.x2 + 3 && r.x2 > q.x1 - 3 && r.y1 < q.y2 + 2 && r.y2 > q.y1 - 2);
        /* выбранный город — первым, его подпись всегда видна */
        const selBase = selected && selectedId ? ptById.get(selectedId) : null;
        if (selBase && (LABEL_OVERRIDE[selected._name] || LABEL_NORM[selected._name])) {
          const [sdx, sdy, sanchor] = labelPos20(selected._name, selBase.xy[0], selBase.xy[1], us);
          rects.push(rectOf(selBase.xy[0] * s / us + sdx, selBase.xy[1] * s / us + sdy, titleOf(selected), 17, sanchor));
        }
        /* базовые подписи крупных городов: от самых населённых к остальным */
        const baseIds = [...labelById.keys()].filter((id) => !id.startsWith('dyn-')).sort((a, b) => ((ptById.get(b)?.c.pop) || 0) - ((ptById.get(a)?.c.pop) || 0));
        for (const id of baseIds) {
          const el = labelById.get(id), pt = ptById.get(id); if (!el || !pt) continue;
          const pop = pt.c.pop || 0;
          const passPop = s <= 1.05 ? pop >= 600000 : s < 2 ? pop >= 250000 : s < 3.5 ? pop >= 150000 : pop >= 50000;
          const dx = el._dx || 0, dy = el._dy || 0, anchor = el.getAttribute('text-anchor') || 'middle';
          const sx = pt.xy[0] * s / us + dx, sy = pt.xy[1] * s / us + dy;
          const r = rectOf(sx, sy, titleOf(pt.c), 13.5, anchor);
          const vis = id !== selectedId && passPop && fits(r);
          el.style.display = vis ? '' : 'none';
          if (vis) {
            rects.push(r);
            el.style.fontSize = (13.5 * us / s).toFixed(2) + 'px';
            el.style.strokeWidth = (2.6 * us / s).toFixed(2) + 'px';
            el.setAttribute('x', (pt.xy[0] + dx * us / s).toFixed(1));
            el.setAttribute('y', (pt.xy[1] + dy * us / s).toFixed(1));
            visibleLabels.add(id);
          } else visibleLabels.delete(id);
        }
        /* при приближении подписываем ближайшие города (тоже без наложений) */
        if (s >= 2) {
          const minPop = s < 3 ? 60000 : s < 4.5 ? 25000 : 8000;
          const rest = [];
          for (const pt of pts) {
            if (labelById.has(String(pt.c.id)) || String(pt.c.id) === selectedId) continue;
            if ((pt.c.pop || 0) < minPop) {
              const old = labelById.get(`dyn-${pt.c.id}`); if (old) old.style.display = 'none';
              continue;
            }
            rest.push(pt);
          }
          rest.sort((a, b) => (b.c.pop || 0) - (a.c.pop || 0));
          for (const pt of rest) {
            const key = `dyn-${pt.c.id}`;
            let el = labelById.get(key);
            const sx = pt.xy[0] * s / us + 10, sy = pt.xy[1] * s / us - 8;
            const r = rectOf(sx, sy, titleOf(pt.c), 11, 'start');
            if (!fits(r)) { if (el) el.style.display = 'none'; continue; }
            if (!el) {
              el = mk('text', { x: (pt.xy[0] + 12).toFixed(1), y: (pt.xy[1] - 10).toFixed(1), class: 'nx-tz-lab nx-tz-lab-dyn', 'text-anchor': 'start' });
              el.textContent = titleOf(pt.c);
              gLabels.appendChild(el);
              labelById.set(key, el);
            }
            rects.push(r);
            el.style.display = '';
            el.style.fontSize = (11 * us / s).toFixed(2) + 'px';
            el.style.strokeWidth = (2.2 * us / s).toFixed(2) + 'px';
            el.setAttribute('x', (pt.xy[0] + 10 * us / s).toFixed(1));
            el.setAttribute('y', (pt.xy[1] - 8 * us / s).toFixed(1));
          }
        }
        paint();
      }

      function paint() {
        const selected = container._selectedCity;
        const selectedId = selected ? String(selected.id) : '';
        const selectedOff = selected ? Math.round(offsetOf(selected.tz)) : null;
        const activeOff = state.band != null ? state.band : null;
        regions.forEach((r) => {
          r.el.classList.toggle('nx-tz-dim', activeOff != null && r.off !== activeOff);
          r.el.classList.toggle('nx-tz-current', activeOff != null ? r.off === activeOff : selectedOff != null && r.off === selectedOff);
        });
        cityEls.forEach((rec, id) => {
          const off = Math.round(offsetOf(rec.pt.c.tz));
          rec.el.classList.toggle('nx-tz-dim', activeOff != null && off !== activeOff);
        });
        legend.querySelectorAll('button').forEach((b) => {
          const off = +b.dataset.off;
          b.classList.toggle('on', activeOff === off);
          b.classList.toggle('cur', activeOff == null && selectedOff === off);
        });
        const selPt = selected ? ptById.get(selectedId) : null;
        if (selected && selPt) {
          const [x, y] = selPt.xy;
          const k = unitScaleOf() / state.scale;
          selG.style.display = '';
          selG.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${k.toFixed(3)})`);
          selLab.textContent = titleOf(selected);
          if (LABEL_OVERRIDE[selected._name] || LABEL_NORM[selected._name]) {
            const [dx, dy, anchor] = labelPos20(selected._name, x, y, unitScaleOf());
            selLab.setAttribute('x', dx);
            selLab.setAttribute('y', dy);
            selLab.setAttribute('text-anchor', anchor);
          } else {
            const right = x > W - 340;
            selLab.setAttribute('x', right ? '-14' : '14');
            selLab.setAttribute('y', '-13');
            selLab.setAttribute('text-anchor', right ? 'end' : 'start');
          }
          selG.classList.add('on');
        } else {
          selG.style.display = 'none';
        }
      }

      /* ---------- масштаб и перетаскивание ---------- */
      let drag = null, suppressClick = false;
      const setView = (scale, tx, ty, animate) => {
        const prev = state.scale;
        const cx = (W / 2 - state.tx) / prev, cy = (H / 2 - state.ty) / prev;
        state.scale = scale;
        if (arguments.length === 1) { state.tx = W / 2 - cx * scale; state.ty = H / 2 - cy * scale; }
        else { state.tx = tx; state.ty = ty; }
        clampView();
        applyT(animate);
        refreshCities();
      };
      const zoomAt = (factor, px, py, animate) => {
        const ns = Math.max(1, Math.min(10, state.scale * factor));
        if (Math.abs(ns - state.scale) < 0.0001) return;
        const k = ns / state.scale;
        state.tx = px - (px - state.tx) * k;
        state.ty = py - (py - state.ty) * k;
        state.scale = ns;
        clampView();
        applyT(animate);
        refreshCities();
      };
      function focusCity(city) {
        const pt = city ? ptById.get(String(city.id)) : null;
        if (!pt) return;
        const s = 2.7;
        state.scale = s;
        state.tx = W / 2 - pt.xy[0] * s;
        state.ty = H / 2 - pt.xy[1] * s;
        clampView();
        applyT(true);
        refreshCities();
      }
      svg.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const [px, py] = svgPoint(ev);
        zoomAt(ev.deltaY < 0 ? 1.22 : 0.82, px, py, false);
      }, { passive: false });
      svg.addEventListener('pointerdown', (ev) => {
        if (ev.button != null && ev.button !== 0) return;
        drag = { x: ev.clientX, y: ev.clientY, tx: state.tx, ty: state.ty, moved: false };
        try { svg.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      });
      svg.addEventListener('pointermove', (ev) => {
        if (!drag) return;
        const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (!drag.moved) return;
        hideTip();
        const box = svg.getBoundingClientRect();
        const kx = W / box.width, ky = H / box.height;
        state.tx = drag.tx + dx * kx;
        state.ty = drag.ty + dy * ky;
        clampView();
        applyT(false);
      });
      const endDrag = () => {
        if (drag && drag.moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 60); }
        drag = null;
      };
      svg.addEventListener('pointerup', endDrag);
      svg.addEventListener('pointercancel', endDrag);
      svg.addEventListener('dblclick', (ev) => { ev.preventDefault(); setView(1, 0, 0, true); });
      controls.addEventListener('click', (ev) => {
        const act = ev.target.closest('button')?.dataset.act;
        if (!act) return;
        ev.stopPropagation();
        hideTip();
        if (act === 'in') zoomAt(1.45, W / 2, H / 2, true);
        else if (act === 'out') zoomAt(1 / 1.45, W / 2, H / 2, true);
        else setView(1, 0, 0, true);
      });

      /* ---------- легенда с местным временем поясов ---------- */
      const legend = document.createElement('div');
      legend.className = 'nx-tz-legend';
      const offs = [...new Set(regions.map((r) => r.off))].sort((a, b) => a - b);
      legend.innerHTML = offs.map((o) => `<button type="button" data-off="${o}" title="Подсветить пояс на карте"><i style="background:${PALETTE[o] || '#94a3b8'}"></i><span>UTC+${o}</span><em data-off="${o}">··:··</em></button>`).join('');
      container.appendChild(legend);
      legend.addEventListener('click', (ev) => {
        const b = ev.target.closest('button'); if (!b) return;
        const off = +b.dataset.off;
        state.band = state.band === off ? null : off;
        paint();
      });
      function tickLegend() {
        legend.querySelectorAll('em').forEach((e) => {
          const t = timeHM(`Etc/GMT-${e.dataset.off}`);
          e.textContent = t;
        });
      }
      tickLegend();
      const timer = setInterval(tickLegend, 15000);

      const controller = {
        get selected() { return container._selectedCity; },
        select(city, options = {}) {
          container._selectedCity = resolveCity(city) || city;
          if (options.focus) focusCity(container._selectedCity);
          else refreshCities();
          if (!options.focus && options.focus !== false) paint();
        },
        focus(city) { if (city) { container._selectedCity = resolveCity(city) || city; focusCity(container._selectedCity); } },
        fit() { setView(1, 0, 0, true); },
        destroy() {
          clearInterval(timer);
          clearTimeout(world._nxTrans);
          if (container._nxTzClean === destroy) container._nxTzClean = null;
        }
      };
      function destroy() {
        clearInterval(timer);
        clearTimeout(world._nxTrans);
        if (container._nxTzClean === destroy) container._nxTzClean = null;
      }
      container._nxTzClean = destroy;

      applyT(false);
      refreshCities();
      tickLegend();
      if (typeof opts.onReady === 'function') opts.onReady(controller);
      return controller;
    });
  }

  window.NexolTzMap = { render, search, resolve: resolveCity, offsetOf, offsetLabel, timeHM };

  /* ---------- стили карты (тёмное «стекло» на главной) ---------- */
  const style = document.createElement('style');
  style.id = 'nx-tzmap-style';
  style.textContent = `
  .nx-tzmap{position:relative;color:#eaf0ff}
  .nx-tz-canvas{position:relative;border-radius:16px;overflow:hidden;background:radial-gradient(circle at 74% 18%,#283879 0,transparent 42%),radial-gradient(circle at 18% 82%,#3a246b 0,transparent 46%),linear-gradient(160deg,#0b1230 0%,#111a3e 55%,#0c1433 100%);border:1px solid rgba(165,180,252,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 12px 28px rgba(5,8,30,.28)}
  .nx-tz-canvas:before{content:"";position:absolute;inset:0;background-image:radial-gradient(rgba(191,219,254,.18) 0.6px,transparent .6px);background-size:14px 14px;opacity:.35;pointer-events:none}
  .nx-tzmap svg{display:block;position:relative;width:100%;height:auto;cursor:grab;touch-action:none;user-select:none}
  .nx-tzmap svg:active{cursor:grabbing}
  .nx-tz-grat{stroke:rgba(191,219,254,.12);stroke-width:.6;vector-effect:non-scaling-stroke}
  .nx-tz-reg{stroke:rgba(8,14,40,.55);stroke-width:.85;stroke-linejoin:round;transition:opacity .22s ease,filter .22s ease;cursor:pointer}
  .nx-tz-reg:hover{filter:brightness(1.12) saturate(1.08)}
  .nx-tz-reg.nx-tz-current{stroke:rgba(255,255,255,.72);stroke-width:1.15}
  .nx-tz-reg.nx-tz-dim{opacity:.16}
  .nx-tz-city{fill:#e8f1ff;fill-opacity:.88;stroke:#0b1230;stroke-width:.7;cursor:pointer;transition:opacity .2s ease}
  .nx-tz-city:hover{fill:#fff}
  .nx-tz-city.nx-tz-sel{fill:#fb7185;fill-opacity:1}
  .nx-tz-city.nx-tz-dim{opacity:.16}
  .nx-tz-lab{font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:27px;font-weight:600;fill:#eef4ff;paint-order:stroke;stroke:#0a1030;stroke-width:6px;stroke-linejoin:round;pointer-events:none;letter-spacing:.1px;font-weight:700}
  .nx-tz-lab-dyn{font-size:21px;font-weight:600;fill:#e6edff}
  .nx-tz-selmark{pointer-events:none}
  .nx-tz-pulse{fill:rgba(251,113,133,.2);stroke:#fb7185;stroke-width:2.2;transform-origin:center;animation:nxTzPulse 2s ease-out infinite}
  .nx-tz-pindot{fill:#fb7185;stroke:#fff;stroke-width:2.4}
  .nx-tz-sellab{font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:17px;font-weight:800;fill:#fff;paint-order:stroke;stroke:#0a1030;stroke-width:3.6px;stroke-linejoin:round;letter-spacing:.1px}
  @keyframes nxTzPulse{0%{transform:scale(.65);opacity:.95}70%{transform:scale(1.55);opacity:0}100%{transform:scale(1.55);opacity:0}}
  .nx-tz-tip{position:absolute;display:none;background:rgba(8,13,36,.92);color:#eef4ff;font-size:12px;line-height:1.4;padding:7px 10px;border-radius:9px;border:1px solid rgba(165,180,252,.3);pointer-events:none;max-width:230px;z-index:6;box-shadow:0 8px 24px rgba(0,0,0,.4);backdrop-filter:blur(6px)}
  .nx-tz-tip.on{display:block}
  .nx-tz-tip b{display:block;font-size:12.5px}
  .nx-tz-tip span{display:block;color:#b9c8f5;font-size:11.5px;margin-top:1px;white-space:nowrap}
  .nx-tz-controls{position:absolute;top:10px;right:10px;display:flex;flex-direction:column;gap:5px;z-index:4}
  .nx-tz-controls button{width:28px;height:28px;padding:0;border-radius:9px;border:1px solid rgba(165,180,252,.28);background:rgba(12,19,48,.68);color:#e6edff;font-size:16px;line-height:1;box-shadow:0 2px 6px rgba(0,0,0,.25);backdrop-filter:blur(6px)}
  .nx-tz-controls button:hover{background:rgba(99,102,241,.5);border-color:rgba(199,210,254,.5)}
  .nx-tz-legend{display:flex;flex-wrap:wrap;gap:6px;margin-top:11px}
  .nx-tz-legend button{display:inline-flex;align-items:center;gap:5px;border:1px solid rgba(165,180,252,.22);background:rgba(255,255,255,.07);border-radius:999px;padding:4px 9px;font-size:11.5px;line-height:1.25;cursor:pointer;color:#dbe4ff;transition:background .16s,border-color .16s,transform .16s}
  .nx-tz-legend button:hover{background:rgba(255,255,255,.13);border-color:rgba(165,180,252,.42)}
  .nx-tz-legend button i{width:9px;height:9px;border-radius:50%;display:inline-block;box-shadow:0 0 0 2px rgba(255,255,255,.12)}
  .nx-tz-legend button em{font-style:normal;color:#aebcf0;font-variant-numeric:tabular-nums;font-size:11px}
  .nx-tz-legend button.cur{border-color:rgba(165,180,252,.65);background:rgba(99,102,241,.32);color:#fff;box-shadow:0 0 0 1px rgba(165,180,252,.25) inset}
  .nx-tz-legend button.cur em{color:#e0e7ff}
  .nx-tz-legend button.on{background:#eef2ff;color:#1e1b4b;border-color:#fff;box-shadow:0 4px 12px rgba(0,0,0,.25)}
  .nx-tz-legend button.on em{color:#4338ca}
  @media(prefers-reduced-motion:reduce){.nx-tz-pulse{animation:none}.nx-tzmap svg *{transition:none!important}}
  `;
  document.head.appendChild(style);
})();
