/**
 * DOM based effects layer (plates, flash, sparks, slashes, screen shake).
 * Deliberately uses plain DOM + Web Animations instead of PIXI.Graphics, so it does not depend on the
 * PIXI version bundled with the Foundry release.
 */

const MODULE_ID = 'fu-clash';

const el = (tag, cls, parent) => {
	const node = document.createElement(tag);
	if (cls) node.className = cls;
	if (parent) parent.append(node);
	return node;
};

const css = (n) => `#${(n >>> 0).toString(16).padStart(6, '0')}`;
const reducedMotion = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;


let plateCount = 0;

/** pointy-top hexagon outline (viewBox 100 x 115.47), scaled around its centre */
const HEX = [[50, 0], [100, 28.868], [100, 86.603], [50, 115.47], [0, 86.603], [0, 28.868]];
const hexPoints = (k) => HEX.map(([x, y]) => `${(50 + (x - 50) * k).toFixed(2)},${(57.735 + (y - 57.735) * k).toFixed(2)}`).join(' ');

/* Prismatic Reflections palette: soft blue, periwinkle, peach, mint, pink */
const PRISM = ['#9ec5ff', '#c3a6ff', '#ffc9a8', '#a8f0d2', '#ffb3d1'];
const THORN = ['#ff6b8b', '#d9304f', '#ff9aa8', '#ffb6a0'];
const FLOWER = ['#ffb3d1', '#ffc9a8', '#f4f1ff', '#c3a6ff'];

/** outer vertices of the hexagon with the direction (degrees) pointing away from its centre */
const CORNERS = [
	[50, 0, -90],
	[100, 28.868, -30],
	[100, 86.603, 30],
	[50, 115.47, 90],
	[0, 86.603, 150],
	[0, 28.868, 210],
];

const rad = (d) => (d * Math.PI) / 180;
const petals = (r, fill) =>
	[0, 1, 2, 3, 4].map((i) => `<ellipse cx="0" cy="${-r}" rx="${(r * 0.62).toFixed(2)}" ry="${r}" fill="${fill}" transform="rotate(${i * 72})"/>`).join('');
const flowerAt = (x, y, r, fill) => `<g transform="translate(${x.toFixed(2)} ${y.toFixed(2)})">${petals(r, fill)}<circle r="${(r * 0.45).toFixed(2)}" fill="#ffe9a8"/></g>`;
const leafAt = (x, y, ang, len) =>
	`<path d="M0 0 Q${(len * 0.45).toFixed(2)} ${(-len * 0.32).toFixed(2)} ${len} 0 Q${(len * 0.45).toFixed(2)} ${(len * 0.32).toFixed(2)} 0 0Z" fill="#a8f0d2" fill-opacity=".92" stroke="#5fc9a0" stroke-width=".4" transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${ang})"/>`;
const thornAt = (x, y, ang, len, fill) => `<path d="M0 -4.2 L${len} 0 L0 4.2Z" fill="${fill}" transform="translate(${x} ${y}) rotate(${ang})"/>`;
const star4 = (x, y, s, fill, cls = '') =>
	// the translate lives on a wrapper <g> so the CSS twinkle animation on the path cannot override it
	`<g transform="translate(${x} ${y})"><path class="${cls}" d="M0 ${-11 * s} L${2.3 * s} ${-2.3 * s} L${11 * s} 0 L${2.3 * s} ${2.3 * s} L0 ${11 * s} L${-2.3 * s} ${2.3 * s} L${-11 * s} 0 L${-2.3 * s} ${-2.3 * s}Z" fill="${fill}"/></g>`;

/** frame facet colours for the "crystal" style */
const FACETS = {
	cool: ['#dfeaff', '#c3a6ff', '#ffe0cc', '#c8f7e4', '#ffc9e2', '#a9ccff'],
	crimson: ['#ffc4b0', '#e8405f', '#ffa3b0', '#b32a49', '#ff7d97', '#8c1a35'],
};

export const PLATE_STYLES = ['crystal', 'pearl', 'aurora', 'gold'];

/** point i of the hexagon scaled by k around its centre, as [x, y] */
const hv = (k, i) => [50 + (HEX[i][0] - 50) * k, 57.735 + (HEX[i][1] - 57.735) * k];

/**
 * Pointy-top hexagon plate in Prismatic Reflections: allies get a compass star, flowers and leaves; enemies get
 * crimson thorn shards and no flowers; everyone else gets the star and a prism crystal. The frame comes in styles:
 *  - crystal: a cut-gem frame, every facet a different pastel
 *  - pearl:   a pearl-white frame with a pastel edge
 *  - aurora:  a thin prism hairline around frosted night-sky glass (default)
 *  - gold:    the original gold bevel with a black dot-matrix interior
 * @param {string} id unique id prefix for the gradients
 * @param {'ally'|'enemy'|'other'} theme
 * @param {'crystal'|'pearl'|'aurora'|'gold'} style
 */
