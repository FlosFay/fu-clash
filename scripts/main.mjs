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
	game.modules.get(MODULE_ID).api = { clash, test, ClashRunner };
});

/* ---------------------------------------------------------------------- */

/**
 * Called on the roller's client when the system finishes an attack.
 * Only 1-vs-1 attacks clash: the Accuracy Check result against the target's Defense decides who wins.
 */
function onAttack(event) {
	// with the "debug" setting on, say in the console why an attack did not turn into a clash
	const skip = (why) => game.settings.get(MODULE_ID, 'debug') && console.info(`${MODULE_ID} | no clash: ${why}`);
	try {
		if (!game.settings.get(MODULE_ID, 'enabled')) return skip('disabled in settings');
		const targets = event?.targets ?? [];
		if (targets.length !== 1) return skip(`needs exactly 1 target, got ${targets.length}`);

		const checkType = event.check?.type ?? 'accuracy';
		if (checkType === 'magic' && !game.settings.get(MODULE_ID, 'includeSpells')) return skip('spells are turned off');

		const info = targets[0];
		const outcome = info.data?.result;
		if (outcome !== 'hit' && outcome !== 'miss') return skip(`no hit/miss result (got ${outcome})`);

		const attacker = pickAttacker(event);
		const defender = pickTarget(info);
		if (!attacker?.document) return skip('attacker token not found on this scene (select it or place it on the canvas)');
		if (!defender?.document) return skip('target token not found on this scene');
		if (attacker === defender) return skip('attacker and target are the same token');
		// an attack between two friendly tokens is not a clash (support spells etc.)
		if (attacker.document.disposition > 0 && defender.document.disposition > 0) return skip('both tokens are friendly');

		const defKey = event.config?.getTargetedDefense?.() ?? 'def';
		const { ranged, projectile } = game.settings.get(MODULE_ID, 'rangedStyle') ? describeAttack(event, checkType) : {};
		clash({
			attacker,
			defender,
			outcome,
			atkValue: event.check?.result ?? event.result,
			defValue: info.data?.defenses?.[defKey] ?? info.data?.[defKey],
			defKey,
			critical: !!event.check?.critical,
			fumble: !!event.check?.fumble,
			checkType,
			ranged: !!ranged,
			projectile,
		});
	} catch (err) {
		console.error(`${MODULE_ID} | failed to start clash`, err);
	}
}

/** categories that are ranged by nature, whatever the weapon's Type field says */
const RANGED_CATEGORIES = new Set(['bow', 'firearm', 'thrown']);

/**
 * Tells melee from ranged attacks. In Fabula Ultima a weapon has two separate fields, Type (melee / ranged,
 * defaults to melee) and Category (bow, firearm, thrown, ...), and it is easy to set only the Category. So a
 * bow, firearm or thrown weapon counts as ranged by its category alone; other categories (arcane, ...) need
 * Type = ranged. The data models differ slightly (weapon, basic attack, custom weapon), so both the `{ value }`
 * and the plain string shape are read. Magic Checks fly as an orb. Anything unknown counts as melee.
 * @returns {{ranged: boolean, projectile?: 'arrow'|'bullet'|'thrown'|'magic'}}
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
			result = { ranged: false };
		} else {
			const projectile = category === 'firearm' ? 'bullet' : category === 'thrown' ? 'thrown' : category === 'arcane' ? 'magic' : 'arrow';
			result = { ranged: true, projectile };
		}
	}
	if (game.settings.get(MODULE_ID, 'debug')) {
		const sys = event?._item?.system;
		console.info(
			`${MODULE_ID} | attack with "${event?._item?.name ?? event?.item?.name ?? '?'}": type=${JSON.stringify(sys?.type)} category=${JSON.stringify(sys?.category)} -> ${result.ranged ? `ranged (${result.projectile})` : 'melee'}`,
		);
	}
	return result;
}

function pickAttacker(event) {
	const own = canvas.tokens?.controlled.find((t) => t.actor === event.actor);
	return own ?? event.token ?? event.source?.token ?? null;
}

function pickTarget(info) {
	const targeted = [...game.user.targets].find((t) => t.actor === info.actor || t.actor?.uuid === info.data?.uuid);
	return targeted ?? info.token ?? null;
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
 */
export function clash({ attacker, defender, outcome, atkValue, defValue, defKey = 'def', critical = false, fumble = false, checkType = 'accuracy', ranged = false, projectile }) {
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
		// same seed on every client = same ricochet direction everywhere
		seed: Math.floor(Math.random() * 2 ** 32),
	};
	game.socket.emit(SOCKET, { type: 'clash', payload });
	return ClashRunner.enqueue(payload);
}

/** GM / dev helper: select the attacker, target the defender, then run `game.modules.get('fu-clash').api.test()` */
export async function test() {
	const attacker = canvas.tokens.controlled[0];
	const defender = [...game.user.targets][0];
	if (!attacker || !defender) {
		ui.notifications.warn(game.i18n.localize('FU_CLASH.Test.NeedTokens'));
		return;
	}
	const outcome = await foundry.applications.api.DialogV2.wait({
		window: { title: game.i18n.localize('FU_CLASH.Test.Title') },
		content: `<p>${game.i18n.localize('FU_CLASH.Test.Prompt')}</p>`,
		buttons: [
			{ action: 'hit', label: game.i18n.localize('FU_CLASH.Test.Hit'), default: true },
			{ action: 'miss', label: game.i18n.localize('FU_CLASH.Test.Miss') },
		],
		rejectClose: false,
	});
	if (!outcome) return;
	const kind = await foundry.applications.api.DialogV2.wait({
		window: { title: game.i18n.localize('FU_CLASH.Test.Title') },
		content: `<p>${game.i18n.localize('FU_CLASH.Test.Kind')}</p>`,
		buttons: [
			{ action: 'melee', label: game.i18n.localize('FU_CLASH.Test.Melee'), default: true },
			{ action: 'arrow', label: game.i18n.localize('FU_CLASH.Test.Arrow') },
			{ action: 'bullet', label: game.i18n.localize('FU_CLASH.Test.Bullet') },
			{ action: 'thrown', label: game.i18n.localize('FU_CLASH.Test.Thrown') },
			{ action: 'magic', label: game.i18n.localize('FU_CLASH.Test.Magic') },
		],
		rejectClose: false,
	});
	if (!kind) return;
	return clash({
		attacker,
		defender,
		outcome,
		ranged: kind !== 'melee',
		projectile: kind === 'melee' ? undefined : kind,
		atkValue: outcome === 'hit' ? 14 : 6,
		defValue: 10,
		defKey: 'def',
	});
}
