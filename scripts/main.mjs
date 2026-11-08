import { ClashRunner } from './clash-runner.mjs';

const MODULE_ID = 'fu-clash';
const SOCKET = `module.${MODULE_ID}`;
/** Fired by the Fabula Ultima system after an Accuracy / Magic Check has been rendered (roller's client only) */
const ATTACK_EVENT = 'projectfu.events.attack';

Hooks.once('init', () => {
	const reg = (key, data) =>
		game.settings.register(MODULE_ID, key, {
			config: true,
			name: `FU_CLASH.Settings.${key}.Name`,
			hint: `FU_CLASH.Settings.${key}.Hint`,
			...data,
		});

	reg('enabled', { scope: 'world', type: Boolean, default: true });
	reg('includeSpells', { scope: 'world', type: Boolean, default: true });
	reg('speed', { scope: 'client', type: Number, default: 1, range: { min: 0.5, max: 2, step: 0.1 } });
	reg('useSequencer', { scope: 'world', type: Boolean, default: true });
	reg('strikeEffect', { scope: 'world', type: String, default: '' });
	reg('strikeMode', {
		scope: 'world',
		type: String,
		default: 'onTarget',
		choices: {
			onTarget: 'FU_CLASH.Settings.strikeMode.onTarget',
			stretch: 'FU_CLASH.Settings.strikeMode.stretch',
		},
	});
	reg('plateStyle', {
		scope: 'world',
		type: String,
		default: 'aurora',
		choices: {
			crystal: 'FU_CLASH.Settings.plateStyle.crystal',
			pearl: 'FU_CLASH.Settings.plateStyle.pearl',
			aurora: 'FU_CLASH.Settings.plateStyle.aurora',
			gold: 'FU_CLASH.Settings.plateStyle.gold',
		},
	});
	reg('groupClash', { scope: 'world', type: Boolean, default: true });
	reg('meleeStyles', { scope: 'world', type: Boolean, default: true });
	reg('strikeEffectStab', { scope: 'world', type: String, default: '' });
	reg('strikeEffectSmash', { scope: 'world', type: String, default: '' });
	reg('rangedStyle', { scope: 'world', type: Boolean, default: true });
	reg('debug', { scope: 'client', type: Boolean, default: false });
	reg('shake', { scope: 'client', type: Boolean, default: true });
	reg('zoom', { scope: 'client', type: Boolean, default: true });
});

Hooks.once('ready', () => {
	game.socket.on(SOCKET, (data) => {
		if (data?.type === 'clash') ClashRunner.enqueue(data.payload);
	});
	Hooks.on(ATTACK_EVENT, onAttack);
	game.modules.get(MODULE_ID).api = { clash, clashGroup, test, ClashRunner };
});

/* ---------------------------------------------------------------------- */

/**
 * Called on the roller's client when the system finishes an attack. Each target's Accuracy Check result against
 * its Defense decides who wins that pairing. One usable target = a normal 1-vs-1 clash; several = a group clash
 * (one attacker plate, one plate per target, every result revealed in turn).
 */