export const hexSvg = (id, theme = 'other', style = 'aurora') => {
	const enemy = theme === 'enemy';
	const edge = (enemy ? ['#ff9aa8', '#d9304f', '#ffb6a0', '#a3213f'] : PRISM)
		.map((c, i, arr) => `<stop offset="${(i / (arr.length - 1)).toFixed(2)}" stop-color="${c}"/>`)
		.join('');
	let orn = '';
	if (theme === 'ally') {
		[1, 2, 4, 5].forEach((ci, n) => {
			const [vx, vy, ang] = CORNERS[ci];
			const fx = vx + Math.cos(rad(ang)) * 3;
			const fy = vy + Math.sin(rad(ang)) * 3;
			orn += leafAt(vx, vy, ang - 38, 13) + leafAt(vx, vy, ang + 38, 13) + flowerAt(fx, fy, 4.4, FLOWER[n % FLOWER.length]);
		});
		orn += star4(50, -6, 1, `url(#${id}-pearl)`, 'fuclash-star');
		orn += `<path d="M50 112 L55 118 L50 125 L45 118Z" fill="url(#${id}-pearl)" stroke="#fff" stroke-width=".4"/>`;
	} else if (enemy) {
		CORNERS.forEach(([vx, vy, ang], n) => {
			orn += thornAt(vx, vy, ang, n % 3 === 0 ? 14 : 11, n % 2 ? THORN[1] : THORN[0]);
		});
		orn += star4(50, -7, 1.1, '#ff6b8b', 'fuclash-star') + star4(50, -7, 0.55, '#fff0f2');
		orn += `<path d="M50 112 L55 118 L50 126 L45 118Z" fill="#d9304f" stroke="#ffb6a0" stroke-width=".4"/>`;
	} else {
		orn += star4(50, -6, 1, `url(#${id}-pearl)`, 'fuclash-star');
		orn += `<path d="M50 112 L55 118 L50 125 L45 118Z" fill="url(#${id}-pearl)" stroke="#fff" stroke-width=".4"/>`;
	}

	const dotA = enemy ? '#ff8a9c' : '#9ec5ff';
	const dotB = enemy ? '#ffb6a0' : '#ffc9a8';
	const poly = (k, attrs) => `<polygon points="${hexPoints(k)}" ${attrs}/>`;
	const night = `<radialGradient id="${id}-n" cx=".5" cy=".38" r=".8"><stop offset="0" stop-color="${enemy ? '#4a1536' : '#262f7a'}"/><stop offset=".6" stop-color="${enemy ? '#210a20' : '#0f1440'}"/><stop offset="1" stop-color="${enemy ? '#12060f' : '#070a22'}"/></radialGradient>`;
	const sparkle = `<pattern id="${id}-s" width="14" height="11" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r=".6" fill="#fff" opacity=".6"/><circle cx="10" cy="8" r=".5" fill="${dotA}" opacity=".7"/></pattern>`;
	const common = `<linearGradient id="${id}-e" x1="0" y1="0" x2="1" y2="1">${edge}</linearGradient>
<linearGradient id="${id}-pearl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#d9e6ff"/><stop offset="1" stop-color="#ffd9ec"/></linearGradient>`;

	let defs = common;
	let body;
	if (style === 'gold') {
		defs += `<linearGradient id="${id}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0a8"/><stop offset=".35" stop-color="#d8a936"/><stop offset=".7" stop-color="#8a6416"/><stop offset="1" stop-color="#f3d56e"/></linearGradient>
<pattern id="${id}-p" width="10" height="7" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="3.5" r=".7" fill="${dotA}"/><circle cx="7.5" cy="1" r=".6" fill="${dotB}"/></pattern>`;
		body = poly(1, `fill="url(#${id}-g)"`) + poly(1, `fill="none" stroke="url(#${id}-e)" stroke-width="1.2"`) + poly(0.9, 'fill="#14100a"') + poly(0.86, 'fill="#050816"') + poly(0.86, `fill="url(#${id}-p)" opacity=".42"`) + poly(0.8, `fill="none" stroke="url(#${id}-e)" stroke-opacity=".7" stroke-width=".6"`);
	} else if (style === 'pearl') {
		const pearl = enemy ? ['#fff6f6', '#ffc9d2', '#ffe3d6', '#ffffff'] : ['#ffffff', '#d3dcff', '#f5e6ff', '#ffffff'];
		defs += `<linearGradient id="${id}-f" x1="0" y1="0" x2="1" y2="1">${pearl.map((c, i) => `<stop offset="${(i / 3).toFixed(2)}" stop-color="${c}"/>`).join('')}</linearGradient>${night}${sparkle}`;
		body = poly(1, `fill="url(#${id}-f)"`) + poly(1, `fill="none" stroke="url(#${id}-e)" stroke-width="1.5"`) + poly(0.89, `fill="url(#${id}-n)"`) + poly(0.89, `fill="url(#${id}-s)"`) + poly(0.89, 'fill="none" stroke="#fff" stroke-opacity=".7" stroke-width=".5"');
	} else if (style === 'aurora') {
		defs += `${night}${sparkle}<radialGradient id="${id}-gl" cx=".5" cy="1" r=".9"><stop offset="0" stop-color="${enemy ? '#ff6b8b' : '#9ec5ff'}" stop-opacity=".55"/><stop offset="1" stop-color="${enemy ? '#ff6b8b' : '#9ec5ff'}" stop-opacity="0"/></radialGradient>`;
		body = poly(0.97, `fill="url(#${id}-n)" fill-opacity=".9"`) + poly(0.97, `fill="url(#${id}-gl)"`) + poly(0.97, `fill="url(#${id}-s)"`) + poly(0.97, `fill="none" stroke="url(#${id}-e)" stroke-width="2.4"`) + poly(0.89, `fill="none" stroke="url(#${id}-e)" stroke-opacity=".5" stroke-width=".5"`);
	} else {
		// crystal: six facets between the outer and inner outline, each a different pastel
		const cols = enemy ? FACETS.crimson : FACETS.cool;
		defs += `${night}${sparkle}<linearGradient id="${id}-sh" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></linearGradient>`;
		const facets = HEX.map((_, i) => {
			const j = (i + 1) % 6;
			const pts = [hv(1, i), hv(1, j), hv(0.88, j), hv(0.88, i)].map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
			return `<polygon points="${pts}" fill="${cols[i]}"/><polygon points="${pts}" fill="url(#${id}-sh)" stroke="#fff" stroke-opacity=".75" stroke-width=".4"/>`;
		}).join('');
		body = facets + poly(0.88, `fill="url(#${id}-n)"`) + poly(0.88, `fill="url(#${id}-s)"`) + poly(0.88, 'fill="none" stroke="#fff" stroke-opacity=".8" stroke-width=".6"') + poly(0.82, `fill="none" stroke="url(#${id}-e)" stroke-opacity=".55" stroke-width=".5"`);
	}
	return `<svg class="fuclash-hex" viewBox="0 0 100 115.47" aria-hidden="true">
<defs>${defs}</defs>
${body}
${orn}
</svg>`;
};


