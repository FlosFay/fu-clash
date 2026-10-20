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

export class ClashOverlay {
	/** @param {{k:number}} opts k = time multiplier (1 / speed) */
	constructor({ k = 1 } = {}) {
		this.k = k;
		this.plates = [];
		this.root = el('div', 'fuclash-root');
		this.dim = el('div', 'fuclash-dim', this.root);
		this.streaks = el('div', 'fuclash-streaks', this.root);
		for (let i = 0; i < 4; i++) el('i', '', this.streaks).style.setProperty('--i', i);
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
	 * @param {{key:string, color:number, label:string, value:number|string, tag?:string, world:()=>{x:number,y:number}}} o
	 */
	addPlate({ key, color, label, value, tag, world }) {
		const node = el('div', 'fuclash-plate', this.root);
		node.style.setProperty('--c', css(color));
		el('span', 'fuclash-plate-label', node).textContent = label;
		el('span', 'fuclash-plate-value', node).textContent = String(value ?? '?');
		if (tag) el('span', 'fuclash-plate-tag', node).textContent = tag;
		node.animate(
			[
				{ opacity: 0, transform: 'translate(-50%, -85%)' },
				{ opacity: 1, transform: 'translate(-50%, -100%)' },
			],
			{ duration: 260 * this.k, fill: 'both', easing: 'ease-out' },
		);
		this.plates.push({ key, node, world });
		this.update();
		return node;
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
			p.node.style.left = `${pt.x}px`;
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
	burst(world, { power = 1, color = 0xffffff } = {}) {
		const { x, y } = this.toScreen(world);
		const base = this.#base;
		const k = this.k;

		const disc = el('div', 'fuclash-burst', this.root);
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

		const n = Math.round(14 * power);
		for (let i = 0; i < n; i++) {
			const s = el('span', 'fuclash-spark', this.root);
			const ang = Math.random() * Math.PI * 2;
			const dist = base * (0.5 + Math.random() * 1.1) * power;
			const sz = 4 + Math.random() * 6;
			s.style.width = s.style.height = `${sz}px`;
			s.style.background = i % 3 === 0 ? css(color) : '#fff';
			s.style.left = `${x}px`;
			s.style.top = `${y}px`;
			animateAndRemove(
				s,
				[
					{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
					{
						transform: `translate(calc(-50% + ${Math.cos(ang) * dist}px), calc(-50% + ${Math.sin(ang) * dist}px)) scale(.1)`,
						opacity: 0,
					},
				],
				(380 + Math.random() * 260) * k,
				'cubic-bezier(.1,.7,.3,1)',
			);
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