function onAttack(event) {
	// with the "debug" setting on, say in the console why an attack did not turn into a clash
	const skip = (why) => game.settings.get(MODULE_ID, 'debug') && console.info(`${MODULE_ID} | no clash: ${why}`);
	try {
		if (!game.settings.get(MODULE_ID, 'enabled')) return skip('disabled in settings');
		const targets = event?.targets ?? [];
		if (!targets.length) return skip('no targets');

		const checkType = event.check?.type ?? 'accuracy';
		if (checkType === 'magic' && !game.settings.get(MODULE_ID, 'includeSpells')) return skip('spells are turned off');

		const attacker = pickAttacker(event);
		if (!attacker?.document) return skip('attacker token not found on this scene (select it or place it on the canvas)');

		const defKey = event.config?.getTargetedDefense?.() ?? 'def';
		const entries = [];
		const used = new Set();
		for (const info of targets) {
			const outcome = info.data?.result;
			if (outcome !== 'hit' && outcome !== 'miss') {
				skip(`no hit/miss result (got ${outcome})`);
				continue;
			}
			const defender = pickTarget(info, used);
			if (!defender?.document) {
				skip('target token not found on this scene');
				continue;
			}
			if (attacker === defender) {
				skip('attacker and target are the same token');
				continue;
			}
			// an attack between two friendly tokens is not a clash (support spells etc.)
			if (attacker.document.disposition > 0 && defender.document.disposition > 0) {
				skip('both tokens are friendly');
				continue;
			}
			used.add(defender);
			entries.push({ defender, outcome, defValue: info.data?.defenses?.[defKey] ?? info.data?.[defKey], defKey });
		}
		if (!entries.length) return;
		if (entries.length > 1 && !game.settings.get(MODULE_ID, 'groupClash')) return skip(`${entries.length} targets and group clashes are turned off`);

		const { ranged, projectile, meleeStyle } = describeAttack(event, checkType);
		const useRanged = ranged && game.settings.get(MODULE_ID, 'rangedStyle');
		const common = {
			attacker,
			atkValue: event.check?.result ?? event.result,
			critical: !!event.check?.critical,
			fumble: !!event.check?.fumble,
			checkType,
			ranged: useRanged,
			projectile: useRanged ? projectile : undefined,
			meleeStyle: !useRanged && game.settings.get(MODULE_ID, 'meleeStyles') ? meleeStyle ?? 'slash' : 'slash',
		};
		if (entries.length === 1) {
			const [e] = entries;
			clash({ ...common, defender: e.defender, outcome: e.outcome, defValue: e.defValue, defKey: e.defKey });
		} else {
			clashGroup({ ...common, targets: entries });
		}
	} catch (err) {
		console.error(`${MODULE_ID} | failed to start clash`, err);
	}
}

/** how each melee weapon category hits: slash (cut), stab (pierce) or smash (crush) */
const MELEE_STYLES = { sword: 'slash', arcane: 'slash', dagger: 'stab', spear: 'stab', heavy: 'smash', flail: 'smash', brawling: 'smash' };

/** categories that are ranged by nature, whatever the weapon's Type field says */
const RANGED_CATEGORIES = new Set(['bow', 'firearm', 'thrown']);

/**
 * Tells melee from ranged attacks. In Fabula Ultima a weapon has two separate fields, Type (melee / ranged,
 * defaults to melee) and Category (bow, firearm, thrown, ...), and it is easy to set only the Category. So a
 * bow, firearm or thrown weapon counts as ranged by its category alone; other categories (arcane, ...) need
 * Type = ranged. The data models differ slightly (weapon, basic attack, custom weapon), so both the `{ value }`
 * and the plain string shape are read. Magic Checks fly as an orb. Anything unknown counts as melee.
 * Melee weapons also get a `meleeStyle` (slash / stab / smash) from their category; unknown ones slash.
 * @returns {{ranged: boolean, projectile?: 'arrow'|'bullet'|'thrown'|'magic', meleeStyle?: 'slash'|'stab'|'smash'}}
 */
export function describeAttack(event, checkType = 'accuracy') {
	let result;
	if (checkType === 'magic') {
		result = { ranged: true, projectile: 'magic' };
	} else {
		const sys = event?._item?.system;
		const read = (f) => String((typeof f === 'string' ? f : f?.value) ?? '').toLowerCase();
		const type = read(sys?.type);
		const category = read(sys?.category);
		if (type !== 'ranged' && !RANGED_CATEGORIES.has(category)) {
			result = { ranged: false, meleeStyle: MELEE_STYLES[category] ?? 'slash' };
		} else {
			const projectile = category === 'firearm' ? 'bullet' : category === 'thrown' ? 'thrown' : category === 'arcane' ? 'magic' : 'arrow';
			result = { ranged: true, projectile };
		}
	}
	if (game.settings.get(MODULE_ID, 'debug')) {
		const sys = event?._item?.system;
		console.info(
			`${MODULE_ID} | attack with "${event?._item?.name ?? event?.item?.name ?? '?'}": type=${JSON.stringify(sys?.type)} category=${JSON.stringify(sys?.category)} -> ${result.ranged ? `ranged (${result.projectile})` : `melee (${result.meleeStyle})`}`,
		);
	}
	return result;
}