export const PROJECTILES = ['arrow', 'bullet', 'thrown', 'magic'];

/**
 * Prismatic projectile artwork, drawn pointing right (+x) and centred on (0,0), viewBox -60 -20 120 40.
 * Allies fly cool light, enemies crimson; the fletching / sparkles keep the pastel prism colours.
 */
export const projectileSvg = (id, kind = 'arrow', theme = 'other', color = '#ffffff') => {
	const pal = theme === 'enemy' ? THORN : PRISM;
	const g = `<linearGradient id="${id}-g" gradientUnits="userSpaceOnUse" x1="-44" y1="0" x2="34" y2="0"><stop offset="0" stop-color="${color}" stop-opacity="0"/><stop offset=".55" stop-color="${color}"/><stop offset="1" stop-color="#fff"/></linearGradient>`;
	let body = '';
	if (kind === 'bullet') {
		body = `<rect x="-16" y="-4" width="40" height="8" rx="4" fill="url(#${id}-g)"/><rect x="-4" y="-1.8" width="26" height="3.6" rx="1.8" fill="#fff"/><circle cx="24" cy="0" r="5" fill="#fff" fill-opacity=".85"/>`;
	} else if (kind === 'thrown') {
		const star = 'M0 -17 L4.6 -4.6 L17 0 L4.6 4.6 L0 17 L-4.6 4.6 L-17 0 L-4.6 -4.6Z';
		body = `<g transform="translate(0 0)"><g class="fuclash-spin"><path d="${star}" fill="url(#${id}-g)" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><circle r="4.2" fill="#10163a" stroke="#fff" stroke-width="1"/></g></g>`;
	} else if (kind === 'magic') {
		const dots = pal.slice(0, 5).map((c, i) => `<circle cx="${(15 * Math.cos((i * 2 * Math.PI) / 5)).toFixed(2)}" cy="${(15 * Math.sin((i * 2 * Math.PI) / 5)).toFixed(2)}" r="2.6" fill="${c}"/>`).join('');
		body = `<radialGradient id="${id}-o"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="${color}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient><circle r="17" fill="url(#${id}-o)"/><g class="fuclash-spin">${dots}</g>${star4(0, 0, 0.9, '#fff')}`;
	} else {
		// arrow: shaft, head, and two fletching feathers in prism colours
		body = `<path d="M-44 0 H30" stroke="url(#${id}-g)" stroke-width="2.6" stroke-linecap="round"/><path d="M34 0 L19 -6.5 L23 0 L19 6.5Z" fill="#fff" stroke="${color}" stroke-width="1"/><path d="M-44 0 L-52 -6 L-38 -1.6Z" fill="${pal[1]}"/><path d="M-44 0 L-52 6 L-38 1.6Z" fill="${pal[2]}"/><path d="M-36 0 L-43 -5 L-31 -1.4Z" fill="${pal[0]}"/><path d="M-36 0 L-43 5 L-31 1.4Z" fill="${pal[3]}"/>`;
	}
	return `<svg class="fuclash-proj-svg" viewBox="-60 -20 120 40" overflow="visible" aria-hidden="true"><defs>${g}</defs>${body}</svg>`;
};

