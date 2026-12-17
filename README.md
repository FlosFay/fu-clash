# FU Clash

Limbus Company-style Clash animation for the Fabula Ultima system (`projectfu`).

**Rule:** when a character attacks exactly one target, the Accuracy Check decides the clash.

- **Hit** → the attacker wins: both dash into each other, the attacker shoves the target back to the target's original spot, then the attack animation plays.
- **Miss** → the target wins: same thing mirrored, the attacker is shoved back to their original spot and the target counter-strikes (visual only, no extra damage).

Everything is visual. Token documents are never moved: the real tokens are hidden for a moment while two proxy sprites play the animation, and every connected client plays it (via the module socket).

## Install

Copy the `fu-clash` folder into `Data/modules/`, enable it in your world, and check *Module Settings* → FU Clash.

## What you see

1. Two hexagonal plates (see *Plate frame* below) float over the fighters, showing `?`.
2. The fighters dash into each other and lock together in the middle. The numbers **roll** (random numbers with a vertical light streak) and settle one after the other: attacker's Accuracy first, then the defender's Defense.
3. Only then the win/lose animation plays: the winner's plate grows and glows, the loser's dims, the winner shoves the loser back to their original spot and strikes.

## Ranged attacks (v0.6.1)

Ranged weapons and Magic Checks do not rush in. The attacker draws back and looses a projectile that stops where it meets the defence; the numbers roll there, then:

- **Hit**: the shot breaks through into the defender, who is knocked back and returns; the strike effect (built-in slash, JB2A, or your hook) plays on the defender.
- **Miss**: the shot keeps flying at the defender, who deflects it with a parry flash; it ricochets away in a **random** direction (back and away from the defender, 105°–165° off the flight line, left or right, 1.5–2.5 squares) and breaks into shards. The direction comes from a seed sent with the clash, so every player sees the same bounce. The attacker stays put.

The projectile follows the weapon category: **bow / crossbow / other** → prism arrow, **firearm** → bullet with a muzzle flash, **thrown** → spinning blade, **arcane / spells** → orb. Allies fly cool light, enemies crimson. A weapon counts as ranged when its **Category** is bow, firearm or thrown (so a Firearm still flies even if its *Type* field was left on Melee), or when its **Type** is Ranged (this is how arcane weapons opt in). Everything else uses the normal rush-in clash. Turn the whole thing off with *Different clash for ranged attacks* (every attack is then a melee clash).

For the custom hook `fu-clash.attackAnimation`, `ctx.ranged` and `ctx.projectile` tell you which one is playing; the hook only fires on a ranged Hit (a ranged Miss has no counter-strike).

## Melee strike styles (v0.7.0)

Melee weapons strike differently by **Category**:

| Category | Strike | What you see |
| --- | --- | --- |
| sword, arcane | slash | diagonal prism slash |
| dagger, spear | stab | pull back, quick thrust, a needle of light runs through the target |
| heavy, flail, brawling | smash | heave back, slam: a bar of light drops on the target, ground shockwave, cracks, bigger shake |

