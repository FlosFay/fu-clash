/**
 * Pure helpers (no Foundry globals) so the timeline maths can be unit tested in Node.
 */

export const Ease = {
	linear: (t) => t,
	inCubic: (t) => t * t * t,
	outCubic: (t) => 1 - Math.pow(1 - t, 3),
	outQuart: (t) => 1 - Math.pow(1 - t, 4),
	inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};

export const mix = (a, b, t) => a + (b - a) * t;

const add = (p, v, s) => ({ x: p.x + v.x * s, y: p.y + v.y * s });

/**
 * Plan every key position of a clash. All points are token CENTRES in world coordinates.
 *
 * Side "A" is always the attacker and side "D" the defender.
 * hit  -> the attacker wins: A dashes into D, shoves D back to D's own origin, A stops one "touch" away from it.
 * miss -> the defender wins: same thing mirrored, A is shoved back to A's origin.
 *
 * @param {{cA:{x:number,y:number}, cD:{x:number,y:number}, sizeA:number, sizeD:number, grid:number, hit:boolean}} o
 */
export function planClash({ cA, cD, sizeA, sizeD, grid, hit }) {
	const dx = cD.x - cA.x;
	const dy = cD.y - cA.y;
	const raw = Math.hypot(dx, dy);
	const dist = raw || 1;
	const u = raw ? { x: dx / dist, y: dy / dist } : { x: 1, y: 0 }; // unit vector A -> D (stacked tokens: push to the right)
	const touch = ((sizeA + sizeD) / 2) * 0.75; // centre distance when the two sprites "touch"
	const travel = Math.max(0, dist / 2 - touch / 2); // how far each side runs before contact
	const wind = grid * 0.3; // wind-up (step backwards) distance

	const contactA = add(cA, u, travel);
	const contactD = add(cD, u, -travel);
	const windA = add(cA, u, -wind);
	const windD = add(cD, u, wind);

	const dirW = hit ? u : { x: -u.x, y: -u.y }; // direction the winner pushes in
	const winner = hit ? 'A' : 'D';
	const loser = hit ? 'D' : 'A';
	const winnerOrigin = hit ? cA : cD;
	const loserOrigin = hit ? cD : cA;
	const winnerFinal = add(loserOrigin, dirW, -touch * 0.9); // stops just before the loser

	return {
		u,
		dist,
		touch,
		travel,
		wind,
		contactA,
		contactD,
		windA,
		windD,
		dirW,
		winner,
		loser,
		winnerOrigin,
		loserOrigin,
		winnerFinal,
		contactWinner: hit ? contactA : contactD,
		contactLoser: hit ? contactD : contactA,
		mid: { x: (cA.x + cD.x) / 2, y: (cA.y + cD.y) / 2 },
	};
}
