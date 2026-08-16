/* Cafe Wayfarer — schematic floor plan renderer (SVG). Shared by mockup, guest page and admin.
   Coordinates: percent of the plan (x 0..100, y 0..100 mapped onto aspect 1.2515 viewBox). */
(function (global) {
  const ASPECT = 1.2515, W = 100, H = +(100 / ASPECT).toFixed(2); // 79.9
  const Y = y => +(y * H / 100).toFixed(2);

  // Tables: code, x%, y%, seats_min, seats_max, shape, orientation notes
  const TABLES = [
    { code:'1',  x:15,   y:19,   min:2, max:4, shape:'booth' },
    { code:'2',  x:15,   y:44,   min:2, max:4, shape:'booth' },
    { code:'3',  x:47,   y:11,  min:2, max:4, shape:'rect4' },
    { code:'4',  x:79,   y:11,  min:2, max:4, shape:'rect4' },
    { code:'5',  x:38,   y:33,   min:2, max:4, shape:'bench4', bench:'bottom' },
    { code:'6',  x:56,   y:33,   min:2, max:4, shape:'bench4', bench:'bottom' },
    { code:'7',  x:38,   y:56,   min:2, max:4, shape:'bench4', bench:'top' },
    { code:'8',  x:56,   y:56,   min:2, max:4, shape:'bench4', bench:'top' },
    { code:'9',  x:74,   y:33,   min:1, max:2, shape:'round2' },
    { code:'10', x:74,   y:56,   min:1, max:2, shape:'round2' },
    { code:'11', x:92,   y:28,   min:1, max:3, shape:'round3' },
    { code:'12', x:92,   y:61,   min:1, max:3, shape:'round3' },
    { code:'13', x:80,   y:87,   min:4, max:6, shape:'rect6' },
  ];
  const ICON = { held:'#ic-clock', reserved:'#ic-cal', occupied:'#ic-dot', blocked:'#ic-x' };

  const chair = (cx, cy, rot=0, w=2.4, h=1.2) =>
    `<rect class="chair" x="${(cx-w/2).toFixed(2)}" y="${(cy-h/2).toFixed(2)}" width="${w}" height="${h}" rx="0.5" transform="rotate(${rot} ${cx.toFixed(2)} ${cy.toFixed(2)})"/>`;
  const arm = (cx, cy, rot=0) => // armchair (round tables 9/10): a small rounded square
    `<rect class="chair" x="${(cx-1.4).toFixed(2)}" y="${(cy-1.3).toFixed(2)}" width="2.8" height="2.6" rx="0.8" transform="rotate(${rot} ${cx.toFixed(2)} ${cy.toFixed(2)})"/>`;

  function tableSvg(t) {
    const x = t.x, y = Y(t.y); let shape = '', seats = '';
    switch (t.shape) {
      case 'booth': // sofa on the left, table, two chairs on the right
        shape = `<rect class="shape" x="${x-3.5}" y="${y-5}" width="7" height="10" rx="1"/>`;
        seats = `<rect class="bench" x="${x-7.6}" y="${y-6}" width="2.2" height="12" rx="0.8"/>` + chair(x+5.4, y-2.4, 90) + chair(x+5.4, y+2.4, 90);
        break;
      case 'rect4':
        shape = `<rect class="shape" x="${x-6}" y="${y-3.6}" width="12" height="7.2" rx="1"/>`;
        seats = chair(x-2.8, y-5.3) + chair(x+2.8, y-5.3) + chair(x-2.8, y+5.3) + chair(x+2.8, y+5.3);
        break;
      case 'bench4': { // two squares pushed together; 2 chairs outside, banquette towards the centre planter
        shape = `<rect class="shape" x="${x-6.4}" y="${y-3.6}" width="12.8" height="7.2" rx="1"/><line class="seam" x1="${x}" y1="${y-3.6}" x2="${x}" y2="${y+3.6}"/>`;
        const out = t.bench === 'bottom' ? -1 : 1, inn = -out;
        seats = chair(x-3.2, y+out*5.3) + chair(x+3.2, y+out*5.3) +
                `<rect class="bench" x="${x-6.4}" y="${(y+inn*5.6-1).toFixed(2)}" width="12.8" height="2" rx="0.7"/>`;
        break; }
      case 'round2':
        shape = `<circle class="shape" cx="${x}" cy="${y}" r="3.9"/>`;
        seats = arm(x, y-5.7) + arm(x, y+5.7);
        break;
      case 'round3':
        shape = `<circle class="shape" cx="${x}" cy="${y}" r="3.9"/>`;
        seats = chair(x, y-5.6) + chair(x, y+5.6) + chair(x-5.6, y, 90);
        break;
      case 'rect6':
        shape = `<rect class="shape" x="${x-9}" y="${y-3.6}" width="18" height="7.2" rx="1"/>`;
        seats = [-5.6,0,5.6].map(d => chair(x+d, y-5.3) + chair(x+d, y+5.3)).join('');
        break;
    }
    return { shape, seats, x, y };
  }

  const plant = (cx, cy, r=2.6) => { // schematic plant: 5 overlapping leaf circles
    const p = [[0,0],[-1,-0.9],[1,-0.7],[-0.8,1],[0.9,0.9]];
    return `<g class="plant">${p.map(([dx,dy]) => `<circle cx="${(cx+dx*r*0.55).toFixed(2)}" cy="${(cy+dy*r*0.55).toFixed(2)}" r="${(r*0.62).toFixed(2)}"/>`).join('')}</g>`;
  };
  const windows = (x1, x2) => `<line class="window" x1="${x1}" y1="1.5" x2="${x2}" y2="1.5"/>` +
    Array.from({length: Math.floor((x2-x1)/5)}, (_,i) => `<line class="window-tick" x1="${x1+2.5+i*5}" y1="0.7" x2="${x1+2.5+i*5}" y2="2.3"/>`).join('');

  function fixtures() {
    return [
      `<rect class="walls" x="0.8" y="0.8" width="98.4" height="${H-1.6}" rx="1.5"/>`,
      windows(6, 26), windows(36, 60), windows(66, 90),                    // windows above 1, 3, 4
      // greenery — where the plan shows plants
      plant(4.5, Y(8)), plant(4.5, Y(24)), plant(4.5, Y(38)), plant(4.2, Y(52), 2.2),
      plant(35, Y(9), 2.2), plant(62, Y(11), 2.4), plant(68, Y(11), 2.4),
      plant(69, Y(29), 2.2), plant(69, Y(44), 2.2), plant(69, Y(59), 2.2),
      plant(94, Y(7), 2.4), plant(96, Y(44), 2.2), plant(94, Y(72), 2.2), plant(94, Y(93), 2.2),
      plant(64, Y(75), 2.4), plant(64, Y(88), 2.4),
      // central planter strip between the two rows of bench tables (was the "communal" strip)
      `<rect class="planter" x="30" y="${Y(42.5)}" width="34" height="${(Y(46.5)-Y(42.5)).toFixed(2)}" rx="1"/>`,
      ...[33,38,43,48,53,58,61].map(px => plant(px, Y(44.5), 1.5)),
      // pillar / service column, bar counter with stools, staff area, entrance mat
      `<rect class="block" x="63.5" y="${Y(35)}" width="4" height="${(Y(46)-Y(35)).toFixed(2)}" rx="0.6"/>`,
      `<rect class="bar" x="27" y="${Y(74)}" width="33" height="${(Y(84)-Y(74)).toFixed(2)}" rx="1"/>`,
      ...[0,1,2,3,4,5].map(i => `<circle class="stool" cx="${31+i*5}" cy="${Y(74)-2.2}" r="1.05"/>`),
      `<rect class="block" x="2.5" y="${Y(66)}" width="20" height="${(Y(98)-Y(66)).toFixed(2)}" rx="1.2"/>`,
      `<rect class="block soft" x="88" y="${Y(94)}" width="10" height="${(Y(98.5)-Y(94)).toFixed(2)}" rx="0.8"/>`,
    ].join('');
  }

  function render(el, statuses = {}, selected = null, party = null, opts = {}) {
    if (!el) return;
    const meta = opts.tables || {}; // { code: {seats_min, seats_max} } from the API overrides the built-in defaults
    const items = TABLES.map(t0 => {
      const t = Object.assign({}, t0, meta[t0.code] ? { min: meta[t0.code].seats_min ?? t0.min, max: meta[t0.code].seats_max ?? t0.max } : {});
      let st = statuses[t.code] || 'free';
      const unfit = party && (party < t.min || party > t.max) ? ' unfit' : '';
      const sel = selected === t.code;
      const cls = (sel ? 'selected' : st) + unfit;
      const { shape, seats, x, y } = tableSvg(t);
      const icon = !sel && ICON[st] ? `<use class="icon" href="${ICON[st]}" x="${(x+4.2).toFixed(2)}" y="${(y-8.2).toFixed(2)}" width="3.4" height="3.4"/>` : '';
      return `<g class="table ${cls}" data-code="${t.code}" role="button" tabindex="0" aria-label="Table ${t.code}, seats ${t.min} to ${t.max}, ${sel ? 'selected' : st}">
        <circle class="hit" cx="${x}" cy="${y}" r="9.5"/>${sel ? `<circle class="ring" cx="${x}" cy="${y}" r="9"/>` : ''}${seats}${shape}
        <text class="num" x="${x}" y="${y}">${t.code}</text>${icon}</g>`;
    }).join('');
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Floor plan of Cafe Wayfarer">
      <defs><pattern id="hatch" patternUnits="userSpaceOnUse" width="2.4" height="2.4" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="2.4" stroke="currentColor" stroke-width="1.1"/></pattern></defs>
      ${fixtures()}${items}</svg>`;
    if (opts.onSelect) el.querySelectorAll('.table').forEach(g => {
      const fire = () => opts.onSelect(g.dataset.code);
      g.addEventListener('click', fire); g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fire(); } });
    });
  }

  const CSS = `
.floor .walls { fill: none; stroke: var(--wall); stroke-width: 0.5; }
.floor .window { stroke: var(--accent); stroke-width: 0.9; opacity: 0.5; }
.floor .window-tick { stroke: var(--accent); stroke-width: 0.35; opacity: 0.5; }
.floor .bar, .floor .block { fill: var(--grey-tint-12); stroke: var(--wall); stroke-width: 0.4; }
.floor .block.soft { stroke: none; }
.floor .stool { fill: none; stroke: var(--wall); stroke-width: 0.4; }
.floor .planter { fill: var(--green-tint); stroke: none; }
.floor .plant circle { fill: var(--green-tint); stroke: var(--green); stroke-width: 0.25; opacity: 0.9; }
.floor .table { cursor: pointer; --c: var(--accent); --tint: var(--accent-tint); color: var(--grey-tint-24); }
.floor .table .hit { fill: transparent; }
.floor .table .shape { fill: var(--tint); stroke: var(--c); stroke-width: 0.6; transition: transform var(--dur-fast) var(--ease); transform-box: fill-box; transform-origin: center; }
.floor .table .seam { stroke: var(--c); stroke-width: 0.3; opacity: 0.6; }
.floor .table .chair, .floor .table .bench { fill: none; stroke: var(--c); stroke-width: 0.45; opacity: 0.85; }
.floor .table:active .shape, .floor .table.selected .shape { transform: scale(1.05); }
.floor .table.selected .ring { fill: none; stroke: var(--c); stroke-width: 0.5; stroke-dasharray: 1.4 1.1; }
.floor .table .num { font-size: 3.8px; font-weight: 600; text-anchor: middle; dominant-baseline: central; font-family: var(--font); fill: var(--text); }
.floor .table .icon { fill: none; stroke: var(--c); stroke-width: 0.8; stroke-linecap: round; stroke-linejoin: round; }
.floor .table.free { --c: var(--accent); --tint: var(--accent-tint); }
.floor .table.selected { --c: var(--green); --tint: var(--green-tint); }
.floor .table.occupied { --c: var(--amber); --tint: var(--amber-tint); }
.floor .table.reserved { --c: var(--red); --tint: var(--red-tint); }
.floor .table.held { --c: var(--red); --tint: var(--red-tint); } .floor .table.held .shape { stroke-dasharray: 1.6 1; }
.floor .table.blocked { --c: var(--grey); --tint: var(--grey-tint-12); } .floor .table.blocked .shape { fill: url(#hatch); }
.floor .table.blocked .num { fill: var(--text-3); }
.floor .table.unfit { opacity: 0.4; }
.floor .table:focus-visible { outline: none; } .floor .table:focus-visible .shape { stroke-width: 1.2; }`;

  global.WayfarerFloor = { render, TABLES, ASPECT, CSS };
})(typeof window !== 'undefined' ? window : globalThis);
