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

/**
 * Pointy-top hexagon plate: gold frame + black interior with a faint dot-matrix (like the reference art), dressed
 * in Prismatic Reflections: allies get a compass star, flowers and leaves; enemies get crimson thorn shards and no
 * flowers; everyone else gets the star and a prism crystal.
 * @param {string} id unique id prefix for the gradients
 * @param {'ally'|'enemy'|'other'} theme
 */
const hexSvg = (id, theme = 'other') => {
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
	return `<svg class="fuclash-hex" viewBox="0 0 100 115.47" aria-hidden="true">
<defs>
<linearGradient id="${id}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0a8"/><stop offset=".35" stop-color="#d8a936"/><stop offset=".7" stop-color="#8a6416"/><stop offset="1" stop-color="#f3d56e"/></linearGradient>
<linearGradient id="${id}-e" x1="0" y1="0" x2="1" y2="1">${edge}</linearGradient>
<linearGradient id="${id}-pearl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#d9e6ff"/><stop offset="1" stop-color="#ffd9ec"/></linearGradient>
<pattern id="${id}-p" width="10" height="7" patternUnits="userSpaceOnUse"><circle cx="2.5" cy="3.5" r=".7" fill="${dotA}"/><circle cx="7.5" cy="1" r=".6" fill="${dotB}"/></pattern>
</defs>
<polygon points="${hexPoints(1)}" fill="url(#${id}-g)"/>
<polygon points="${hexPoints(1)}" fill="none" stroke="url(#${id}-e)" stroke-width="1.2"/>
<polygon points="${hexPoints(0.9)}" fill="#14100a"/>
<polygon points="${hexPoints(0.86)}" fill="#050816"/>
<polygon points="${hexPoints(0.86)}" fill="url(#${id}-p)" opacity=".42"/>
<polygon points="${hexPoints(0.8)}" fill="none" stroke="url(#${id}-e)" stroke-opacity=".7" stroke-width=".6"/>
${orn}
</svg>`;
};

export class ClashOverlay {
	/** @param {{k:number}} opts k = time multiplier (1 / speed) */
	constructor({ k = 1 } = {}) {
		this.k = k;
		this.plates = [];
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
	addPlate({ key, color, label, value, tag, world, theme = 'other' }) {
		const node = el('div', 'fuclash-plate', this.root);
		node.style.setProperty('--c', css(color));
		node.insertAdjacentHTML('afterbegin', hexSvg(`fuclash-hex-${++plateCount}`, theme));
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
				if (now - t0 >= dur) {
					settle();
					return resolve();
				}
				if (now - last >= 55) {
					show(Math.floor(Math.random() * (hi + 1)));
					last = now;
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