function pickAttacker(event) {
	const own = canvas.tokens?.controlled.find((t) => t.actor === event.actor);
	return own ?? event.token ?? event.source?.token ?? null;
}

/** `used` holds the tokens already taken by earlier targets, so two tokens of one linked actor stay two targets */
function pickTarget(info, used = new Set()) {
	const targeted = [...game.user.targets].find((t) => !used.has(t) && (t.actor === info.actor || t.actor?.uuid === info.data?.uuid));
	return targeted ?? (info.token && !used.has(info.token) ? info.token : null);
}

/* ---------------------------------------------------------------------- */

/**
 * Public API: play a clash on every connected client.
 * @param {object} o
 * @param {Token} o.attacker
 * @param {Token} o.defender
 * @param {'hit'|'miss'} o.outcome hit = attacker wins, miss = defender wins
 * @param {number} [o.atkValue] number shown on the attacker's plate
 * @param {number} [o.defValue] number shown on the defender's plate
 * @param {'def'|'mdef'} [o.defKey]
 * @param {boolean} [o.critical]
 * @param {boolean} [o.fumble]
 * @param {'accuracy'|'magic'} [o.checkType]
 * @param {boolean} [o.ranged] true = nobody rushes in: a projectile flies instead
 * @param {'arrow'|'bullet'|'thrown'|'magic'} [o.projectile] look of the projectile when ranged
 * @param {'slash'|'stab'|'smash'} [o.meleeStyle] how a melee strike looks
 */
export function clash({ attacker, defender, outcome, atkValue, defValue, defKey = 'def', critical = false, fumble = false, checkType = 'accuracy', ranged = false, projectile, meleeStyle = 'slash' }) {
	const payload = {
		attacker: attacker.document.uuid,
		defender: defender.document.uuid,
		outcome,
		atkValue,
		defValue,
		defKey,
		critical,
		fumble,
		checkType,
		ranged: !!ranged,
		projectile: ranged ? projectile ?? 'arrow' : undefined,
		meleeStyle: ranged ? undefined : meleeStyle,
		// same seed on every client = same ricochet direction everywhere
		seed: Math.floor(Math.random() * 2 ** 32),
	};
	game.socket.emit(SOCKET, { type: 'clash', payload });
	return ClashRunner.enqueue(payload);
}

/**
 * Public API: one attack on several targets, played as one group clash on every connected client.
 * Takes the same options as {@link clash} but `targets` replaces defender / outcome / defValue / defKey.
 * @param {object} o
 * @param {Token} o.attacker
 * @param {{defender: Token, outcome: 'hit'|'miss', defValue?: number, defKey?: 'def'|'mdef'}[]} o.targets
 */
export function clashGroup({ attacker, targets, atkValue, critical = false, fumble = false, checkType = 'accuracy', ranged = false, projectile, meleeStyle = 'slash' }) {
	const payload = {
		attacker: attacker.document.uuid,
		targets: targets.map((t) => ({ uuid: t.defender.document.uuid, outcome: t.outcome, defValue: t.defValue, defKey: t.defKey ?? 'def' })),
		atkValue,
		critical,
		fumble,
		checkType,
		ranged: !!ranged,
		projectile: ranged ? projectile ?? 'arrow' : undefined,
		meleeStyle: ranged ? undefined : meleeStyle,
		seed: Math.floor(Math.random() * 2 ** 32),
	};
	game.socket.emit(SOCKET, { type: 'clash', payload });
	return ClashRunner.enqueue(payload);
}

