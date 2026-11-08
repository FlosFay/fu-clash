// Runs the real onAttack path (hook -> describeAttack -> clash payload) with a stubbed Foundry.
import test from 'node:test';
import assert from 'node:assert/strict';

const once = {};
const on = {};
const store = {};
const emitted = [];
globalThis.Hooks = { once: (n, f) => (once[n] = f), on: (n, f) => (on[n] = f) };
globalThis.game = {
	settings: { register: (m, k, d) => (store[k] = d.default), get: (m, k) => store[k] },
	socket: { on() {}, emit: (c, d) => emitted.push(d) },
	modules: new Map([['fu-clash', {}]]),
	user: { targets: new Set() },
	i18n: { localize: (s) => s },
};
globalThis.canvas = { tokens: { controlled: [] }, ready: false };
await import('../scripts/main.mjs');
once.init();
once.ready();

const actor = { id: 1 };
const dactor = { id: 2 };
const A = { document: { uuid: 'A', disposition: 1 }, actor };
const D = { document: { uuid: 'D', disposition: -1 }, actor: dactor };
canvas.tokens.controlled = [A];
game.user.targets = new Set([D]);

const attack = (item, checkType = 'accuracy') => {
	emitted.length = 0;
	on['projectfu.events.attack']({
		actor,
		token: A,
		_item: item,
		check: { result: 14, type: checkType },
		config: { getTargetedDefense: () => 'def' },
		targets: [{ actor: dactor, token: D, data: { result: 'hit', defenses: { def: 10 } } }],
	});
	return emitted[0]?.payload;
};
const weapon = (type, category) => ({ name: 'W', system: { type: { value: type }, category: { value: category } } });

test('firearm, ranged type', () => {
	assert.deepEqual([attack(weapon('ranged', 'firearm')).ranged, attack(weapon('ranged', 'firearm')).projectile], [true, 'bullet']);
});
test('firearm with Type left on melee still flies', () => {
	const p = attack(weapon('melee', 'firearm'));
	assert.equal(p.ranged, true);
	assert.equal(p.projectile, 'bullet');
});
test('bow and thrown', () => {
	assert.equal(attack(weapon('melee', 'bow')).projectile, 'arrow');
	assert.equal(attack(weapon('ranged', 'thrown')).projectile, 'thrown');
});
test('spells fly as an orb', () => {
	const p = attack({ name: 'Fire', system: {} }, 'magic');
	assert.equal(p.ranged, true);
	assert.equal(p.projectile, 'magic');
});
test('sword stays melee', () => {
	assert.equal(attack(weapon('melee', 'sword')).ranged, false);
});
test('setting off = everything melee', () => {
	store.rangedStyle = false;
	assert.equal(attack(weapon('ranged', 'firearm')).ranged, false);
	assert.equal(attack({ name: 'Fire', system: {} }, 'magic').ranged, false);
	store.rangedStyle = true;
});

test('payload carries a seed', () => {
	assert.equal(typeof attack(weapon('ranged', 'bow')).seed, 'number');
});

test('melee weapons strike by category', () => {
	const style = (cat, type = 'melee') => attack(weapon(type, cat)).meleeStyle;
	assert.equal(style('sword'), 'slash');
	assert.equal(style('dagger'), 'stab');
	assert.equal(style('spear'), 'stab');
	assert.equal(style('heavy'), 'smash');
	assert.equal(style('flail'), 'smash');
	assert.equal(style('brawling'), 'smash');
	assert.equal(style('arcane'), 'slash');
	assert.equal(style('something-new'), 'slash');
});
test('ranged attacks carry no melee style', () => {
	assert.equal(attack(weapon('ranged', 'bow')).meleeStyle, undefined);
});
test('meleeStyles setting off = everything slashes', () => {
	store.meleeStyles = false;
	assert.equal(attack(weapon('melee', 'heavy')).meleeStyle, 'slash');
	store.meleeStyles = true;
});

test('test macro options', async () => {
	const { testOptions } = await import('../scripts/main.mjs');
	const crit = testOptions({ outcome: 'hit', kind: 'smash', critical: true, fumble: true });
	assert.deepEqual([crit.ranged, crit.meleeStyle, crit.critical, crit.fumble], [false, 'smash', true, false]);
	const miss = testOptions({ outcome: 'miss', kind: 'arrow' });
	assert.deepEqual([miss.outcome, miss.ranged, miss.projectile, miss.critical], ['miss', true, 'arrow', false]);
	assert.equal(testOptions({ kind: 'nonsense' }).meleeStyle, 'slash');
	assert.equal(testOptions().outcome, 'hit');
});

// ---- multi-target attacks ----
const mkTarget = (n, disposition = -1) => {
	const a = { id: `t${n}` };
	return { actor: a, tok: { document: { uuid: `T${n}`, disposition }, actor: a } };
};
const attackMany = (list, item = weapon('melee', 'sword'), checkType = 'accuracy') => {
	emitted.length = 0;
	game.user.targets = new Set(list.map((x) => x.tok));
	on['projectfu.events.attack']({
		actor,
		token: A,
		_item: item,
		check: { result: 14, type: checkType },
		config: { getTargetedDefense: () => 'def' },
		targets: list.map((x, i) => ({ actor: x.actor, token: x.tok, data: { result: i % 2 === 0 ? 'hit' : 'miss', defenses: { def: 10 + i } } })),
	});
	return emitted[0]?.payload;
};

test('several targets become one group clash', () => {
	const list = [mkTarget(1), mkTarget(2), mkTarget(3)];
	const p = attackMany(list);
	assert.equal(emitted.length, 1);
	assert.equal(p.targets.length, 3);
	assert.deepEqual(p.targets.map((t) => [t.uuid, t.outcome, t.defValue]), [['T1', 'hit', 10], ['T2', 'miss', 11], ['T3', 'hit', 12]]);
	assert.equal(p.defender, undefined);
	assert.equal(typeof p.seed, 'number');
});
test('group clash keeps ranged / melee style', () => {
	const list = [mkTarget(1), mkTarget(2)];
	assert.deepEqual([attackMany(list, weapon('ranged', 'bow')).ranged, attackMany(list, weapon('ranged', 'bow')).projectile], [true, 'arrow']);
	assert.equal(attackMany(list, weapon('melee', 'heavy')).meleeStyle, 'smash');
	assert.equal(attackMany(list, { name: 'Fire', system: {} }, 'magic').projectile, 'magic');
});
test('friendly targets drop out; one left = a normal clash', () => {
	const p = attackMany([mkTarget(1), mkTarget(2, 1)]);
	assert.equal(p.targets, undefined);
	assert.equal(p.defender, 'T1');
});
test('two tokens of one actor stay two targets', () => {
	const shared = { id: 'shared' };
	const a = { actor: shared, tok: { document: { uuid: 'T1', disposition: -1 }, actor: shared } };
	const b = { actor: shared, tok: { document: { uuid: 'T2', disposition: -1 }, actor: shared } };
	assert.deepEqual(attackMany([a, b]).targets.map((t) => t.uuid), ['T1', 'T2']);
});
test('group clashes can be switched off', () => {
	store.groupClash = false;
	assert.equal(attackMany([mkTarget(1), mkTarget(2)]), undefined);
	store.groupClash = true;
});
