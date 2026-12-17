import { Ease, mix, planClash, ricochet, seededRandom } from './math.mjs';
import { ClashOverlay } from './overlay.mjs';

const MODULE_ID = 'fu-clash';
const setting = (key) => game.settings.get(MODULE_ID, key);

/** Prismatic Reflections: allies are cool light, enemies crimson, everyone else soft violet */
/** above this many targets a group clash only plays the plates (no proxies / camera move) */
const MAX_GROUP = 6;

const COLORS = { ally: 0x9ec5ff, enemy: 0xff6b8b, other: 0xd6c2ff };
const sideTheme = (token) => {
	const d = token.document?.disposition;
	return d > 0 ? 'ally' : d < 0 ? 'enemy' : 'other';
};
const sideColor = (token) => COLORS[sideTheme(token)];

/**
 * Plays one clash on the current client. Everything here is purely visual: token documents are never touched.
 * The real tokens are only hidden while two proxy sprites do the dash / shove / return.
 */
export class ClashRunner {
	static #chain = Promise.resolve();
	static #warned = new Set();

	/** Clashes are queued so two attacks in quick succession do not overlap */
	static enqueue(payload) {
		ClashRunner.#chain = ClashRunner.#chain
			.then(() => new ClashRunner(payload).run())
			.catch((err) => console.error(`${MODULE_ID} |`, err));
		return ClashRunner.#chain;
	}

	constructor(payload) {
		this.p = payload;
		this.k = 1 / Math.min(Math.max(Number(setting('speed')) || 1, 0.25), 4);
		this.aborted = false;
		this.ghosts = new Set();
	}

	/**
	 * Plays the clash and always comes back: whatever goes wrong (an exception, a camera pan or animation that never
	 * finishes) the fighters are un-hidden, the overlay is removed and the queue moves on to the next clash.
	 */
	async run() {
		const job = this.play().catch((err) => console.error(`${MODULE_ID} |`, err));
		const forced = new Promise((res) => (this.forceStop = res));
		await Promise.race([job, forced]);
		await this.#finish();
	}

	abort() {
		this.aborted = true;
		// if play() does not wind down by itself shortly after an abort, stop waiting for it
		setTimeout(() => this.forceStop?.(), 1500);
	}

