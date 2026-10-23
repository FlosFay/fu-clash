import test from 'node:test';
import assert from 'node:assert/strict';
import { ricochet, seededRandom } from '../scripts/math.mjs';

test('same seed gives the same ricochet on every client', () => {
	const u = { x: 1, y: 0 };
	assert.deepEqual(ricochet(u, seededRandom(1234)), ricochet(u, seededRandom(1234)));
	assert.notDeepEqual(ricochet(u, seededRandom(1)), ricochet(u, seededRandom(2)));
});

test('ricochet always goes back and away, never forward, within range', () => {
	const u = { x: 0.6, y: 0.8 };
	let left = 0;
	let right = 0;
	for (let seed = 0; seed < 2000; seed++) {
		const { dir, dist } = ricochet(u, seededRandom(seed));
		assert.ok(Math.abs(Math.hypot(dir.x, dir.y) - 1) < 1e-9);
		const cos = dir.x * u.x + dir.y * u.y; // angle to the flight direction is 105-165 degrees
		assert.ok(cos <= Math.cos((105 * Math.PI) / 180) + 1e-9 && cos >= Math.cos((165 * Math.PI) / 180) - 1e-9);
		assert.ok(dist >= 1.5 && dist <= 2.5);
		if (dir.x * u.y - dir.y * u.x > 0) left++;
		else right++;
	}
	assert.ok(left > 800 && right > 800); // both sides get used
});