export class ClashOverlay {
	/** @param {{k:number}} opts k = time multiplier (1 / speed) */
	constructor({ k = 1 } = {}) {
		this.k = k;
		this.plates = [];
		this.projectiles = [];
		this.tethers = [];
		this.dead = false;
		this.root = el('div', 'fuclash-root');
		this.dim = el('div', 'fuclash-dim', this.root);
		this.streaks = el('div', 'fuclash-streaks', this.root);
		for (let i = 0; i < 4; i++) el('i', '', this.streaks).style.setProperty('--i', i);
		if (!reducedMotion()) {
			for (let i = 0; i < 14; i++) {
				const m = el('span', 'fuclash-mote', this.root);
				m.style.setProperty('--x', `${Math.random() * 100}%`);
				m.style.setProperty('--y', `${Math.random() * 100}%`);
				m.style.setProperty('--d', `${(Math.random() * 2.6 * k).toFixed(2)}s`);
				m.style.background = PRISM[i % PRISM.length];
			}
		}
		document.body.append(this.root);
		this.root.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280 * k, fill: 'forwards' });
	}

	/* ------------------------------------------------------------------ */
	/* coordinate helpers                                                  */
	/* ------------------------------------------------------------------ */

	get #view() {
		return canvas.app.canvas ?? canvas.app.view;
	}

	/** world -> screen (CSS pixels, page coordinates) */
	toScreen({ x, y }) {
		const p = canvas.stage.toGlobal(new PIXI.Point(x, y));
		const r = this.#view.getBoundingClientRect();
		const sw = canvas.app.screen.width || r.width;
		const sh = canvas.app.screen.height || r.height;
		return { x: r.left + p.x * (r.width / sw), y: r.top + p.y * (r.height / sh) };
	}

	/** CSS pixels per world unit */
	get pxPerWorld() {
		const r = this.#view.getBoundingClientRect();
		const sw = canvas.app.screen.width || r.width;
		return canvas.stage.scale.x * (r.width / sw);
	}

	get #base() {
		return canvas.grid.size * this.pxPerWorld;
	}

	/* ------------------------------------------------------------------ */
	/* plates                                                              */
	/* ------------------------------------------------------------------ */

	/**
	 * Hexagonal gold plate (pointy-top) that shows one number. Starts as "?" until roll() reveals the value.
	 * @param {{key:string, color:number, label:string, value?:number|string, tag?:string, theme?:'ally'|'enemy'|'other', world:()=>{x:number,y:number}}} o
	 * @returns the plate record; set `dx` (CSS px) to shift it sideways
	 */
	addPlate({ key, color, label, value, tag, world, theme = 'other', style = 'aurora' }) {
		const node = el('div', 'fuclash-plate', this.root);
		node.style.setProperty('--c', css(color));
		node.insertAdjacentHTML('afterbegin', hexSvg(`fuclash-hex-${++plateCount}`, theme, style));
		el('span', 'fuclash-beam', node);
		const out = el('span', 'fuclash-plate-value', node);
		out.textContent = String(value ?? '?');
		node.dataset.len = String(out.textContent.length);
		if (value == null || value === '?') node.classList.add('is-pending');
		el('span', 'fuclash-plate-label', node).textContent = label;
		if (tag) el('span', 'fuclash-plate-tag', node).textContent = tag;
		node.animate(
			[
				{ opacity: 0, transform: 'translate(-50%, -85%)' },
				{ opacity: 1, transform: 'translate(-50%, -100%)' },
			],
			{ duration: 260 * this.k, fill: 'both', easing: 'ease-out' },
		);
		const plate = { key, node, world, dx: 0 };
		this.plates.push(plate);
		this.update();
		return plate;
	}

	/**
	 * Slot-machine style roll on one plate: random numbers flicker (with a vertical light streak), then the real
	 * value pops in. Resolves once the final number is on screen.
	 */
	roll(key, finalValue, duration = 900) {
		const plate = this.plates.find((x) => x.key === key);
		if (!plate || this.dead) return Promise.resolve();
		const { node } = plate;
		const out = node.querySelector('.fuclash-plate-value');
		const show = (v) => {
			out.textContent = String(v);
			node.dataset.len = String(out.textContent.length);
		};
		const settle = () => {
			show(finalValue ?? '?');
			node.classList.remove('is-rolling', 'is-pending');
			node.animate([{ scale: 1.4 }, { scale: 1 }], { duration: 260 * this.k, easing: 'cubic-bezier(.2,1.6,.4,1)' });
			this.#twinkle(node);
		};
		const n = Number(finalValue);
		if (!Number.isFinite(n) || reducedMotion()) {
			settle();
			return Promise.resolve();
		}
		const hi = Math.max(20, Math.ceil(Math.abs(n) * 1.6));
		node.classList.remove('is-pending');
		node.classList.add('is-rolling');
		const t0 = performance.now();
		const dur = duration * this.k;
		let last = 0;
		return new Promise((resolve) => {
			const step = (now) => {
				if (this.dead) return resolve();
				try {
					if (now - t0 >= dur) {
						settle();
						return resolve();
					}
					if (now - last >= 55) {
						show(Math.floor(Math.random() * (hi + 1)));
						last = now;
					}
				} catch (err) {
					console.error('fu-clash | number roll failed', err);
					try {
						show(finalValue ?? '?');
					} catch {
						/* plate already gone */
					}
					return resolve();
				}
				requestAnimationFrame(step);
			};
			requestAnimationFrame(step);
		});
	}

	/** little four-point sparkles pop around a plate when its number settles */
	#twinkle(node) {
		if (reducedMotion()) return;
		[
			[8, 22],
			[92, 70],
			[50, -2],
		].forEach(([x, y], i) => {
			const sp = el('span', 'fuclash-twinkle', node);
			sp.style.left = `${x}%`;
			sp.style.top = `${y}%`;
			sp.style.background = PRISM[(i * 2) % PRISM.length];
			animateAndRemove(
				sp,
				[
					{ transform: 'translate(-50%,-50%) scale(0) rotate(0deg)', opacity: 1 },
					{ transform: 'translate(-50%,-50%) scale(1.5) rotate(45deg)', opacity: 1, offset: 0.4 },
					{ transform: 'translate(-50%,-50%) scale(0) rotate(90deg)', opacity: 0 },
				],
				520 * this.k,
				'ease-out',
				i * 60 * this.k,
			);
		});
	}

	/* ------------------------------------------------------------------ */
	/* projectiles (ranged attacks)                                        */
	/* ------------------------------------------------------------------ */

	/**
	 * A projectile that follows a world position. Move it by assigning `rec.pos`; point it with `rec.angle`
	 * (degrees, 0 = right) and show its light trail with `rec.trail` (0..1).
	 */
	addProjectile({ kind = 'arrow', color = 0xffffff, theme = 'other', pos, angle = 0 }) {
		const node = el('div', 'fuclash-proj', this.root);
		node.style.setProperty('--c', css(color));
		node.style.setProperty('--w', `${(this.#base * 1.35).toFixed(1)}px`);
		el('span', 'fuclash-proj-trail', node);
		node.insertAdjacentHTML('beforeend', projectileSvg(`fuclash-pj-${++plateCount}`, kind, theme, css(color)));
		const rec = { node, pos: { ...pos }, angle, trail: 0, kind, theme, color };
		this.projectiles.push(rec);
		this.update();
		node.animate([{ opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1 }], { duration: 120 * this.k, fill: 'both', easing: 'ease-out' });
		return rec;
	}

	removeProjectile(rec) {
		this.projectiles = this.projectiles.filter((x) => x !== rec);
		rec.node.remove();
	}

	/** the projectile breaks into prism shards (a parried / dodged shot) */
	shatterProjectile(rec, { power = 0.8 } = {}) {
		this.burst(rec.pos, { power, color: rec.color, theme: rec.theme });
		this.removeProjectile(rec);
	}

	/** quick cone of light at the shooter's side when a shot is released */
	muzzle(world, angle = 0, { color = 0xffffff, size = 1 } = {}) {
		const { x, y } = this.toScreen(world);
		const node = el('div', 'fuclash-muzzle', this.root);
		node.style.setProperty('--c', css(color));
		node.style.left = `${x}px`;
		node.style.top = `${y}px`;
		node.style.width = `${this.#base * 0.9 * size}px`;
		const h = this.#base * 0.42 * size;
		node.style.height = `${h}px`;
		node.style.marginTop = `${-h / 2}px`; // the rotation origin is the middle of the left edge
		return animateAndRemove(
			node,
			[
				{ transform: `rotate(${angle}deg) scaleX(.1)`, opacity: 1 },
				{ transform: `rotate(${angle}deg) scaleX(1)`, opacity: 0.9, offset: 0.35 },
				{ transform: `rotate(${angle}deg) scaleX(1.15)`, opacity: 0 },
			],
			260 * this.k,
		);
	}

	/** a single expanding ring (used as the guard flash where a shot meets the defence) */
	ring(world, { size = 1, color = 0xffffff } = {}) {
		const { x, y } = this.toScreen(world);
		const node = el('div', 'fuclash-ring', this.root);
		node.style.borderColor = css(color);
		place(node, x, y, this.#base * 1.1 * size);
		return animateAndRemove(
			node,
			[
				{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0.95 },
				{ transform: 'translate(-50%,-50%) scale(1.3)', opacity: 0 },
			],
			480 * this.k,
		);
	}

	/** mark one plate as winner / loser (group clashes: every target has its own result) */
	setResult(key, state) {
		const plate = this.plates.find((x) => x.key === key);
		if (!plate) return;
		plate.node.classList.toggle('is-winner', state === 'winner');
		plate.node.classList.toggle('is-loser', state === 'loser');
	}

	/** a thin line of light that follows two moving world positions (`from()` / `to()` return {x, y}) */
	addTether({ from, to, color = 0xffffff }) {
		const node = el('div', 'fuclash-tether', this.root);
		node.style.setProperty('--c', css(color));
		node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 * this.k, fill: 'both' });
		const rec = { node, from, to };
		this.tethers.push(rec);
		this.update();
		return rec;
	}

	removeTether(rec) {
		this.tethers = this.tethers.filter((x) => x !== rec);
		rec.node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 * this.k, fill: 'both' }).finished.then(() => rec.node.remove(), () => rec.node.remove());
	}

	setWinner(winnerKey) {
		for (const p of this.plates) {
			p.node.classList.toggle('is-winner', p.key === winnerKey);
			p.node.classList.toggle('is-loser', p.key !== winnerKey);
		}
	}

	/** call once per frame */
	update() {
		for (const p of this.plates) {
			const pt = this.toScreen(p.world());
			p.node.style.left = `${pt.x + p.dx}px`;
			p.node.style.top = `${pt.y}px`;
		}
		for (const th of this.tethers) {
			const a = this.toScreen(th.from());
			const b = this.toScreen(th.to());
			th.node.style.left = `${a.x}px`;
			th.node.style.top = `${a.y}px`;
			th.node.style.width = `${Math.hypot(b.x - a.x, b.y - a.y)}px`;
			th.node.style.transform = `rotate(${(Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI}deg)`;
		}
		for (const pj of this.projectiles) {
			const pt = this.toScreen(pj.pos);
			pj.node.style.left = `${pt.x}px`;
			pj.node.style.top = `${pt.y}px`;
			pj.node.style.transform = `rotate(${pj.angle}deg)`;
			pj.node.style.setProperty('--trail', String(pj.trail));
		}
	}

	/* ------------------------------------------------------------------ */
	/* one-shot effects                                                    */
	/* ------------------------------------------------------------------ */

	flash(power = 1) {
		const node = el('div', 'fuclash-flash', this.root);
		const a = animateAndRemove(node, [{ opacity: 0.75 * Math.min(power, 1.3) }, { opacity: 0 }], 240 * this.k);
		return a;
	}

	/** prism burst + shock ring + sparks at a world position */
	burst(world, { power = 1, color = 0xffffff, theme = 'other' } = {}) {
		const { x, y } = this.toScreen(world);
		const base = this.#base;
		const k = this.k;

		const disc = el('div', `fuclash-burst${theme === 'enemy' ? ' is-enemy' : ''}`, this.root);
		const size = base * 2.4 * power;
		place(disc, x, y, size);
		animateAndRemove(
			disc,
			[
				{ transform: 'translate(-50%,-50%) scale(.15) rotate(0deg)', opacity: 1 },
				{ transform: 'translate(-50%,-50%) scale(1) rotate(80deg)', opacity: 0 },
			],
			420 * k,
		);

		const ring = el('div', 'fuclash-ring', this.root);
		ring.style.borderColor = css(color);
		place(ring, x, y, size * 0.9);
		animateAndRemove(
			ring,
			[
				{ transform: 'translate(-50%,-50%) scale(.2)', opacity: 0.95 },
				{ transform: 'translate(-50%,-50%) scale(1.25)', opacity: 0 },
			],
			480 * k,
		);

		const palette = theme === 'enemy' ? THORN : PRISM;
		const n = Math.round(14 * power);
		for (let i = 0; i < n; i++) {
			const sh = el('span', 'fuclash-shard', this.root);
			const ang = Math.random() * Math.PI * 2;
			const dist = base * (0.5 + Math.random() * 1.1) * power;
			const w = 6 + Math.random() * 8;
			sh.style.width = `${w}px`;
			sh.style.height = `${w * (1.4 + Math.random())}px`;
			sh.style.background = palette[i % palette.length];
			sh.style.left = `${x}px`;
			sh.style.top = `${y}px`;
			const spin = (Math.random() * 2 - 1) * 540;
			animateAndRemove(
				sh,
				[
					{ transform: 'translate(-50%,-50%) rotate(0deg) scale(1)', opacity: 1 },
					{
						transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) rotate(${spin}deg) scale(.15)`,
						opacity: 0,
					},
				],
				(380 + Math.random() * 260) * k,
				'cubic-bezier(.1,.7,.3,1)',
			);
		}
		// allies scatter flower petals; enemies get no flowers
		if (theme === 'ally') {
			for (let i = 0; i < Math.round(8 * power); i++) {
				const pe = el('span', 'fuclash-petal', this.root);
				const ang = Math.random() * Math.PI * 2;
				const dist = base * (0.4 + Math.random() * 0.9) * power;
				const sz = 8 + Math.random() * 6;
				pe.style.width = pe.style.height = `${sz}px`;
				pe.style.background = FLOWER[i % FLOWER.length];
				pe.style.left = `${x}px`;
				pe.style.top = `${y}px`;
				animateAndRemove(
					pe,
					[
						{ transform: 'translate(-50%,-50%) rotate(0deg) scale(1)', opacity: 1 },
						{
							transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist + dist * 0.6}px)) rotate(${(Math.random() * 2 - 1) * 400}deg) scale(.5)`,
							opacity: 0,
						},
					],
					(700 + Math.random() * 400) * k,
					'cubic-bezier(.2,.6,.3,1)',
				);
			}
		}
	}

	/** a single diagonal slash across a world position */
	slash(world, { angle = 35, color = 0xffffff, delay = 0 } = {}) {
		const { x, y } = this.toScreen(world);
		const node = el('div', 'fuclash-slash', this.root);
		node.style.setProperty('--c', css(color));
		node.style.left = `${x}px`;
		node.style.top = `${y}px`;
		node.style.width = `${this.#base * 2.4}px`;
		return animateAndRemove(
			node,
			[
				{ transform: `translate(-50%,-50%) rotate(${angle}deg) scaleX(0)`, opacity: 1, offset: 0 },
				{ transform: `translate(-50%,-50%) rotate(${angle}deg) scaleX(1)`, opacity: 1, offset: 0.35 },
				{ transform: `translate(-50%,-50%) rotate(${angle}deg) scaleX(1.05)`, opacity: 0, offset: 1 },
			],
			360 * this.k,
			'ease-out',
			delay * this.k,
		);
	}

	/** a stab: a needle of light runs through the target along the attack line */
	thrust(from, to, { color = 0xffffff, delay = 0, offset = 0 } = {}) {
		const a = this.toScreen(from);
		const b = this.toScreen(to);
		const ang = Math.atan2(b.y - a.y, b.x - a.x);
		const px = this.#base;
		const len = Math.hypot(b.x - a.x, b.y - a.y) + px * 1.5; // runs a little past the target
		const sx = a.x - Math.cos(ang) * px * 0.9 - Math.sin(ang) * offset * px;
		const sy = a.y - Math.sin(ang) * px * 0.9 + Math.cos(ang) * offset * px;
		const deg = (ang * 180) / Math.PI;
		const node = el('div', 'fuclash-thrust', this.root);
		node.style.setProperty('--c', css(color));
		node.style.left = `${sx}px`;
		node.style.top = `${sy}px`;
		node.style.width = `${len}px`;
		return animateAndRemove(
			node,
			[
				{ transform: `rotate(${deg}deg) scaleX(0)`, opacity: 1 },
				{ transform: `rotate(${deg}deg) scaleX(1)`, opacity: 1, offset: 0.3 },
				{ transform: `rotate(${deg}deg) scaleX(1)`, opacity: 0.9, offset: 0.55 },
				{ transform: `rotate(${deg}deg) scaleX(1.03)`, opacity: 0 },
			],
			340 * this.k,
			'cubic-bezier(.2,.8,.3,1)',
			delay * this.k,
		);
	}

	/** a smash: a bar of light slams down onto the target, then a ground shockwave and cracks spread out */
	smash(world, { color = 0xffffff, delay = 0 } = {}) {
		const { x, y } = this.toScreen(world);
		const px = this.#base;
		const k = this.k;
		const bar = el('div', 'fuclash-slam', this.root);
		bar.style.setProperty('--c', css(color));
		bar.style.left = `${x}px`;
		bar.style.top = `${y}px`;
		bar.style.height = `${px * 2.3}px`;
		animateAndRemove(
			bar,
			[
				{ transform: `translate(-50%, -100%) translateY(${-px * 0.9}px) scaleY(.35)`, opacity: 0 },
				{ transform: 'translate(-50%, -100%) translateY(0) scaleY(1)', opacity: 1, offset: 0.4 },
				{ transform: 'translate(-50%, -100%) translateY(0) scaleY(1)', opacity: 0.8, offset: 0.62 },
				{ transform: 'translate(-50%, -100%) translateY(0) scaleY(1.1)', opacity: 0 },
			],
			360 * k,
			'ease-in',
			delay * k,
		);
		const hitAt = (delay + 130) * k;
		const wave = el('div', 'fuclash-shockwave', this.root);
		wave.style.borderColor = css(color);
		place(wave, x, y + px * 0.28, px * 2.2);
		animateAndRemove(
			wave,
			[
				{ transform: 'translate(-50%,-50%) scale(.15, .06)', opacity: 0 },
				{ transform: 'translate(-50%,-50%) scale(.3, .12)', opacity: 1, offset: 0.12 },
				{ transform: 'translate(-50%,-50%) scale(1.25, .45)', opacity: 0 },
			],
			520 * k,
			'ease-out',
			hitAt,
		);
		for (let i = 0; i < 7; i++) {
			const crack = el('div', 'fuclash-crack', this.root);
			const ang = -90 + (i - 3) * 22 + (Math.random() * 10 - 5);
			crack.style.left = `${x}px`;
			crack.style.top = `${y + px * 0.28}px`;
			crack.style.width = `${px * (0.55 + Math.random() * 0.5)}px`;
			animateAndRemove(
				crack,
				[
					{ transform: `rotate(${ang + 180}deg) scaleX(0)`, opacity: 1 },
					{ transform: `rotate(${ang + 180}deg) scaleX(1)`, opacity: 1, offset: 0.35 },
					{ transform: `rotate(${ang + 180}deg) scaleX(1)`, opacity: 0 },
				],
				420 * k,
				'ease-out',
				hitAt,
			);
		}
	}

	/** shake the board only (the UI stays still) */
	shake(power = 1) {
		if (reducedMotion() || !game.settings.get(MODULE_ID, 'shake')) return;
		const target = this.#view;
		if (!target?.animate) return;
		const amp = 10 * power;
		const steps = 9;
		const frames = Array.from({ length: steps }, (_, i) => {
			const decay = 1 - i / steps;
			return { transform: `translate(${(Math.random() * 2 - 1) * amp * decay}px, ${(Math.random() * 2 - 1) * amp * decay}px)` };
		});
		frames.push({ transform: 'translate(0,0)' });
		target.animate(frames, { duration: 320 * this.k, easing: 'linear' });
	}

	/** fade the whole overlay away */
	async destroy() {
		this.dead = true;
		const done = this.root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260 * this.k, fill: 'forwards' }).finished;
		try {
			await done;
		} catch {
			/* animation cancelled */
		}
		this.root.remove();
	}

	/** immediate removal (error / abort path) */
	kill() {
		this.dead = true;
		this.root.remove();
	}
}

function place(node, x, y, size) {
	node.style.left = `${x}px`;
	node.style.top = `${y}px`;
	node.style.width = node.style.height = `${size}px`;
}

function animateAndRemove(node, keyframes, duration, easing = 'ease-out', delay = 0) {
	const anim = node.animate(keyframes, { duration, easing, delay, fill: 'both' });
	const done = anim.finished.then(
		() => node.remove(),
		() => node.remove(),
	);
	return done;
}