const TEST_KINDS = ['slash', 'stab', 'smash', 'arrow', 'bullet', 'thrown', 'magic'];
const MELEE_TEST_KINDS = ['slash', 'stab', 'smash'];

/** Turns the test options into clash() arguments (kept separate so it can be unit tested) */
export function testOptions({ outcome = 'hit', kind = 'slash', critical = false, fumble = false } = {}) {
	const k = TEST_KINDS.includes(kind) ? kind : 'slash';
	const melee = MELEE_TEST_KINDS.includes(k);
	const hit = outcome !== 'miss';
	return {
		outcome: hit ? 'hit' : 'miss',
		ranged: !melee,
		projectile: melee ? undefined : k,
		meleeStyle: melee ? k : 'slash',
		critical: !!critical,
		fumble: !critical && !!fumble,
		atkValue: critical ? 20 : hit ? 14 : 6,
		defValue: 10,
		defKey: 'def',
	};
}

/**
 * GM / dev helper: select the attacker, target the defender, then run `game.modules.get('fu-clash').api.test()`.
 * It opens a small form (result, attack kind, critical, fumble). Pass options to skip the form, e.g.
 * `api.test({ outcome: 'hit', kind: 'smash', critical: true })`. Target several tokens to preview a group clash (outcome may be 'mixed'); kind is slash | stab | smash | arrow | bullet | thrown | magic.
 */
export async function test(opts) {
	const attacker = canvas.tokens.controlled[0];
	const defenders = [...game.user.targets];
	const defender = defenders[0];
	if (!attacker || !defender) {
		ui.notifications.warn(game.i18n.localize('FU_CLASH.Test.NeedTokens'));
		return;
	}
	const many = defenders.length > 1;
	let o = opts;
	if (!o) {
		const t = (k) => game.i18n.localize(`FU_CLASH.Test.${k}`);
		const options = (keys) => keys.map((k) => `<option value="${k}">${t(k[0].toUpperCase() + k.slice(1))}</option>`).join('');
		o = await foundry.applications.api.DialogV2.prompt({
			window: { title: t('Title') },
			content: `
				<div class="form-group"><label>${t('Result')}</label><div class="form-fields"><select name="outcome"><option value="hit">${t('Hit')}</option><option value="miss">${t('Miss')}</option>${many ? `<option value="mixed">${t('Mixed')}</option>` : ''}</select></div></div>
				<div class="form-group"><label>${t('Kind')}</label><div class="form-fields"><select name="kind">${options(TEST_KINDS)}</select></div></div>
				<div class="form-group"><label>${t('Critical')}</label><div class="form-fields"><input type="checkbox" name="critical"></div></div>
				<div class="form-group"><label>${t('Fumble')}</label><div class="form-fields"><input type="checkbox" name="fumble"></div></div>`,
			ok: {
				label: t('Play'),
				callback: (event, button, dialog) => {
					const form = button?.form ?? dialog?.element?.querySelector?.('form');
					const d = new FormData(form);
					return { outcome: d.get('outcome'), kind: d.get('kind'), critical: d.get('critical') === 'on', fumble: d.get('fumble') === 'on' };
				},
			},
			rejectClose: false,
		});
		if (!o) return;
	}
	const base = testOptions(o);
	if (!many) return clash({ attacker, defender, ...base });
	// several targets: one group clash; "mixed" alternates hit / miss (hit first)
	const outcomes = defenders.map((_, i) => (o.outcome === 'mixed' ? (i % 2 === 0 ? 'hit' : 'miss') : base.outcome));
	const { outcome, defValue, defKey, ...common } = base;
	return clashGroup({
		attacker,
		...common,
		targets: defenders.map((d, i) => ({ defender: d, outcome: outcomes[i], defValue: 8 + ((i * 5) % 9), defKey })),
	});
}