Unknown categories slash. Critical hits double the effect. On a Miss the counter-strike is a plain slash (the defender's weapon is not known). Turn it off with *Different strike per melee weapon* (everything slashes). With Sequencer you can set **Stab effect** and **Smash effect** paths; when empty the main *Strike effect* is used. The `fu-clash.attackAnimation` hook gets `ctx.style` (`slash` / `stab` / `smash`).

## Plate frame

*Module Settings* → FU Clash → **Number plate frame** (world setting) picks the look of the hexagon:

- **Crystal**: cut gem with six pastel facets (blue, periwinkle, peach, mint, pink) on a navy-glass interior.
- **Pearl**: pearl-white frame with a prism edge.
- **Aurora** (default): a thin prism hairline around frosted navy glass.
- **Gold**: the original gold bevel with a black dot-matrix interior.

Allies get cool facets, enemies crimson ones, in every style.

## Prismatic Reflections styling

Same motif as the other FU modules (see the project's design reference):

- **Allies** (friendly tokens): cool white/blue light, a four-point compass star on top of the plate, flowers and leaves on the corners; flower petals scatter on the impact.
- **Enemies** (hostile tokens): crimson thorn shards on the plate and a sharper star, no flowers; the impact bursts into crimson crystal shards.
- **Everyone else**: the compass star and a prism crystal.
- Pastel prism palette (soft blue, periwinkle, peach, mint, pink) on a deep navy night-sky dim, slow glints over the plates, four-point sparkles when a number settles, and faint drifting "sparkles of memory". Motion respects the system's reduced-motion setting.

## Try it without rolling

Select the attacker, target one defender, then run this as a macro:

```js
game.modules.get("fu-clash").api.test();
```

It opens a small form: result (Hit / Miss), attack (slash, stab, smash, arrow, bullet, thrown, magic), and **Critical** / **Fumble** checkboxes, so you can preview the critical animation (longer number roll, bigger burst, doubled strike, "Critical" tag). To skip the form, pass options:

```js
game.modules.get("fu-clash").api.test({ outcome: "hit", kind: "smash", critical: true });
```

Or call it from code:

```js
game.modules.get("fu-clash").api.clash({
  attacker: tokenA, defender: tokenB,
  outcome: "hit",           // "hit" = attacker wins, "miss" = defender wins
  atkValue: 14, defValue: 10, defKey: "def",   // numbers shown on the plates
  critical: false, fumble: false,
});
```

## JB2A / Sequencer strike effect (v0.2.0)

Install **Sequencer** and a JB2A pack, then in *Module Settings* → FU Clash paste a Sequencer database path (e.g. one copied from Sequencer's Database Viewer, starting with `jb2a.`) into **Strike effect**. At the strike moment the module plays it with `new Sequence().effect().file(path)`, placed either **on the target** or **stretched from winner to loser**. If Sequencer is missing, the path is empty, or the path is not in the database, the built-in prism slash plays instead (the GM gets a one-time warning for an unknown path).

## Plug in your own attack animation

The built-in strike is a small lunge plus a prism slash (or the Sequencer effect above). To use Automated Animations / anything else instead:

```js
Hooks.on("fu-clash.attackAnimation", (ctx) => {
  // ctx.winner, ctx.loser, ctx.attacker, ctx.defender (Tokens), ctx.hit, ctx.critical, ctx.fumble
  ctx.handled = true;                       // skip the built-in strike
  ctx.promises.push(myAnimation(ctx));      // the clash waits for this (max 8 s)
});
```

## How it connects to the system

It listens to the system hook `projectfu.events.attack`, which fires on the roller's client after the Accuracy / Magic Check message is rendered and carries each target's `result` (`"hit"` / `"miss"`). That is the same result the system uses for its own Hit/Miss floating text.

## If a clash ever gets stuck

Every clash now has a safety net: an error inside an animation step, a camera pan that never finishes, or the 25 s watchdog all stop the clash, put the real tokens back, remove the plates and let the next clash play (the console shows `fu-clash | ...` with the reason).

## If no clash plays

Turn on *Log why a clash was skipped* (client setting), press F12 and attack again: the console prints `fu-clash | no clash: <reason>`, and every attack also logs which weapon type / category it read and whether it counted as melee or ranged. Usual reasons: the attack has more than one target, both tokens are friendly (disposition), the attacker token is not on the scene / not selected, or the module is switched off. An error such as `Cannot read properties of undefined (reading 'getWeaponReference')` in `weapon-rule-predicate.mjs` comes from a rule element of the system itself, not from this module.

## Development

`node --test tests/` runs the unit tests. `npx eslint scripts` (uses `eslint.config.mjs`) catches undeclared variables, which `node --check` cannot see.

## Known limits (v0.8.1)

- Ranged detection reads the attack's item; attacks with no item data count as melee.
- The system applies damage on its own timing, so the damage number can appear before the clash finishes.
- The Sequencer effect is drawn by Foundry under the clash sprites, so a big effect can be partly covered by the fighters. Not yet checked in a live world.
- Written against the system's current source (Foundry v13/v14). Not yet tested inside a live Foundry world.