	/** release everything that was taken; safe to call more than once */
	async #finish() {
		if (this.finished) return;
		this.finished = true;
		clearTimeout(this.watchdog);
		if (this.onTeardown != null) Hooks.off('canvasTearDown', this.onTeardown);
		cancelAnimationFrame(this.raf);
		await this.#cleanup(...(this.tokens ?? []));
	}

	/** camera pan that can never hang: gives up shortly after it should have ended */
	async #pan(opts) {
		let timer;
		const limit = new Promise((res) => (timer = setTimeout(res, (opts.duration ?? 0) + 1500)));
		try {
			await Promise.race([Promise.resolve(canvas.animatePan(opts)).catch(() => {}), limit]);
		} finally {
			clearTimeout(timer);
		}
	}

	wait(ms) {
		return new Promise((res) => setTimeout(res, ms * this.k));
	}

	tween(ms, onUpdate, ease = Ease.linear) {
		return new Promise((resolve) => {
			const dur = Math.max(1, ms * this.k);
			const t0 = performance.now();
			const step = (now) => {
				if (this.aborted) return resolve();
				const t = Math.min(1, (now - t0) / dur);
				try {
					onUpdate(ease(t), t);
				} catch (err) {
					// an error inside an animation step must not leave the clash hanging
					console.error(`${MODULE_ID} | animation step failed, stopping the clash`, err);
					this.aborted = true;
					return resolve();
				}
				if (t < 1) requestAnimationFrame(step);
				else resolve();
			};
			requestAnimationFrame(step);
		});
	}

	/* ------------------------------------------------------------------ */

	#makeSide(id, token) {
		const mesh = token.mesh;
		const sprite = new PIXI.Sprite(mesh.texture);
		sprite.anchor.set(mesh.anchor?.x ?? 0.5, mesh.anchor?.y ?? 0.5);
		sprite.width = Math.abs(mesh.width);
		sprite.height = Math.abs(mesh.height);
		if (mesh.scale.x < 0) sprite.scale.x *= -1;
		sprite.position.set(mesh.position.x, mesh.position.y);
		sprite.rotation = mesh.rotation ?? 0;
		const c = token.center;
		return {
			id,
			token,
			sprite,
			base: { x: sprite.position.x, y: sprite.position.y },
			rot0: sprite.rotation,
			center0: { x: c.x, y: c.y },
			pos: { x: c.x, y: c.y },
			size: Math.max(Math.abs(mesh.width), Math.abs(mesh.height)),
			color: sideColor(token),
			theme: sideTheme(token),
		};
	}

	#place(s, x, y) {
		s.pos = { x, y };
		s.sprite.position.set(s.base.x + (x - s.center0.x), s.base.y + (y - s.center0.y));
	}

	#moveTo(s, from, to, t) {
		this.#place(s, mix(from.x, to.x, t), mix(from.y, to.y, t));
	}

	#ghost(s) {
		const g = new PIXI.Sprite(s.sprite.texture);
		g.anchor.copyFrom(s.sprite.anchor);
		g.scale.copyFrom(s.sprite.scale);
		g.position.copyFrom(s.sprite.position);
		g.rotation = s.sprite.rotation;
		g.tint = s.color;
		g.alpha = 0.4;
		this.layer.addChildAt(g, 0);
		this.ghosts.add(g);
		const t0 = performance.now();
		const dur = 260 * this.k;
		const fade = (now) => {
			if (g.destroyed) return;
			const t = Math.min(1, (now - t0) / dur);
			g.alpha = 0.4 * (1 - t);
			if (t < 1) return requestAnimationFrame(fade);
			this.layer.removeChild(g);
			g.destroy();
			this.ghosts.delete(g);
		};
		requestAnimationFrame(fade);
	}

	async #zoomTo(mid) {
		if (!setting('zoom') || typeof canvas.animatePan !== 'function') return;
		const st = canvas.stage;
		this.view = { x: st.pivot.x, y: st.pivot.y, scale: st.scale.x };
		const scale = Math.min(this.view.scale * 1.3, Math.max(this.view.scale, 2));
		try {
			await this.#pan({ x: mid.x, y: mid.y, scale, duration: 350 * this.k });
		} catch (err) {
			console.warn(`${MODULE_ID} | camera zoom failed`, err);
		}
	}

	/* ------------------------------------------------------------------ */

	async play() {
		const { p } = this;
		if (p.targets) return this.#playGroup();
		if (!canvas?.ready || !canvas.scene) return;

		const [aDoc, dDoc] = await Promise.all([fromUuid(p.attacker), fromUuid(p.defender)]);
		const A = aDoc?.object;
		const D = dDoc?.object;
		if (!A?.mesh || !D?.mesh || aDoc.parent?.id !== canvas.scene.id) return;
		if (!A.visible || !D.visible) return; // not visible to this player (fog / hidden token)
		if (!game.user.isGM && (aDoc.hidden || dDoc.hidden)) return;

		const hit = p.outcome === 'hit';
		const grid = canvas.grid.size;
		const sA = this.#makeSide('A', A);
		const sD = this.#makeSide('D', D);
		const plan = planClash({ cA: sA.center0, cD: sD.center0, sizeA: sA.size, sizeD: sD.size, grid, hit });
		const W = hit ? sA : sD;
		const L = hit ? sD : sA;
		const power = p.critical ? 1.8 : 1;

		this.layer = new PIXI.Container();
		this.layer.sortableChildren = true;
		W.sprite.zIndex = 2;
		L.sprite.zIndex = 1;
		this.layer.addChild(sA.sprite, sD.sprite);
		canvas.stage.addChild(this.layer);

		this.overlay = new ClashOverlay({ k: this.k });
		this.view = null;

		this.tokens = [A, D];
		this.onTeardown = Hooks.on('canvasTearDown', () => this.abort());
		this.watchdog = setTimeout(() => {
			console.warn(`${MODULE_ID} | clash took too long, stopping it`);
			this.abort();
		}, 25000);

		// keep the real meshes hidden even if something refreshes the token while we play,
		// and keep the DOM plates glued to their sprites
		const frame = () => {
			try {
				if (A.mesh && !A.mesh.destroyed) A.mesh.renderable = false;
				if (D.mesh && !D.mesh.destroyed) D.mesh.renderable = false;
				this.overlay?.update();
			} catch (err) {
				console.warn(`${MODULE_ID} | frame update failed`, err);
			}
			this.raf = requestAnimationFrame(frame);
		};
		frame();

		try {
			// both plates start as "?" and only reveal their numbers when the fighters lock together
			const plateA = this.overlay.addPlate({
				key: 'A',
				color: sA.color,
				label: p.checkType === 'magic' ? 'MAG' : 'ACC',
				value: '?',
				theme: sA.theme,
				style: setting('plateStyle'),
				tag: p.critical ? game.i18n.localize('FU_CLASH.Critical') : p.fumble ? game.i18n.localize('FU_CLASH.Fumble') : '',
				world: () => ({ x: sA.pos.x, y: sA.pos.y - sA.size / 2 - 6 }),
			});
			const plateD = this.overlay.addPlate({
				key: 'D',
				color: sD.color,
				label: p.defKey === 'mdef' ? 'M.DEF' : 'DEF',
				value: '?',
				theme: sD.theme,
				style: setting('plateStyle'),
				world: () => ({ x: sD.pos.x, y: sD.pos.y - sD.size / 2 - 6 }),
			});
			if (p.ranged) {
				await this.#playRanged({ sA, sD, plan, plateA, plateD, hit, W, L, power });
				return;
			}
			// while they run into each other the plates slide apart so both stay readable side by side
			const spread = 48 * (plan.u.x >= 0 ? 1 : -1);

			await Promise.all([this.#zoomTo(plan.mid), this.wait(320)]);

			// 1) wind-up: both step back
			await this.tween(
				220,
				(t) => {
					this.#moveTo(sA, sA.center0, plan.windA, t);
					this.#moveTo(sD, sD.center0, plan.windD, t);
				},
				Ease.outCubic,
			);

			// 2) dash into each other, leaving a short afterimage trail
			let n = 0;
			await this.tween(
				240,
				(t) => {
					this.#moveTo(sA, plan.windA, plan.contactA, t);
					this.#moveTo(sD, plan.windD, plan.contactD, t);
					plateA.dx = -spread * t;
					plateD.dx = spread * t;
					if (n++ % 3 === 0) {
						this.#ghost(sA);
						this.#ghost(sD);
					}
				},
				Ease.inCubic,
			);
			if (this.aborted) return;

			// 3) collision: the two lock together and tremble while the numbers roll
			const spot = { x: (plan.contactA.x + plan.contactD.x) / 2, y: (plan.contactA.y + plan.contactD.y) / 2 };
			this.overlay.burst(spot, { power: 0.5, color: 0xffffff });
			this.overlay.shake(0.45);
			const rollMs = p.critical ? 1100 : 900;
			const tremble = canvas.grid.size * 0.025;
			const lockMs = rollMs + 300;
			await Promise.all([
				this.overlay.roll('A', p.atkValue, rollMs), // the attacker's number settles first,
				this.overlay.roll('D', p.defValue, rollMs + 250), // then the defender's
				this.tween(lockMs, (t) => {
					const j = tremble * (1 - t * 0.6);
					this.#place(sA, plan.contactA.x + (Math.random() * 2 - 1) * j, plan.contactA.y + (Math.random() * 2 - 1) * j);
					this.#place(sD, plan.contactD.x + (Math.random() * 2 - 1) * j, plan.contactD.y + (Math.random() * 2 - 1) * j);
				}),
			]);
			this.#place(sA, plan.contactA.x, plan.contactA.y);
			this.#place(sD, plan.contactD.x, plan.contactD.y);
			if (this.aborted) return;

			// 4) numbers settled: reveal the winner with the big impact
			this.overlay.flash(power);
			this.overlay.burst(spot, { power, color: W.color, theme: W.theme });
			this.overlay.shake(power);
			this.overlay.setWinner(W.id);
			L.sprite.tint = 0xffc8d4;
			setTimeout(() => !L.sprite.destroyed && (L.sprite.tint = 0xffffff), 140 * this.k);
			await this.wait(p.critical ? 170 : 110); // hit-stop

			// 4) the winner shoves the loser back to the loser's original spot
			const tilt = (plan.dirW.x >= 0 ? 1 : -1) * 0.24;
			await Promise.all([
				this.tween(
					430,
					(t) => {
						this.#moveTo(L, plan.contactLoser, plan.loserOrigin, t);
						L.sprite.rotation = L.rot0 + tilt * (1 - t);
					},
					Ease.outCubic,
				),
				this.tween(480, (t) => this.#moveTo(W, plan.contactWinner, plan.winnerFinal, t), Ease.outQuart),
			]);
			L.sprite.rotation = L.rot0;
			if (this.aborted) return;

			// 5) the winner's attack animation
			await this.#strike(plan, W, L, hit);

			// 6) winner goes home
			await this.tween(320, (t) => this.#moveTo(W, plan.winnerFinal, plan.winnerOrigin, t), Ease.inOutCubic);
		} finally {
			await this.#finish();
		}
	}

	/**
	 * Ranged attacks (bow, firearm, thrown, magic): nobody rushes in. The attacker draws back and looses a
	 * projectile that stops where it meets the defence; the numbers roll there. Hit: it carries on into the
	 * defender, who is knocked back. Miss: the defender deflects it and it ricochets away.
	 */
	async #playRanged({ sA, sD, plan, plateA, plateD, hit, W, L, power }) {
		const grid = canvas.grid.size;
		const u = plan.u; // unit vector attacker -> defender
		const angle = (Math.atan2(u.y, u.x) * 180) / Math.PI;
		const kind = this.p.projectile ?? 'arrow';
		const A0 = sA.center0;
		const D0 = sD.center0;
		const along = (o, d) => ({ x: o.x + u.x * d, y: o.y + u.y * d });
		const spawn = along(A0, sA.size * 0.55);
		const front = along(D0, -sD.size * 0.3);
		const hold = { x: (spawn.x + front.x) / 2, y: (spawn.y + front.y) / 2 };
		const side = u.x >= 0 ? 1 : -1;

		// plates stay above their owners; when the two are close they slide apart so both numbers stay readable
		const gap = Math.max(0, 110 - Math.hypot(D0.x - A0.x, D0.y - A0.y) * this.overlay.pxPerWorld) / 2;

		await Promise.all([this.#zoomTo(hold), this.wait(320)]);
		if (this.aborted) return;

		// 1) draw back
		const drawn = along(A0, -grid * 0.14);
		await this.tween(
			260,
			(t) => {
				this.#moveTo(sA, A0, drawn, t);
				plateA.dx = -side * gap * t;
				plateD.dx = side * gap * t;
			},
			Ease.outCubic,
		);

		// 2) release: the shooter snaps forward, the projectile flies to the point where it meets the defence
		const proj = this.overlay.addProjectile({ kind, color: sA.color, theme: sA.theme, pos: spawn, angle });
		proj.trail = 1;
		if (kind !== 'magic') this.overlay.muzzle(spawn, angle, { color: sA.color, size: kind === 'bullet' ? 1.15 : 0.6 });
		await Promise.all([
			this.tween(150, (t) => this.#moveTo(sA, drawn, A0, t), Ease.outCubic),
			this.tween(
				300,
				(t) => {
					proj.pos = { x: mix(spawn.x, hold.x, t), y: mix(spawn.y, hold.y, t) };
				},
				Ease.outQuart,
			),
		]);
		if (this.aborted) return;

		// 3) the shot hangs where it meets the defence while the numbers roll
		this.overlay.burst(hold, { power: 0.5, color: 0xffffff });
		this.overlay.shake(0.4);
		this.overlay.ring(hold, { color: sD.color });
		proj.trail = 0.25;
		const rollMs = this.p.critical ? 1100 : 900;
		const tremble = grid * 0.03;
		const lockMs = rollMs + 300;
		const ringTimer = setTimeout(() => !this.aborted && this.overlay?.ring(hold, { color: sD.color, size: 1.3 }), 450 * this.k);
		await Promise.all([
			this.overlay.roll('A', this.p.atkValue, rollMs),
			this.overlay.roll('D', this.p.defValue, rollMs + 250),
			this.tween(lockMs, (t) => {
				const j = tremble * (1 - t * 0.5);
				proj.pos = { x: hold.x + (Math.random() * 2 - 1) * j, y: hold.y + (Math.random() * 2 - 1) * j };
				this.#place(sD, D0.x + u.x * j * 0.5, D0.y + u.y * j * 0.5);
			}),
		]);
		clearTimeout(ringTimer);
		proj.pos = { ...hold };
		this.#place(sD, D0.x, D0.y);
		if (this.aborted) return;

		// 4) numbers settled: reveal the winner
		this.overlay.flash(power);
		this.overlay.burst(hold, { power, color: W.color, theme: W.theme });
		this.overlay.shake(power);
		this.overlay.setWinner(W.id);
		await this.wait(this.p.critical ? 170 : 110); // hit-stop

		if (hit) {
			// 5a) the shot breaks through and drives into the defender
			proj.trail = 1;
			await this.tween(
				150,
				(t) => {
					proj.pos = { x: mix(hold.x, front.x, t), y: mix(hold.y, front.y, t) };
				},
				Ease.inCubic,
			);
			this.overlay.removeProjectile(proj);
			if (this.aborted) return;
			const away = along(D0, grid * 0.3);
			const tilt = side * 0.24;
			const knockback = (async () => {
				await this.tween(
					150,
					(t) => {
						this.#moveTo(sD, D0, away, t);
						sD.sprite.rotation = sD.rot0 + tilt * t;
					},
					Ease.outCubic,
				);
				await this.tween(
					320,
					(t) => {
						this.#moveTo(sD, away, D0, t);
						sD.sprite.rotation = sD.rot0 + tilt * (1 - t);
					},
					Ease.inOutCubic,
				);
				sD.sprite.rotation = sD.rot0;
			})();
			await Promise.all([this.#strike(plan, W, L, true, true), knockback]);
		} else {
			// 5b) the shot keeps flying at the defender, who deflects it: a parry flash at the contact point and the
			// projectile ricochets away, spinning, then breaks into shards
			proj.trail = 1;
			await this.tween(
				150,
				(t) => {
					proj.pos = { x: mix(hold.x, front.x, t), y: mix(hold.y, front.y, t) };
				},
				Ease.inCubic,
			);
			if (this.aborted) return;
			this.overlay.ring(front, { size: 1.15, color: sD.color });
			this.overlay.burst(front, { power: 0.55, color: sD.color, theme: sD.theme });
			this.overlay.slash(front, { angle: side > 0 ? -55 : 55, color: sD.color });
			this.overlay.flash(0.35);
			this.overlay.shake(0.45);

			// ricochet: a random direction back-and-away from the defender (seeded, so every client sees the same one)
			const { dir: v, dist } = ricochet(u, seededRandom(this.p.seed));
			const away = { x: front.x + v.x * grid * dist, y: front.y + v.y * grid * dist };
			proj.angle = (Math.atan2(v.y, v.x) * 180) / Math.PI;

			// the defender swats forward and settles back
			const swat = (async () => {
				await this.tween(
					90,
					(t) => {
						this.#moveTo(sD, D0, along(D0, -grid * 0.12), t);
						sD.sprite.rotation = sD.rot0 - side * 0.2 * t;
					},
					Ease.outCubic,
				);
				await this.tween(
					260,
					(t) => {
						this.#moveTo(sD, along(D0, -grid * 0.12), D0, t);
						sD.sprite.rotation = sD.rot0 - side * 0.2 * (1 - t);
					},
					Ease.inOutCubic,
				);
				sD.sprite.rotation = sD.rot0;
			})();
			await Promise.all([
				this.tween(
					420,
					(t) => {
						proj.pos = { x: mix(front.x, away.x, t), y: mix(front.y, away.y, t) };
						proj.trail = 1 - t * 0.6;
					},
					Ease.outCubic,
				),
				swat,
			]);
			if (this.aborted) return;
			this.overlay.shatterProjectile(proj, { power: 0.7 });
		}
		await this.wait(150);
	}

	async #strike(plan, W, L, hit, ranged = false) {
		const style = ranged ? 'ranged' : hit ? this.p.meleeStyle ?? 'slash' : 'slash';
		const ctx = {
			ranged,
			projectile: ranged ? this.p.projectile : undefined,
			/** how a melee strike looks: 'slash' | 'stab' | 'smash' (the winner's own weapon is unknown on a Miss, so that is a slash) */
			style: ranged ? undefined : style,
			outcome: this.p.outcome,
			hit,
			critical: !!this.p.critical,
			fumble: !!this.p.fumble,
			attacker: hit ? W.token : L.token,
			defender: hit ? L.token : W.token,
			winner: W.token,
			loser: L.token,
			/** set true if your own animation (Sequencer, Automated Animations, ...) handles the strike */
			handled: false,
			/** push a Promise here so the module waits for your animation before sending the winner home */
			promises: [],
		};
		Hooks.callAll('fu-clash.attackAnimation', ctx);
		if (ctx.handled) {
			await Promise.race([Promise.allSettled(ctx.promises), new Promise((res) => setTimeout(res, 8000))]);
			return;
		}

		// built-in strike: a lunge that depends on the weapon style, then the hit on the loser. The effect itself is a
		// JB2A (Sequencer) effect when one is configured and usable, otherwise the built-in prism slash / stab / smash.
		const dir = plan.dirW;
		const grid = canvas.grid.size;
		const from = { ...W.pos };
		const reach = { slash: 0.18, stab: 0.34, smash: 0.22 }[style] ?? 0.18;
		const lunge = { x: from.x + dir.x * grid * reach, y: from.y + dir.y * grid * reach };
		if (!ranged) {
			if (style === 'stab') {
				// pull back, then thrust
				const pull = { x: from.x - dir.x * grid * 0.07, y: from.y - dir.y * grid * 0.07 };
				await this.tween(110, (t) => this.#moveTo(W, from, pull, t), Ease.outCubic);
				await this.tween(70, (t) => this.#moveTo(W, pull, lunge, t), Ease.inCubic);
			} else if (style === 'smash') {
				// heave back, then slam
				const heave = { x: from.x - dir.x * grid * 0.1, y: from.y - dir.y * grid * 0.1 };
				await this.tween(170, (t) => this.#moveTo(W, from, heave, t), Ease.outCubic);
				await this.tween(80, (t) => this.#moveTo(W, heave, lunge, t), Ease.inCubic);
			} else {
				await this.tween(90, (t) => this.#moveTo(W, from, lunge, t), Ease.outCubic);
			}
		}
		const fx = this.#sequencerStrike(W, L, style);
		await this.#impact(style, W, L, dir, fx);
		if (!ranged) await this.tween(230, (t) => this.#moveTo(W, lunge, from, t), Ease.inOutCubic);
		if (fx) await Promise.race([fx, new Promise((res) => setTimeout(res, 6000))]);
		await this.wait(120);
	}

	/**
	 * The moment a strike lands on `L`: the style's built-in effect (unless a Sequencer effect `fx` is playing),
	 * the burst, the board shake and the hit tint. `shakeScale` lets group clashes tone the shake down.
	 */
	async #impact(style, W, L, dir, fx, shakeScale = 1) {
		if (!fx) {
			if (style === 'stab') {
				this.overlay.thrust(W.pos, L.pos, { color: W.color });
				if (this.p.critical) this.overlay.thrust(W.pos, L.pos, { color: W.color, delay: 110, offset: 0.22 });
			} else if (style === 'smash') {
				this.overlay.smash(L.pos, { color: W.color });
				if (this.p.critical) this.overlay.smash(L.pos, { color: W.color, delay: 240 });
			} else {
				const angle = dir.x >= 0 ? 35 : -35;
				this.overlay.slash(L.pos, { angle, color: W.color });
				if (this.p.critical) this.overlay.slash(L.pos, { angle: -angle, color: W.color, delay: 90 });
			}
		}
		if (style === 'smash' && !fx) await this.wait(130);
		this.overlay.burst(L.pos, { power: fx ? 0.35 : style === 'smash' ? 0.9 : style === 'stab' ? 0.45 : 0.6, color: W.color, theme: W.theme });
		if (style === 'smash') this.overlay.flash(0.4 * shakeScale);
		this.overlay.shake((style === 'smash' ? 1 : style === 'stab' ? 0.4 : 0.5) * shakeScale);
		L.sprite.tint = 0xffc8d4;
		setTimeout(() => !L.sprite.destroyed && (L.sprite.tint = 0xffffff), 130 * this.k);
	}

	/**
	 * Plays the configured JB2A / Sequencer effect at the proxy positions (the real tokens are still at their
	 * origins while the clash plays). Returns a Promise, or null when it cannot be used, so the caller falls back
	 * to the built-in slash.
	 */
	#sequencerStrike(W, L, style = 'slash') {
		try {
			if (!setting('useSequencer')) return null;
			const own = style === 'stab' ? setting('strikeEffectStab') : style === 'smash' ? setting('strikeEffectSmash') : '';
			const path = String(own || setting('strikeEffect') || '').trim();
			const S = globalThis.Sequencer;
			if (!path || !S || typeof globalThis.Sequence !== 'function') return null;
			const db = S.Database;
			if (typeof db?.entryExists === 'function' && !db.entryExists(path)) {
				if (game.user.isGM && !ClashRunner.#warned.has(path)) {
					ClashRunner.#warned.add(path);
					ui.notifications?.warn(game.i18n.format('FU_CLASH.Sequencer.UnknownPath', { path }));
				}
				return null;
			}
			const seq = new Sequence();
			const fx = seq.effect().file(path);
			if (setting('strikeMode') === 'stretch') fx.atLocation({ ...W.pos }).stretchTo({ ...L.pos });
			else fx.atLocation({ ...L.pos });
			return Promise.resolve(seq.play()).catch((err) => console.warn(`${MODULE_ID} | Sequencer effect failed`, err));
		} catch (err) {
			console.warn(`${MODULE_ID} | Sequencer effect failed`, err);
			return null;
		}
	}

	/** zoom (or zoom out) so that every fighter and the plates above them fit on screen */
	async #frame(sides) {
		if (!setting('zoom') || typeof canvas.animatePan !== 'function') return;
		const st = canvas.stage;
		this.view = { x: st.pivot.x, y: st.pivot.y, scale: st.scale.x };
		const grid = canvas.grid.size;
		let x0 = Infinity;
		let y0 = Infinity;
		let x1 = -Infinity;
		let y1 = -Infinity;
		for (const s of sides) {
			const r = s.size / 2 + grid * 0.5;
			x0 = Math.min(x0, s.center0.x - r);
			x1 = Math.max(x1, s.center0.x + r);
			y0 = Math.min(y0, s.center0.y - r - grid * 1.1); // room for the plates
			y1 = Math.max(y1, s.center0.y + r);
		}
		const fit = Math.min(window.innerWidth / (x1 - x0), window.innerHeight / (y1 - y0)) * 0.9;
		const scale = Math.max(0.1, Math.min(this.view.scale * 1.3, Math.max(this.view.scale, 2), fit));
		try {
			await this.#pan({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, scale, duration: 350 * this.k });
		} catch (err) {
			console.warn(`${MODULE_ID} | camera zoom failed`, err);
		}
	}

	/**
	 * One attack on several targets. The attacker has a single plate, every target has its own; all numbers roll
	 * at the same time and are revealed one after another. Hits take the strike (and are knocked back), misses
	 * deflect it. Melee: the attacker steps toward the group and a line of light links it to each target. Ranged:
	 * one projectile flies to each target. More than MAX_GROUP targets: only the plates play (no proxies, no camera).
	 */
	async #playGroup() {
		const { p } = this;
		if (!canvas?.ready || !canvas.scene) return;
		const aDoc = await fromUuid(p.attacker);
		const A = aDoc?.object;
		if (!A?.mesh || aDoc.parent?.id !== canvas.scene.id || !A.visible) return;
		if (!game.user.isGM && aDoc.hidden) return;

		const found = [];
		for (const t of p.targets ?? []) {
			const doc = await fromUuid(t.uuid);
			const tok = doc?.object;
			if (!tok?.mesh || doc.parent?.id !== canvas.scene.id || !tok.visible) continue;
			if (!game.user.isGM && doc.hidden) continue;
			found.push({ ...t, token: tok });
		}
		if (!found.length) return;

		const lite = found.length > MAX_GROUP;
		const grid = canvas.grid.size;
		const power = p.critical ? 1.8 : 1;
		const style = p.ranged ? 'ranged' : p.meleeStyle ?? 'slash';
		const sA = lite ? this.#liteSide('A', A) : this.#makeSide('A', A);
		const sTs = found.map((t, i) => Object.assign(lite ? this.#liteSide(`D${i}`, t.token) : this.#makeSide(`D${i}`, t.token), { hit: t.outcome === 'hit', defValue: t.defValue, defKey: t.defKey }));

		this.layer = new PIXI.Container();
		this.layer.sortableChildren = true;
		if (!lite) {
			sA.sprite.zIndex = 2;
			this.layer.addChild(sA.sprite, ...sTs.map((s) => s.sprite));
			canvas.stage.addChild(this.layer);
		}
		this.overlay = new ClashOverlay({ k: this.k });
		this.view = null;

		const tokens = [A, ...found.map((t) => t.token)];
		this.tokens = tokens;
		this.onTeardown = Hooks.on('canvasTearDown', () => this.abort());
		this.watchdog = setTimeout(() => {
			console.warn(`${MODULE_ID} | group clash took too long, stopping it`);
			this.abort();
		}, 30000);
		const frame = () => {
			try {
				if (!lite) for (const t of tokens) if (t.mesh && !t.mesh.destroyed) t.mesh.renderable = false;
				this.overlay?.update();
			} catch (err) {
				console.warn(`${MODULE_ID} | frame update failed`, err);
			}
			this.raf = requestAnimationFrame(frame);
		};
		frame();

		try {
			// geometry: direction attacker -> every target, and toward the middle of the group
			const A0 = sA.center0;
			const unit = (a, b) => {
				const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
				return { x: (b.x - a.x) / d, y: (b.y - a.y) / d, d };
			};
			const centroid = { x: sTs.reduce((n, s) => n + s.center0.x, 0) / sTs.length, y: sTs.reduce((n, s) => n + s.center0.y, 0) / sTs.length };
			const uc = unit(A0, centroid);
			const along = (o, u, d) => ({ x: o.x + u.x * d, y: o.y + u.y * d });
			const rand = seededRandom(p.seed);
			for (const s of sTs) {
				s.u = unit(A0, s.center0);
				s.ric = ricochet(s.u, rand); // drawn in target order so every client bounces the same way
			}

			this.overlay.addPlate({
				key: 'A',
				color: sA.color,
				label: p.checkType === 'magic' ? 'MAG' : 'ACC',
				value: '?',
				theme: sA.theme,
				style: setting('plateStyle'),
				tag: p.critical ? game.i18n.localize('FU_CLASH.Critical') : p.fumble ? game.i18n.localize('FU_CLASH.Fumble') : '',
				world: () => ({ x: sA.pos.x, y: sA.pos.y - sA.size / 2 - 6 }),
			});
			for (const s of sTs) {
				this.overlay.addPlate({
					key: s.id,
					color: s.color,
					label: s.defKey === 'mdef' ? 'M.DEF' : 'DEF',
					value: '?',
					theme: s.theme,
					style: setting('plateStyle'),
					world: () => ({ x: s.pos.x, y: s.pos.y - s.size / 2 - 6 }),
				});
			}

			if (!lite) await Promise.all([this.#frame([sA, ...sTs]), this.wait(320)]);
			else await this.wait(250);
			if (this.aborted) return;

			const rollMs = p.critical ? 1100 : 900;
			const tethers = [];
			let aHome = A0; // where the attacker stands during the roll

			if (!lite && p.ranged) {
				// 1) draw back, then loose one projectile per target
				const drawn = along(A0, uc, -grid * 0.14);
				await this.tween(260, (t) => this.#moveTo(sA, A0, drawn, t), Ease.outCubic);
				const kind = p.projectile ?? 'arrow';
				for (const s of sTs) {
					const spawn = along(A0, s.u, sA.size * 0.55);
					const front = along(s.center0, s.u, -s.size * 0.3);
					s.front = front;
					s.hold = { x: (spawn.x + front.x) / 2, y: (spawn.y + front.y) / 2 };
					const angle = (Math.atan2(s.u.y, s.u.x) * 180) / Math.PI;
					const proj = this.overlay.addProjectile({ kind, color: sA.color, theme: sA.theme, pos: spawn, angle });
					proj.trail = 1;
					if (kind !== 'magic') this.overlay.muzzle(spawn, angle, { color: sA.color, size: kind === 'bullet' ? 0.8 : 0.45 });
					s.proj = proj;
					s.spawn = spawn;
				}
				await Promise.all([
					this.tween(150, (t) => this.#moveTo(sA, drawn, A0, t), Ease.outCubic),
					this.tween(
						300,
						(t) => {
							for (const s of sTs) s.proj.pos = { x: mix(s.spawn.x, s.hold.x, t), y: mix(s.spawn.y, s.hold.y, t) };
						},
						Ease.outQuart,
					),
				]);
				for (const s of sTs) s.proj.trail = 0.25;
			} else if (!lite) {
				// 1) melee: the attacker steps toward the group while a line of light reaches each target
				const nearest = Math.min(...sTs.map((s) => s.u.d));
				const step = Math.min(grid * 0.6, Math.max(0, nearest * 0.4));
				const stepTo = along(A0, uc, step);
				let n = 0;
				await this.tween(
					260,
					(t) => {
						this.#moveTo(sA, A0, stepTo, t);
						if (n++ % 3 === 0) this.#ghost(sA);
					},
					Ease.inCubic,
				);
				aHome = stepTo;
				for (const s of sTs) {
					s.hold = { x: (stepTo.x + s.center0.x) / 2, y: (stepTo.y + s.center0.y) / 2 };
					tethers.push(this.overlay.addTether({ from: () => sA.pos, to: () => s.pos, color: sA.color }));
				}
			}
			if (this.aborted) return;

			// 2) the numbers roll everywhere at once; the targets settle one after another
			if (!lite) {
				this.overlay.burst(sTs[0].hold ?? centroid, { power: 0.5, color: 0xffffff });
				for (const s of sTs) this.overlay.ring(s.hold, { color: s.color, size: 0.9 });
				this.overlay.shake(0.45);
			}
			const tremble = grid * 0.03;
			const lockMs = rollMs + 300 + sTs.length * 110;
			await Promise.all([
				this.overlay.roll('A', p.atkValue, rollMs),
				...sTs.map((s, i) => this.overlay.roll(s.id, s.defValue, rollMs + 150 + i * 110)),
				this.tween(lockMs, (t) => {
					if (lite) return;
					const j = tremble * (1 - t * 0.5);
					for (const s of sTs) {
						this.#place(s, s.center0.x + (Math.random() * 2 - 1) * j, s.center0.y + (Math.random() * 2 - 1) * j);
						if (s.proj) s.proj.pos = { x: s.hold.x + (Math.random() * 2 - 1) * j, y: s.hold.y + (Math.random() * 2 - 1) * j };
					}
				}),
			]);
			for (const s of sTs) {
				if (!lite) this.#place(s, s.center0.x, s.center0.y);
				if (s.proj) s.proj.pos = { ...s.hold };
			}
			if (this.aborted) return;

			// 3) reveal: one flash for the whole attack, then each target's result a beat apart
			const anyHit = sTs.some((s) => s.hit);
			this.overlay.flash(power);
			this.overlay.shake(power * 0.7);
			this.overlay.setResult('A', anyHit ? 'winner' : 'loser');
			for (const th of tethers) this.overlay.removeTether(th);
			await this.wait(this.p.critical ? 170 : 110); // hit-stop

			const crowd = Math.max(1, Math.sqrt(sTs.length));
			// the attacker's lunge (melee) happens once, toward the group, if anything is hit
			const lunge = async () => {
				if (lite || p.ranged || !anyHit) return;
				const reach = { slash: 0.18, stab: 0.3, smash: 0.2 }[style] ?? 0.18;
				const to = along(aHome, uc, grid * reach);
				await this.tween(90, (t) => this.#moveTo(sA, aHome, to, t), Ease.outCubic);
				await this.wait(260);
				await this.tween(230, (t) => this.#moveTo(sA, to, aHome, t), Ease.inOutCubic);
			};
			const results = sTs.map(async (s, i) => {
				await this.wait(i * 90);
				if (this.aborted) return;
				this.overlay.setResult(s.id, s.hit ? 'loser' : 'winner');
				if (lite) {
					if (s.hit) this.overlay.burst(s.pos, { power: 0.5, color: sA.color, theme: sA.theme });
					return;
				}
				await (s.hit ? this.#groupHit(sA, s, style, crowd) : this.#groupMiss(sA, s, style, crowd));
			});
			await Promise.all([lunge(), ...results]);
			if (this.aborted) return;

			// 4) the attacker goes home
			if (!lite && aHome !== A0) await this.tween(300, (t) => this.#moveTo(sA, aHome, A0, t), Ease.inOutCubic);
			await this.wait(lite ? 700 : 200);
		} finally {
			await this.#finish();
		}
	}

	/** a target that was hit: the shot carries on / the strike lands, the custom hook gets a chance, knock-back */
	async #groupHit(sA, s, style, crowd) {
		const ranged = this.p.ranged;
		const grid = canvas.grid.size;
		const dir = s.u;
		if (ranged && s.proj) {
			s.proj.trail = 1;
			await this.tween(150, (t) => (s.proj.pos = { x: mix(s.hold.x, s.front.x, t), y: mix(s.hold.y, s.front.y, t) }), Ease.inCubic);
			this.overlay.removeProjectile(s.proj);
			s.proj = null;
		}
		if (this.aborted) return;
		const ctx = {
			ranged,
			projectile: ranged ? this.p.projectile : undefined,
			style: ranged ? undefined : style,
			group: true,
			outcome: 'hit',
			hit: true,
			critical: !!this.p.critical,
			fumble: !!this.p.fumble,
			attacker: sA.token,
			defender: s.token,
			winner: sA.token,
			loser: s.token,
			handled: false,
			promises: [],
		};
		Hooks.callAll('fu-clash.attackAnimation', ctx);
		const knock = (async () => {
			const away = { x: s.center0.x + dir.x * grid * 0.28, y: s.center0.y + dir.y * grid * 0.28 };
			const tilt = (dir.x >= 0 ? 1 : -1) * 0.22;
			await this.tween(150, (t) => {
				this.#moveTo(s, s.center0, away, t);
				s.sprite.rotation = s.rot0 + tilt * t;
			}, Ease.outCubic);
			await this.tween(320, (t) => {
				this.#moveTo(s, away, s.center0, t);
				s.sprite.rotation = s.rot0 + tilt * (1 - t);
			}, Ease.inOutCubic);
			s.sprite.rotation = s.rot0;
		})();
		if (ctx.handled) {
			await Promise.race([Promise.allSettled(ctx.promises), new Promise((res) => setTimeout(res, 8000))]);
			await knock;
			return;
		}
		const fx = this.#sequencerStrike(sA, s, ranged ? 'ranged' : style);
		await Promise.all([this.#impact(ranged ? 'ranged' : style, sA, s, dir, fx, 1 / crowd), knock]);
		if (fx) await Promise.race([fx, new Promise((res) => setTimeout(res, 6000))]);
	}

	/** a target that was missed: it deflects (a ranged shot ricochets away, spinning, then breaks) */
	async #groupMiss(sA, s, style, crowd) {
		const ranged = this.p.ranged;
		const grid = canvas.grid.size;
		const u = s.u;
		const side = u.x >= 0 ? 1 : -1;
		const front = s.front ?? { x: s.center0.x - u.x * s.size * 0.3, y: s.center0.y - u.y * s.size * 0.3 };
		if (ranged && s.proj) {
			s.proj.trail = 1;
			await this.tween(150, (t) => (s.proj.pos = { x: mix(s.hold.x, front.x, t), y: mix(s.hold.y, front.y, t) }), Ease.inCubic);
		}
		if (this.aborted) return;
		this.overlay.ring(front, { size: 1.15, color: s.color });
		this.overlay.burst(front, { power: 0.55, color: s.color, theme: s.theme });
		this.overlay.slash(front, { angle: side > 0 ? -55 : 55, color: s.color });
		this.overlay.shake(0.45 / crowd);
		const swat = (async () => {
			const back = { x: s.center0.x - u.x * grid * 0.12, y: s.center0.y - u.y * grid * 0.12 };
			await this.tween(90, (t) => {
				this.#moveTo(s, s.center0, back, t);
				s.sprite.rotation = s.rot0 - side * 0.2 * t;
			}, Ease.outCubic);
			await this.tween(260, (t) => {
				this.#moveTo(s, back, s.center0, t);
				s.sprite.rotation = s.rot0 - side * 0.2 * (1 - t);
			}, Ease.inOutCubic);
			s.sprite.rotation = s.rot0;
		})();
		if (ranged && s.proj) {
			const proj = s.proj;
			const { dir: v, dist } = s.ric;
			const away = { x: front.x + v.x * grid * dist, y: front.y + v.y * grid * dist };
			proj.angle = (Math.atan2(v.y, v.x) * 180) / Math.PI;
			await Promise.all([
				this.tween(420, (t) => {
					proj.pos = { x: mix(front.x, away.x, t), y: mix(front.y, away.y, t) };
					proj.trail = 1 - t * 0.6;
				}, Ease.outCubic),
				swat,
			]);
			if (this.aborted) return;
			this.overlay.shatterProjectile(proj, { power: 0.7 });
			s.proj = null;
		} else {
			await swat;
		}
	}

	/** stand-in for a fighter when there are too many targets for proxies: only positions, no sprite */
	#liteSide(id, token) {
		const c = token.center;
		const size = Math.max(Math.abs(token.mesh?.width ?? canvas.grid.size), Math.abs(token.mesh?.height ?? canvas.grid.size));
		return { id, token, sprite: null, center0: { x: c.x, y: c.y }, pos: { x: c.x, y: c.y }, size, color: sideColor(token), theme: sideTheme(token) };
	}

	async #cleanup(...tokens) {
		for (const t of tokens) {
			try {
				if (t?.mesh && !t.mesh.destroyed) t.mesh.renderable = true;
			} catch {
				/* token was removed meanwhile */
			}
		}
		try {
			this.layer?.destroy({ children: true, texture: false, baseTexture: false });
		} catch (err) {
			console.warn(`${MODULE_ID} | layer cleanup`, err);
		}
		this.ghosts.clear();

		const jobs = [];
		if (this.overlay) jobs.push(this.aborted ? Promise.resolve(this.overlay.kill()) : this.overlay.destroy());
		if (this.view && canvas?.ready && typeof canvas.animatePan === 'function') {
			jobs.push(this.#pan({ ...this.view, duration: 450 * this.k }));
		}
		// never wait longer than a couple of seconds for the clean-up animations
		let timer;
		await Promise.race([Promise.all(jobs), new Promise((res) => (timer = setTimeout(res, 3000)))]);
		clearTimeout(timer);
		this.overlay?.kill(); // a no-op if it already faded out; makes sure a stuck fade-out cannot leave plates behind
	}
}
