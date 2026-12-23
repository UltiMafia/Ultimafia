"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createNativeClassicCapZones = createNativeClassicCapZones;
exports.createNativeClassicWorld = createNativeClassicWorld;
/**
 * Unified native Classic discs and dynamic-map physics.
 *
 * Every live disc and map body is constructed in the single NativeWorld world.
 * Capture contacts, force/movement controls, one shared Step, capture progress,
 * extraction, OOB and death/respawn handling retain the original native order.
 * Match lifecycle, spawn dealing, scoring and presentation are intentionally
 * outside this renderer-free physics boundary.
 */
const native_world_1 = require("./native-world");
const safe_trig_1 = require("./safe-trig");
const DISC_FIELDS = new Set([
    'id',
    'x',
    'y',
    'xv',
    'yv',
    'angle',
    'angularVelocity',
    'radius',
    'energy',
    'heavy',
    'alive',
    'lhid',
    'lht',
    'sx',
    'sy',
    'sxv',
    'syv',
    'ni',
    'ds',
    'da',
    'vt',
    'swing',
]);
const OPTION_FIELDS = new Set([
    'simulate',
    'quality',
    'deltaMs',
    'stepScale',
    'fly',
    'noCollision',
    'balances',
    'teams',
    'teamCollision',
    'mode',
    'respawn',
    'radialBounds',
    'knownPlayerIds',
]);
const CANONICAL_DECIMAL_ID = /^(?:0|[1-9][0-9]*)$/;
const INPUT_LEFT = 1;
const INPUT_RIGHT = 2;
const INPUT_UP = 4;
const INPUT_DOWN = 8;
const INPUT_HEAVY = 16;
const INPUT_SECONDARY = 32;
const {
    ARROW_SPEED_BASE,
    ARROW_SPAWN_OFFSET,
    ARROW_MIN_ANGLE_SPEED,
    ARROW_LIFETIME,
    ARROW_HALF_WIDTH,
    ARROW_HALF_HEIGHT,
    ARROW_DENSITY,
    ARROW_FRICTION,
    ARROW_RESTITUTION,
    ARROW_FIRE_ENERGY,
    ARROW_ENERGY_RECHARGE,
} = require('../../bounceArrow');
exports.ARROW_ENERGY_RECHARGE = ARROW_ENERGY_RECHARGE;
const FOOT_HALF_WIDTH = 0.3;
const FOOT_HALF_HEIGHT = 0.2;
const FOOT_OFFSET_X = -1;
const FOOT_OFFSET_Y = 0;
const WING_DENSITY = 0.2;
const WING_FRICTION = 0.2;
const WING_RESTITUTION = 0.7;
const VTOL_IMPULSE = -0.8;
const VTOL_WEAK_IMPULSE = 0.2;
const PROJECTILE_FIELDS = new Set(['x', 'y', 'xv', 'yv', 'a', 'av', 'fte', 'did', 'shid', 'type', 'team', 'shootTeam']);
const VTOL_VT = Object.freeze({
    none: 0,
    left: 1,
    right: 2,
    both: 3,
    downboth: 4,
    downleft: 5,
    downright: 6,
});
function vtolMoveType(bits) {
    const up = (bits & INPUT_UP) !== 0;
    const down = (bits & INPUT_DOWN) !== 0;
    const left = (bits & INPUT_LEFT) !== 0;
    const right = (bits & INPUT_RIGHT) !== 0;
    if (up && left)
        return 'right';
    if (up && right)
        return 'left';
    if (up)
        return 'both';
    if (down && left)
        return 'downright';
    if (down && right)
        return 'downleft';
    if (down)
        return 'downboth';
    if (left && right)
        return 'both';
    if (left)
        return 'right';
    if (right)
        return 'left';
    return 'none';
}
function wrapDegrees(value) {
    return ((value % 360) + 360) % 360;
}
function invalid(reason) {
    throw new Error(`Invalid native Classic world input: ${reason}`);
}
function record(value, label) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        invalid(`${label} must be a plain object`);
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
        invalid(`${label} must be a plain object`);
    if (Object.getOwnPropertySymbols(value).length > 0)
        invalid(`${label} must not contain symbol fields`);
    return value;
}
function own(value, key, label) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor))
        invalid(`${label}.${key} must be an own data property`);
    return descriptor.value;
}
function has(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
}
function fields(value, allowed, label) {
    for (const key of Reflect.ownKeys(value)) {
        if (typeof key !== 'string' || !allowed.has(key))
            invalid(`${label} has unsupported field ${String(key)}`);
    }
}
function finite(value, label) {
    if (typeof value !== 'number' || !Number.isFinite(value))
        invalid(`${label} must be finite`);
    return value;
}
function integer(value, label) {
    if (!Number.isSafeInteger(value))
        invalid(`${label} must be a safe integer`);
    return value;
}
function boolean(value, label) {
    if (typeof value !== 'boolean')
        invalid(`${label} must be boolean`);
    return value;
}
function nonNegativeInteger(value, label) {
    const result = integer(value, label);
    if (result < 0)
        invalid(`${label} must be nonnegative`);
    return result;
}
function optionalNumber(raw, key, fallback, label) {
    return has(raw, key) ? finite(own(raw, key, label), `${label}.${key}`) : fallback;
}
function readDiscs(value, knownPlayerIds = [], mode = 'b') {
    if (!Array.isArray(value))
        invalid('discs must be an array');
    const seen = new Set();
    const discs = new Array(value.length);
    for (let index = 0; index < value.length; index++) {
        const entryDescriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (entryDescriptor === undefined)
            continue;
        if (!('value' in entryDescriptor))
            invalid(`discs[${index}] must be an own data property`);
        const entry = entryDescriptor.value;
        if (entry === undefined || entry === null)
            continue;
        const label = `discs[${index}]`;
        const raw = record(entry, label);
        fields(raw, DISC_FIELDS, label);
        const id = nonNegativeInteger(own(raw, 'id', label), `${label}.id`);
        if (id !== index)
            invalid(`${label}.id must equal its native sparse disc-table index ${index}`);
        if (seen.has(id))
            invalid(`duplicate disc id ${id}`);
        seen.add(id);
        const radius = finite(own(raw, 'radius', label), `${label}.radius`);
        if (radius <= 0)
            invalid(`${label}.radius must be positive`);
        const alive = boolean(own(raw, 'alive', label), `${label}.alive`);
        if (!alive)
            invalid(`${label}.alive=false must be represented by an omitted native disc-table entry`);
        const lht = integer(own(raw, 'lht', label), `${label}.lht`);
        if (lht < 0 || lht > 120)
            invalid(`${label}.lht must be in [0, 120]`);
        const ds = has(raw, 'ds') ? integer(own(raw, 'ds', label), `${label}.ds`) : 0;
        const da = optionalNumber(raw, 'da', 270, label);
        const vt = has(raw, 'vt') ? integer(own(raw, 'vt', label), `${label}.vt`) : 0;
        if (ds < 0 || ds > 100 || da < 0 || da >= 360 || vt < 0 || vt > 6)
            invalid(`${label} has invalid native mode state`);
        if ((ds !== 0 && mode !== 'ar' && mode !== 'ard') || (vt !== 0 && mode !== 'v'))
            invalid(`${label} has non-Classic draw/VTOL state`);
        const rawSwing = has(raw, 'swing') ? own(raw, 'swing', label) : undefined;
        let swing;
        if (rawSwing !== undefined) {
            const swingRecord = record(rawSwing, `${label}.swing`);
            fields(swingRecord, new Set(['b', 'p', 'l']), `${label}.swing`);
            const swingB = nonNegativeInteger(own(swingRecord, 'b', `${label}.swing`), `${label}.swing.b`);
            const swingP = own(swingRecord, 'p', `${label}.swing`);
            if (!Array.isArray(swingP) || swingP.length !== 2)
                invalid(`${label}.swing.p must contain two numbers`);
            const swingL = finite(own(swingRecord, 'l', `${label}.swing`), `${label}.swing.l`);
            if (swingL < 0)
                invalid(`${label}.swing.l must be nonnegative`);
            swing = {
                b: swingB,
                p: [finite(swingP[0], `${label}.swing.p[0]`), finite(swingP[1], `${label}.swing.p[1]`)],
                l: swingL,
            };
        }
        const x = finite(own(raw, 'x', label), `${label}.x`);
        const y = finite(own(raw, 'y', label), `${label}.y`);
        const xv = finite(own(raw, 'xv', label), `${label}.xv`);
        const yv = finite(own(raw, 'yv', label), `${label}.yv`);
        const ni = has(raw, 'ni') ? boolean(own(raw, 'ni', label), `${label}.ni`) : false;
        discs[index] = {
            id,
            x,
            y,
            xv,
            yv,
            angle: finite(own(raw, 'angle', label), `${label}.angle`),
            angularVelocity: finite(own(raw, 'angularVelocity', label), `${label}.angularVelocity`),
            radius,
            energy: finite(own(raw, 'energy', label), `${label}.energy`),
            heavy: boolean(own(raw, 'heavy', label), `${label}.heavy`),
            alive,
            lhid: integer(own(raw, 'lhid', label), `${label}.lhid`),
            lht,
            sx: optionalNumber(raw, 'sx', x, label),
            sy: optionalNumber(raw, 'sy', y, label),
            sxv: optionalNumber(raw, 'sxv', xv, label),
            syv: optionalNumber(raw, 'syv', yv, label),
            ni,
            ds,
            da,
            vt,
            ...(swing === undefined ? {} : { swing }),
        };
    }
    for (const disc of discs) {
        if (!disc)
            continue;
        if (disc.lhid !== -1 && ((!seen.has(disc.lhid) && !knownPlayerIds.includes(disc.lhid)) || disc.lhid === disc.id)) {
            invalid(`disc ${disc.id}.lhid must be -1 or another player known at round entry`);
        }
    }
    return discs;
}
function readNumericArray(value, label, balances) {
    if (!Array.isArray(value))
        invalid(`${label} must be an array`);
    const output = [];
    for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (descriptor === undefined) {
            if (balances)
                output[index] = 0;
            continue;
        }
        if (!('value' in descriptor))
            invalid(`${label}[${index}] must be an own data property`);
        const entry = integer(descriptor.value, `${label}[${index}]`);
        if (balances && (entry < -100 || entry > 100))
            invalid(`${label}[${index}] must be in [-100, 100]`);
        output[index] = entry;
    }
    return output;
}
function readOptions(value) {
    const raw = value === undefined ? {} : record(value, 'options');
    fields(raw, OPTION_FIELDS, 'options');
    const rawMode = has(raw, 'mode') ? own(raw, 'mode', 'options') : 'b';
    if (rawMode !== 'b' &&
        rawMode !== 'sp' &&
        rawMode !== 'bs' &&
        rawMode !== 'ar' &&
        rawMode !== 'ard' &&
        rawMode !== 'v')
        invalid('only Classic mode b, Arrow modes ar/ard, Grapple mode sp, Simple mode bs and VTOL mode v are supported');
    const quality = has(raw, 'quality') ? own(raw, 'quality', 'options') : 1;
    if (quality !== 1 && quality !== 2)
        invalid('options.quality must be 1 or 2');
    const deltaMs = optionalNumber(raw, 'deltaMs', 30, 'options');
    if (deltaMs === 0)
        invalid('options.deltaMs must be nonzero');
    const stepScale = has(raw, 'stepScale') ? integer(own(raw, 'stepScale', 'options'), 'options.stepScale') : 1;
    if (stepScale < 1 || stepScale > 120)
        invalid('options.stepScale must be in [1, 120]');
    return {
        simulate: has(raw, 'simulate') ? boolean(own(raw, 'simulate', 'options'), 'options.simulate') : undefined,
        quality,
        deltaMs,
        stepScale,
        fly: has(raw, 'fly') ? boolean(own(raw, 'fly', 'options'), 'options.fly') : false,
        noCollision: has(raw, 'noCollision') ? boolean(own(raw, 'noCollision', 'options'), 'options.noCollision') : false,
        balances: has(raw, 'balances') ? readNumericArray(own(raw, 'balances', 'options'), 'options.balances', true) : [],
        teams: has(raw, 'teams') ? readNumericArray(own(raw, 'teams', 'options'), 'options.teams', false) : [],
        teamCollision: has(raw, 'teamCollision')
            ? boolean(own(raw, 'teamCollision', 'options'), 'options.teamCollision')
            : false,
        respawn: has(raw, 'respawn') ? boolean(own(raw, 'respawn', 'options'), 'options.respawn') : false,
        radialBounds: has(raw, 'radialBounds')
            ? boolean(own(raw, 'radialBounds', 'options'), 'options.radialBounds')
            : true,
        knownPlayerIds: has(raw, 'knownPlayerIds')
            ? readNumericArray(own(raw, 'knownPlayerIds', 'options'), 'options.knownPlayerIds', false)
            : [],
        mode: rawMode,
    };
}
function readInputs(value, discs, mode) {
    const raw = record(value, 'inputs');
    const known = new Set(discs.filter((disc) => disc !== undefined).map((disc) => disc.id));
    const inputs = new Map();
    const allowSecondary = mode === 'sp' || mode === 'ar' || mode === 'ard';
    for (const key of Object.getOwnPropertyNames(raw)) {
        if (!CANONICAL_DECIMAL_ID.test(key))
            invalid(`input key ${JSON.stringify(key)} is not a canonical decimal disc id`);
        const id = Number(key);
        if (!known.has(id))
            invalid(`input for unknown disc ${key}`);
        const bits = integer(own(raw, key, 'inputs'), `inputs.${key}`);
        if (bits < 0 || bits > 63)
            invalid(`inputs.${key} must be in [0, 63]`);
        if ((bits & INPUT_SECONDARY) !== 0 && !allowSecondary)
            invalid(`inputs.${key} uses secondary input, which modes b, bs and v do not support`);
        inputs.set(id, bits);
    }
    for (const disc of discs)
        if (disc && !inputs.has(disc.id))
            invalid(`missing input for disc ${disc.id}`);
    return inputs;
}
function readAuthoredZone(value, index) {
    const label = `frame.authoredCapZones[${index}]`;
    const raw = record(value, label);
    fields(raw, new Set(['ty', 'l', 'i', 'n']), label);
    const ty = integer(own(raw, 'ty', label), `${label}.ty`);
    if (ty < 1 || ty > 5)
        invalid(`${label}.ty must be in [1, 5]`);
    const l = finite(own(raw, 'l', label), `${label}.l`);
    if (l < 0)
        invalid(`${label}.l must be nonnegative`);
    if (has(raw, 'n') && typeof own(raw, 'n', label) !== 'string')
        invalid(`${label}.n must be a string`);
    return { ty, l, i: integer(own(raw, 'i', label), `${label}.i`), ...(has(raw, 'n') ? { n: raw.n } : {}) };
}
/** Reproduce createNewState's cap-state creation, including duplicate/missing fixture handling. */
function createNativeClassicCapZones(authored, physics) {
    if (!Array.isArray(authored))
        invalid('authored cap zones must be an array');
    const output = [];
    const seen = new Set();
    for (let index = 0; index < authored.length; index++) {
        const zone = readAuthoredZone(authored[index], index);
        if (seen.has(zone.i) || !physics.fixtures[zone.i])
            continue;
        seen.add(zone.i);
        output.push({ ty: zone.ty, p: 0, l: zone.l * 30, i: zone.i, o: -1, ot: -1, f: -1 });
    }
    return output;
}
function readLiveZones(value, fixtures) {
    if (!Array.isArray(value))
        invalid('frame.capZones must be an array');
    const seen = new Set();
    return value.map((entry, index) => {
        const label = `frame.capZones[${index}]`;
        const raw = record(entry, label);
        fields(raw, new Set(['ty', 'p', 'l', 'i', 'o', 'ot', 'f']), label);
        const ty = integer(own(raw, 'ty', label), `${label}.ty`);
        if (ty < 1 || ty > 5)
            invalid(`${label}.ty must be in [1, 5]`);
        const i = integer(own(raw, 'i', label), `${label}.i`);
        if (seen.has(i))
            invalid(`${label}.i duplicates fixture ${i}`);
        if (!fixtures[i])
            invalid(`${label}.i references missing fixture ${i}`);
        seen.add(i);
        const p = finite(own(raw, 'p', label), `${label}.p`);
        const l = finite(own(raw, 'l', label), `${label}.l`);
        if (p < 0 || l < 0)
            invalid(`${label}.p/l must be nonnegative`);
        const f = integer(own(raw, 'f', label), `${label}.f`);
        if (f < -1 || f > 20)
            invalid(`${label}.f must be in [-1, 20]`);
        return {
            ty,
            p,
            l,
            i,
            o: integer(own(raw, 'o', label), `${label}.o`),
            ot: integer(own(raw, 'ot', label), `${label}.ot`),
            f,
        };
    });
}
function readProjectiles(value, label) {
    if (!Array.isArray(value))
        invalid(`${label} must be an array`);
    return value.map((entry, index) => {
        const item = `${label}[${index}]`;
        if (entry === undefined)
            return undefined;
        const raw = record(entry, item);
        fields(raw, PROJECTILE_FIELDS, item);
        if (own(raw, 'type', item) !== 'arrow')
            invalid(`${item}.type is unsupported`);
        const hasDid = has(raw, 'did');
        const hasShid = has(raw, 'shid');
        if (hasDid === hasShid)
            invalid(`${item} must provide exactly one of did or shid`);
        const did = nonNegativeInteger(hasDid ? own(raw, 'did', item) : own(raw, 'shid', item), `${item}.did`);
        const hasTeam = has(raw, 'team');
        const hasShootTeam = has(raw, 'shootTeam');
        if (hasTeam && hasShootTeam)
            invalid(`${item} must not provide both team and shootTeam`);
        const team = hasTeam
            ? integer(own(raw, 'team', item), `${item}.team`)
            : hasShootTeam
                ? integer(own(raw, 'shootTeam', item), `${item}.shootTeam`)
                : 0;
        return {
            x: finite(own(raw, 'x', item), `${item}.x`),
            y: finite(own(raw, 'y', item), `${item}.y`),
            a: finite(own(raw, 'a', item), `${item}.a`),
            av: finite(own(raw, 'av', item), `${item}.av`),
            did,
            xv: finite(own(raw, 'xv', item), `${item}.xv`),
            yv: finite(own(raw, 'yv', item), `${item}.yv`),
            fte: nonNegativeInteger(own(raw, 'fte', item), `${item}.fte`),
            type: 'arrow',
            team,
        };
    });
}
function readFrame(value, physics, mode) {
    const raw = value === undefined ? {} : record(value, 'frame');
    fields(raw, new Set(['capZones', 'authoredCapZones', 'projectiles']), 'frame');
    if (has(raw, 'capZones') && has(raw, 'authoredCapZones'))
        invalid('frame.capZones and authoredCapZones are mutually exclusive');
    const rawProjectiles = has(raw, 'projectiles') ? own(raw, 'projectiles', 'frame') : undefined;
    const projectiles = rawProjectiles === undefined ? [] : readProjectiles(rawProjectiles, 'frame.projectiles');
    if (projectiles.length > 0 && mode !== 'ar' && mode !== 'ard') {
        invalid('frame.projectiles are only valid in Arrow modes ar and ard');
    }
    const capZones = has(raw, 'authoredCapZones')
        ? createNativeClassicCapZones(own(raw, 'authoredCapZones', 'frame'), physics)
        : has(raw, 'capZones')
            ? readLiveZones(own(raw, 'capZones', 'frame'), physics.fixtures)
            : [];
    return { capZones, projectiles };
}
const BASE_DENSITY = 1 / Math.PI;
const SHAKE_AMOUNT = 0.012;
const SHAKE_LIMIT = 40;
function canonicalRadius(balance) {
    return 1 + Math.max(Math.min((balance ?? 0) / 100, 1), -0.95);
}
// Bounce: custom editor arenas can resize the view and set map gravity.
function createNativeClassicWorld({ gravity = 20, width = 730, height = 500 } = {}) {
    const nativeWorld = (0, native_world_1.createNativeWorld)(gravity);
    let disposed = false;
    function step(rawPhysics, rawDiscs, rawInputs, rawOptions = {}, rawFrame) {
        if (disposed)
            throw new Error('Native Classic world instance has been disposed');
        // The map seam performs its own strict normalization/cloning before build.
        const options = readOptions(rawOptions);
        const discs = readDiscs(rawDiscs, options.knownPlayerIds, options.mode);
        const inputs = readInputs(rawInputs, discs, options.mode);
        const { capZones, projectiles } = readFrame(rawFrame, rawPhysics, options.mode);
        if (rawPhysics.ftu !== undefined &&
            options.simulate !== undefined &&
            options.simulate !== (rawPhysics.ftu === -1)) {
            invalid('options.simulate must agree with physics.ftu; omit it to use the native countdown gate');
        }
        const simulate = options.simulate ?? rawPhysics.ftu === -1;
        for (const body of rawPhysics.bodies) {
            if (body?.fz.on) {
                // Active force zones are applied at contact time by the BeginContact
                // listener (original :4940-4995); no static rejection is required.
            }
        }
        for (const disc of discs) {
            if (!disc)
                continue;
            if (disc.lht !== 0)
                disc.lht--;
            if (disc.lht === 0)
                disc.lhid = -1;
        }
        const sorted = discs.filter((disc) => disc !== undefined).sort((a, b) => a.id - b.id);
        const byId = new Map(sorted.map((disc) => [disc.id, disc]));
        const isArrowMode = options.mode === 'ar' || options.mode === 'ard';
        const releasedArrows = [];
        if (simulate && isArrowMode) {
            for (const disc of sorted) {
                const bits = inputs.get(disc.id);
                if (disc.alive && (bits & INPUT_SECONDARY) === 0 && disc.ds > 0) {
                    const angle = disc.da * (Math.PI / 180);
                    const speed = ARROW_SPEED_BASE + disc.ds;
                    releasedArrows.push({
                        x: disc.x + (0, safe_trig_1.safeCos)(angle) * ARROW_SPAWN_OFFSET,
                        y: disc.y + (0, safe_trig_1.safeSin)(angle) * ARROW_SPAWN_OFFSET,
                        a: angle,
                        av: 0,
                        did: disc.id,
                        xv: (0, safe_trig_1.safeCos)(angle) * speed,
                        yv: (0, safe_trig_1.safeSin)(angle) * speed,
                        fte: ARROW_LIFETIME,
                        type: 'arrow',
                        team: options.teams[disc.id] ?? 1,
                    });
                }
            }
        }
        const releasedIds = new Set(releasedArrows.map((arrow) => arrow.did));
        let carrier;
        const physics = nativeWorld.stepWith(rawPhysics, {
            simulate: options.simulate,
            quality: options.quality,
            deltaMs: options.deltaMs,
            stepScale: options.stepScale,
        }, {
            build(context) {
                const B = context.backend;
                const Vec2 = B.Common.Math.b2Vec2;
                const bodies = new Map();
                const radii = new Map();
                const energies = new Map();
                carrier = {
                    bodies,
                    radii,
                    energies,
                    arrowDrawStates: new Map(),
                    projectileBodies: new Map(),
                    projectileRecords: new Map(),
                    arrowContacts: [],
                    outputProjectiles: [],
                    capZones,
                    capZoneContacts: [],
                    capZoneTeamGoals: [],
                    contacts: [],
                    instantWin: [],
                    deathCauses: new Map(),
                    arrowKilledDiscs: new Set(),
                    output: [],
                    deaths: [],
                    retainedSwings: new Set(),
                    firedSwings: new Set(),
                    swingCollideDestroyEvents: [],
                    vtolMoves: new Map(),
                    shakeVector: { x: 0, y: 0 },
                };
                const listener = new B.Dynamics.b2ContactListener();
                listener.BeginContact = (contact) => {
                    const fixtureA = contact.GetFixtureA();
                    const fixtureB = contact.GetFixtureB();
                    const dataA = fixtureA.GetUserData();
                    const dataB = fixtureB.GetUserData();
                    const bodyA = fixtureA.GetBody().GetUserData();
                    const bodyB = fixtureB.GetBody().GetUserData();
                    for (let pass = 0; pass < 2; pass++) {
                        const body = pass === 0 ? bodyA : bodyB;
                        const other = pass === 0 ? bodyB : bodyA;
                        const subjectData = pass === 0 ? dataA : dataB;
                        const otherData = pass === 0 ? dataB : dataA;
                        if (body?.type === 'disc' && other?.type === 'phys' && otherData?.death === true) {
                            carrier.deathCauses.set(body.arrayID, 1);
                        }
                        if (body?.type === 'disc' && other?.type === 'phys' && otherData?.capzone === true) {
                            if (otherData.capType === 1 && subjectData?.type === 'discbody') {
                                carrier.capZoneContacts.push({
                                    zone: otherData.capID,
                                    fixtureId: otherData.arrayID,
                                    disc: body.arrayID,
                                });
                                const zone = otherData.capID;
                                const team = body.team;
                                const byTeam = carrier.contacts[zone] ?? (carrier.contacts[zone] = []);
                                const entry = byTeam[team] ?? (byTeam[team] = { count: 0, players: [] });
                                entry.count++;
                                entry.players.push(body.arrayID);
                                contact.SetEnabled(false);
                            }
                            else if (subjectData?.type === 'discwing') {
                                // Native listener disables VTOL wing contacts on cap-zone
                                // fixtures; wings never feed the timed-cap collection.
                                contact.SetEnabled(false);
                            }
                        }
                        if (body?.type === 'arrow' && other?.type === 'phys' && otherData?.capzone === true) {
                            contact.SetEnabled(false);
                        }
                        if (body?.type === 'phys' &&
                            other?.type === 'phys' &&
                            otherData?.capzone === true &&
                            otherData.capType !== 1) {
                            carrier.capZoneTeamGoals.push({ zone: otherData.capID, team: otherData.capType });
                            carrier.instantWin[otherData.capType] = true;
                            contact.SetEnabled(false);
                        }
                        if (body?.type === 'disc' && other?.type === 'disc') {
                            const first = byId.get(body.arrayID);
                            const second = byId.get(other.arrayID);
                            if (options.noCollision || (options.teamCollision && body.team === other.team)) {
                                contact.SetEnabled(false);
                            }
                            else if (first && second) {
                                // Native (4899-4903): a swinging disc loses its swing on any
                                // enabled disc-disc contact; the retention gate consumes it.
                                // The native check reads stepDiscs[i].swing — the retained
                                // boolean (swing object present AND action2 held this tick).
                                if (first.swing !== undefined && carrier.retainedSwings.has(first.id))
                                    carrier.swingCollideDestroyEvents.push(first.id);
                                if (second.swing !== undefined && carrier.retainedSwings.has(second.id))
                                    carrier.swingCollideDestroyEvents.push(second.id);
                                first.lhid = second.id;
                                second.lhid = first.id;
                                first.lht = 120;
                                second.lht = 120;
                            }
                        }
                        if (body?.type === 'arrow') {
                            if (other?.type === 'disc') {
                                const hitDisc = byId.get(other.arrayID);
                                if (other.arrayID === body.discID ||
                                    (options.teamCollision && hitDisc && (options.teams[hitDisc.id] ?? 1) === body.team)) {
                                    contact.SetEnabled(false);
                                    continue;
                                }
                                body.hitDiscsThisStep.push(other.arrayID);
                                carrier.arrowContacts.push({ projectile: body.arrayID, disc: other.arrayID, world: false });
                                if (options.mode === 'ard') {
                                    carrier.deathCauses.set(other.arrayID, 1);
                                    carrier.arrowKilledDiscs.add(other.arrayID);
                                }
                            }
                            else {
                                body.hitWorldThisStep = true;
                                carrier.arrowContacts.push({ projectile: body.arrayID, disc: null, world: true });
                            }
                        }
                        // Active force zone: original :4940-4995. The fz carrier is read
                        // from this step's input physics exactly as the original reads
                        // inputState.physics.bodies[bodyId].fz; the angle and radial
                        // origin likewise come from the input body, not the live handle.
                        if (body?.type === 'phys') {
                            const inputBody = context.physics.bodies[body.arrayID];
                            const zone = inputBody?.fz;
                            if (zone?.on === true) {
                                contact.SetEnabled(false);
                                const otherBodyHandle = pass === 0 ? fixtureB.GetBody() : fixtureA.GetBody();
                                const power = new Vec2(zone.x, zone.y);
                                if (zone.t === 1) {
                                    const cos = (0, safe_trig_1.safeCos)(inputBody.a);
                                    const sin = (0, safe_trig_1.safeSin)(inputBody.a);
                                    const adjustedX = power.x * cos - power.y * sin;
                                    const adjustedY = power.x * sin + power.y * cos;
                                    power.x = adjustedX;
                                    power.y = adjustedY;
                                }
                                if (zone.t === 2 || zone.t === 3) {
                                    const coefficient = zone.t === 2 ? -zone.cf : zone.cf;
                                    const vector = new Vec2(inputBody.p[0] - otherBodyHandle.GetPosition().x, inputBody.p[1] - otherBodyHandle.GetPosition().y);
                                    vector.Normalize();
                                    vector.Multiply(coefficient);
                                    power.x = vector.x;
                                    power.y = vector.y;
                                }
                                if ((other?.type === 'disc' && zone.d) ||
                                    (other?.type === 'arrow' && zone.a) ||
                                    (other?.type === 'phys' && zone.p)) {
                                    otherBodyHandle.ApplyForce(power, otherBodyHandle.GetWorldCenter());
                                }
                            }
                        }
                    }
                };
                // Native PostSolve (5027-5044): disc/phys contacts accumulate the
                // normal impulse on the disc body's userData; disc/disc never does.
                // Every contact involving a disc also adds a clamped screen-shake
                // vector from the manifold normal and impulse.
                listener.PostSolve = (contact, impulse) => {
                    const bodyA = contact.GetFixtureA().GetBody();
                    const bodyB = contact.GetFixtureB().GetBody();
                    const dataA = bodyA.GetUserData();
                    const dataB = bodyB.GetUserData();
                    const normalImpulse = impulse.normalImpulses[0];
                    if (dataA?.type === 'disc' && dataB?.type === 'phys')
                        dataA.impulsesThisStep += normalImpulse;
                    else if (dataA?.type === 'phys' && dataB?.type === 'disc')
                        dataB.impulsesThisStep += normalImpulse;
                    if (dataA?.type !== 'disc' && dataB?.type !== 'disc')
                        return;
                    let multiplier = 1;
                    let reverse = false;
                    if (dataA?.type === 'disc' && dataB?.type === 'disc') {
                        multiplier = 3;
                    }
                    else if ((dataA?.type === 'disc' && dataB?.type === 'arrow') ||
                        (dataA?.type === 'arrow' && dataB?.type === 'disc')) {
                        multiplier = 6;
                    }
                    else {
                        // Native reverses the impulse when the physical fixture is a
                        // circle (b2ShapeType.e_circleShape === 0), not for static bodies.
                        if (dataA?.type === 'phys' && contact.GetFixtureA().GetShape().GetType() === 0)
                            reverse = true;
                        if (dataB?.type === 'phys' && contact.GetFixtureB().GetShape().GetType() === 0)
                            reverse = true;
                    }
                    const scale = normalImpulse * SHAKE_AMOUNT * multiplier;
                    const worldManifold = new B.Collision.b2WorldManifold();
                    contact.GetWorldManifold(worldManifold);
                    // Native subtracts the two offset manifold points: -2 * normal * scale.
                    let shakeX = worldManifold.m_normal.x * scale * -2;
                    let shakeY = worldManifold.m_normal.y * scale * -2;
                    shakeX = Math.max(-SHAKE_LIMIT, Math.min(SHAKE_LIMIT, shakeX));
                    shakeY = Math.max(-SHAKE_LIMIT, Math.min(SHAKE_LIMIT, shakeY));
                    if (reverse) {
                        shakeX = -shakeX;
                        shakeY = -shakeY;
                    }
                    carrier.shakeVector.x += shakeX;
                    carrier.shakeVector.y += shakeY;
                };
                context.world.SetContactListener(listener);
                for (const disc of sorted) {
                    if (!disc.alive)
                        continue;
                    const bits = inputs.get(disc.id);
                    const heavy = (bits & INPUT_HEAVY) !== 0;
                    const radius = canonicalRadius(options.balances[disc.id]);
                    // Read pre-step draw state before advancing ds so first charge tick still moves.
                    const arrowDrawing = isArrowMode && disc.ds !== 0;
                    carrier.arrowDrawStates.set(disc.id, arrowDrawing);
                    // Native swing retention (5221-5226): the joint is rebuilt only while
                    // the input state carries a swing and the previous input held action2.
                    const retainedSwing = options.mode === 'sp' && disc.swing !== undefined && (bits & INPUT_SECONDARY) !== 0;
                    if (retainedSwing)
                        carrier.retainedSwings.add(disc.id);
                    let energy = disc.energy;
                    if (options.mode === 'sp') {
                        // Native grapple energy (5246-5267), applied before the fire gate.
                        if (retainedSwing) {
                            energy = Math.max(0, energy - 4);
                            if (energy < 500) {
                                energy = 0;
                                disc.swing = undefined;
                            }
                        }
                        else {
                            energy = Math.min(1000, energy + 3);
                        }
                    }
                    else if (isArrowMode) {
                        // Native arrow recharge (7356-7361): requires ftu == -1 and ar/ard only.
                        if (simulate)
                            energy = Math.min(1000, energy + ARROW_ENERGY_RECHARGE);
                    }
                    else if (options.mode !== 'bs') {
                        // Native heavy meter (5228-5244) applies only to modes b and v;
                        // Simple mode bs has no drain/recharge branch, so energy is frozen.
                        energy = heavy ? Math.max(0, disc.energy - 10) : Math.min(1000, disc.energy + 5);
                    }
                    if (releasedIds.has(disc.id)) {
                        energy = ARROW_FIRE_ENERGY;
                        disc.ds = 0;
                    }
                    if (simulate && isArrowMode && (bits & INPUT_SECONDARY) !== 0 && energy === 1000) {
                        if (disc.ds < 100)
                            disc.ds = disc.ds + 1;
                        if ((bits & INPUT_LEFT) !== 0)
                            disc.da = wrapDegrees(disc.da - 5);
                        if ((bits & INPUT_RIGHT) !== 0)
                            disc.da = wrapDegrees(disc.da + 5);
                    }
                    if (options.mode === 'v' && simulate) {
                        const move = vtolMoveType(bits);
                        carrier.vtolMoves.set(disc.id, move);
                        disc.vt = VTOL_VT[move];
                    }
                    // Native heavy density (5276-5289) requires a1 && mo != "bs" && ds == 0.
                    const density = heavy && !arrowDrawing && options.mode !== 'bs'
                        ? BASE_DENSITY + 3.7 * (energy / 1000) * BASE_DENSITY
                        : BASE_DENSITY;
                    radii.set(disc.id, radius);
                    energies.set(disc.id, energy);
                    const definition = new B.Dynamics.b2BodyDef();
                    definition.type = B.Dynamics.b2Body.b2_dynamicBody;
                    definition.position.Set(disc.x, disc.y);
                    definition.fixedRotation = options.mode !== 'v';
                    definition.linearDamping = 0.01;
                    definition.linearVelocity.Set(disc.xv, disc.yv);
                    definition.angularVelocity = disc.angularVelocity;
                    definition.angle = disc.angle;
                    definition.angularDamping = 3.4;
                    definition.bullet = true;
                    definition.userData = {
                        type: 'disc',
                        arrayID: disc.id,
                        team: options.teams[disc.id] ?? 1,
                        impulsesThisStep: 0,
                    };
                    const body = context.world.CreateBody(definition);
                    const fixture = new B.Dynamics.b2FixtureDef();
                    fixture.shape = new B.Collision.Shapes.b2CircleShape(radius);
                    fixture.density = density;
                    fixture.friction = 0.001337;
                    fixture.restitution = 0.95;
                    fixture.filter.categoryBits = 1;
                    fixture.filter.maskBits = 0xffff;
                    fixture.filter.groupIndex = 0;
                    fixture.userData = { type: 'discbody' };
                    body.CreateFixture(fixture);
                    if (options.mode === 'v') {
                        for (const offsetX of [FOOT_OFFSET_X, -FOOT_OFFSET_X]) {
                            const wing = new B.Dynamics.b2FixtureDef();
                            const wingShape = new B.Collision.Shapes.b2PolygonShape();
                            wingShape.SetAsOrientedBox(FOOT_HALF_WIDTH * radius, FOOT_HALF_HEIGHT * radius, new Vec2(offsetX * radius, FOOT_OFFSET_Y * radius), 0);
                            wing.shape = wingShape;
                            wing.density = WING_DENSITY;
                            wing.friction = WING_FRICTION;
                            wing.restitution = WING_RESTITUTION;
                            wing.filter.categoryBits = 1;
                            wing.filter.maskBits = 0xffff;
                            wing.filter.groupIndex = 0;
                            wing.userData = { type: 'discwing' };
                            body.CreateFixture(wing);
                        }
                    }
                    body.SetLinearVelocity(new Vec2(disc.xv, disc.yv));
                    bodies.set(disc.id, body);
                }
                return carrier;
            },
            afterMap(context) {
                for (let zone = 0; zone < carrier.capZones.length; zone++) {
                    const state = carrier.capZones[zone];
                    const fixture = context.fixtures[state.i];
                    // Initial cap creation excludes missing fixtures. np fixtures have no
                    // handle and therefore cannot be tagged or produce contact events.
                    if (!fixture)
                        continue;
                    Object.assign(fixture.GetUserData(), { capzone: true, capID: zone, capType: state.ty, fixtureID: state.i });
                }
                // Native grapple joint rebuild (5947-5989): only for a retained swing
                // (stepDiscs[i].swing — swing object present AND action2 held this
                // tick), the distance joint is re-created each tick from the persisted
                // attachment. The anchor rides the map body's current transform; the
                // slack/taut frequency selection uses the live disc/anchor separation.
                if (options.mode === 'sp') {
                    const Vec2 = context.backend.Common.Math.b2Vec2;
                    const DistanceJointDef = context.backend.Dynamics.Joints.b2DistanceJointDef;
                    for (const disc of sorted) {
                        if (!disc.alive || disc.swing === undefined || !carrier.retainedSwings.has(disc.id))
                            continue;
                        const discBody = carrier.bodies.get(disc.id);
                        const targetBody = context.bodies[disc.swing.b];
                        if (discBody === undefined || targetBody === undefined)
                            continue;
                        const anchorWorld = targetBody.GetWorldPoint(new Vec2(disc.swing.p[0], disc.swing.p[1]));
                        const discPosition = discBody.GetPosition();
                        const distanceFromPlayer = Math.sqrt((discPosition.x - anchorWorld.x) ** 2 + (discPosition.y - anchorWorld.y) ** 2);
                        const jointDefinition = new DistanceJointDef();
                        jointDefinition.bodyA = discBody;
                        jointDefinition.bodyB = targetBody;
                        jointDefinition.localAnchorA.Set(0, 0);
                        jointDefinition.localAnchorB.Set(disc.swing.p[0], disc.swing.p[1]);
                        jointDefinition.length = disc.swing.l;
                        jointDefinition.frequencyHz = distanceFromPlayer < disc.swing.l ? 0.01 : 2;
                        jointDefinition.dampingRatio = 0;
                        jointDefinition.collideConnected = true;
                        context.world.CreateJoint(jointDefinition);
                    }
                }
            },
            buildProjectiles(context) {
                if (projectiles.length === 0)
                    return;
                const B = context.backend;
                const Vec2 = B.Common.Math.b2Vec2;
                const Body = B.Dynamics.b2Body;
                const BodyDef = B.Dynamics.b2BodyDef;
                const FixtureDef = B.Dynamics.b2FixtureDef;
                const PolygonShape = B.Collision.Shapes.b2PolygonShape;
                for (let index = 0; index < projectiles.length; index++) {
                    const arrow = projectiles[index];
                    // Native rebuilds every non-null state.projectiles[i] slot (including fte === 0 for its final physics tick)
                    // before post-step serialization drops records whose userData.fte <= 0.
                    if (!arrow)
                        continue;
                    const definition = new BodyDef();
                    definition.type = Body.b2_dynamicBody;
                    definition.position.Set(arrow.x, arrow.y);
                    const velocity = new Vec2(arrow.xv, arrow.yv);
                    if (velocity.Length() > ARROW_MIN_ANGLE_SPEED) {
                        definition.angle = (0, safe_trig_1.safeATan2)(arrow.yv, arrow.xv);
                        definition.angularVelocity = 0;
                    }
                    else {
                        definition.angle = arrow.a;
                        definition.angularVelocity = arrow.av;
                    }
                    definition.angularDamping = 0;
                    definition.bullet = true;
                    definition.userData = {
                        type: arrow.type,
                        arrayID: index,
                        discID: arrow.did,
                        hitDiscsThisStep: [],
                        hitWorldThisStep: false,
                        destroyThisStep: false,
                        team: arrow.team,
                        fte: arrow.fte,
                    };
                    const body = context.world.CreateBody(definition);
                    const shape = new PolygonShape();
                    shape.SetAsOrientedBox(ARROW_HALF_WIDTH, ARROW_HALF_HEIGHT, new Vec2(0, 0), 0);
                    const fixture = new FixtureDef();
                    fixture.shape = shape;
                    fixture.density = ARROW_DENSITY;
                    fixture.friction = ARROW_FRICTION;
                    fixture.restitution = ARROW_RESTITUTION;
                    fixture.isSensor = false;
                    fixture.userData = { type: arrow.type, arrayID: index };
                    body.CreateFixture(fixture);
                    body.SetLinearVelocity(velocity);
                    carrier.projectileBodies.set(index, body);
                    carrier.projectileRecords.set(index, definition.userData);
                }
            },
            beforeStep(context) {
                if (!context.options.simulate)
                    return;
                const Vec2 = context.backend.Common.Math.b2Vec2;
                for (const disc of sorted) {
                    const body = carrier.bodies.get(disc.id);
                    if (!body)
                        continue;
                    const bits = inputs.get(disc.id);
                    const radius = carrier.radii.get(disc.id);
                    const radiusSquared = (Math.PI * radius * radius) / (Math.PI * 1 * 1);
                    if (options.mode !== 'v' && !carrier.arrowDrawStates.get(disc.id)) {
                        const maximum = (options.fly ? 20 : 12) * radiusSquared;
                        const force = new Vec2(0, 0);
                        if ((bits & INPUT_UP) !== 0)
                            force.y = -maximum;
                        else if ((bits & INPUT_DOWN) !== 0)
                            force.y = maximum;
                        if ((bits & INPUT_LEFT) !== 0)
                            force.x = -maximum;
                        else if ((bits & INPUT_RIGHT) !== 0)
                            force.x = maximum;
                        if ((bits & INPUT_HEAVY) !== 0)
                            force.Multiply(0.7);
                        body.ApplyForce(force, body.GetWorldCenter());
                    }
                    if (options.mode === 'v') {
                        // Native VTOL thrust (classic-physics.ts:1208-1233): the lever
                        // arm intentionally uses radiusSquared, not radius.
                        const move = carrier.vtolMoves.get(disc.id) ?? 'none';
                        if (move !== 'none') {
                            const down = move === 'downboth' || move === 'downleft' || move === 'downright';
                            const strength = (down ? -VTOL_IMPULSE : VTOL_IMPULSE) * radiusSquared;
                            const weakStrength = strength * VTOL_WEAK_IMPULSE;
                            const fullImpulse = body.GetWorldVector(new Vec2(0, strength));
                            const weakImpulse = body.GetWorldVector(new Vec2(0, weakStrength));
                            const leftPoint = body.GetWorldPoint(new Vec2(FOOT_OFFSET_X * radiusSquared, FOOT_OFFSET_Y * radiusSquared));
                            const rightPoint = body.GetWorldPoint(new Vec2(-FOOT_OFFSET_X * radiusSquared, FOOT_OFFSET_Y * radiusSquared));
                            if (move === 'both' || move === 'downboth') {
                                body.ApplyImpulse(fullImpulse, leftPoint);
                                body.ApplyImpulse(fullImpulse, rightPoint);
                            }
                            else if (move === 'left' || move === 'downright') {
                                body.ApplyImpulse(fullImpulse, leftPoint);
                                body.ApplyImpulse(weakImpulse, rightPoint);
                            }
                            else {
                                body.ApplyImpulse(weakImpulse, leftPoint);
                                body.ApplyImpulse(fullImpulse, rightPoint);
                            }
                        }
                    }
                    if ((bits & 4) !== 0 && Math.abs(body.GetLinearVelocity().y) < 4) {
                        const start = new Vec2(disc.x, disc.y);
                        const end = new Vec2(disc.x, disc.y + radius + 0.15);
                        context.world.RayCast((fixture) => {
                            const bodyData = fixture.GetBody().GetUserData();
                            if (!bodyData || bodyData.type !== 'phys')
                                return -1;
                            // Original :6311-6315: force-zone bodies are never jumpable.
                            if (context.physics.bodies[bodyData.arrayID]?.fz?.on === true)
                                return -1;
                            const data = fixture.GetUserData();
                            const collidesWithDisc = (fixture.GetFilterData().maskBits & 1) === 1;
                            if (!data || data.capzone || data.death === true || !collidesWithDisc)
                                return -1;
                            body.GetLinearVelocity().y -= 10;
                            return 0;
                        }, start, end);
                    }
                    // Native grapple fire gate (6344-6528): no existing swing, action2
                    // held this tick, sp mode, and post-energy-update energy above 500.
                    // The attachment is stored only; the joint is created next tick.
                    if (options.mode === 'sp' &&
                        disc.swing === undefined &&
                        (bits & INPUT_SECONDARY) !== 0 &&
                        carrier.energies.get(disc.id) > 500) {
                        const discPosition = new Vec2(disc.x, disc.y);
                        const candidates = [];
                        const aabb = new context.backend.Collision.b2AABB();
                        aabb.lowerBound = new Vec2(discPosition.x - 10, discPosition.y - 10);
                        aabb.upperBound = new Vec2(discPosition.x + 10, discPosition.y + 10);
                        context.world.QueryAABB((fixture) => {
                            const bodyData = fixture.GetBody().GetUserData();
                            const fixtureData = fixture.GetUserData();
                            // Native filter (6351-6371): phys bodies only; capzone and
                            // noGrapple fixtures are excluded, as are bodies with active fz.
                            if (bodyData?.type !== 'phys' || fixtureData?.capzone === true || fixtureData?.noGrapple === true)
                                return true;
                            if (context.physics.bodies[bodyData.arrayID]?.fz?.on === true)
                                return true;
                            candidates.push(fixture);
                            return true;
                        }, aabb);
                        const scored = [];
                        for (const fixture of candidates) {
                            const shape = fixture.GetShape();
                            const targetBody = fixture.GetBody();
                            if (shape.GetType() === 0) {
                                // Circle: anchor on the rim ray toward the disc.
                                const center = targetBody.GetWorldPoint(shape.GetLocalPosition());
                                const offsetX = discPosition.x - center.x;
                                const offsetY = discPosition.y - center.y;
                                const centerDistance = Math.sqrt(offsetX * offsetX + offsetY * offsetY);
                                const hitLength = centerDistance - shape.GetRadius();
                                if (hitLength < 10) {
                                    const hitRatio = centerDistance > 0 ? hitLength / centerDistance : 0;
                                    scored.push({
                                        body: targetBody,
                                        fixture,
                                        wp: new Vec2(discPosition.x - offsetX * hitRatio, discPosition.y - offsetY * hitRatio),
                                        d: hitLength,
                                    });
                                }
                            }
                            else {
                                // Polygon: per-edge point-to-segment projection in world space.
                                const vertices = shape.GetVertices();
                                for (let vertexIndex = 0; vertexIndex < vertices.length; vertexIndex++) {
                                    const nextIndex = vertexIndex + 1 >= vertices.length ? 0 : vertexIndex + 1;
                                    const start = targetBody.GetWorldPoint(vertices[vertexIndex]);
                                    const end = targetBody.GetWorldPoint(vertices[nextIndex]);
                                    const segmentX = end.x - start.x;
                                    const segmentY = end.y - start.y;
                                    const lengthSquared = segmentX * segmentX + segmentY * segmentY;
                                    let ratio = lengthSquared > 0
                                        ? ((discPosition.x - start.x) * segmentX + (discPosition.y - start.y) * segmentY) /
                                            lengthSquared
                                        : 0;
                                    ratio = Math.max(0, Math.min(1, ratio));
                                    const projection = new Vec2(start.x + segmentX * ratio, start.y + segmentY * ratio);
                                    const distance = Math.sqrt((projection.x - discPosition.x) ** 2 + (projection.y - discPosition.y) ** 2);
                                    if (distance < 10) {
                                        scored.push({ body: targetBody, fixture, wp: projection, d: distance });
                                    }
                                }
                            }
                        }
                        scored.sort((left, right) => left.d - right.d);
                        for (const candidate of scored) {
                            // Native selection (6500-6527): first candidate with innerGrapple
                            // or whose fixture does not contain the disc position.
                            if (candidate.fixture.GetUserData()?.innerGrapple === true ||
                                candidate.fixture.TestPoint(discPosition) === false) {
                                const localPoint = candidate.body.GetLocalPoint(candidate.wp);
                                disc.swing = {
                                    b: candidate.body.GetUserData().arrayID,
                                    p: [localPoint.x, localPoint.y],
                                    l: Math.sqrt((candidate.wp.x - discPosition.x) ** 2 + (candidate.wp.y - discPosition.y) ** 2),
                                };
                                carrier.firedSwings.add(disc.id);
                                break;
                            }
                        }
                    }
                }
            },
            extract(context) {
                // Capture processing follows ClearForces and precedes OOB. Contacts are
                // grouped by cap zone and native team ID, not by compacted roster index.
                for (let zone = 0; zone < carrier.contacts.length; zone++) {
                    const byTeam = carrier.contacts[zone];
                    if (!byTeam)
                        continue;
                    const state = carrier.capZones[zone];
                    if (!state || state.f !== -1)
                        continue;
                    let entityCount = 0;
                    let touchCount = 0;
                    let representative = -1;
                    for (let team = 0; team < byTeam.length; team++) {
                        const entry = byTeam[team];
                        if (!entry)
                            continue;
                        entityCount += team === 1 ? entry.count : 1;
                        touchCount += entry.count;
                        representative = entry.players[0];
                    }
                    if (entityCount > 1) {
                        const ffa = byTeam[1];
                        if (ffa && !ffa.players.includes(state.o))
                            state.p = Math.max(0, state.p - touchCount);
                    }
                    else if (entityCount === 1) {
                        const team = options.teams[representative] ?? 1;
                        const capTeam = team === 1 ? representative : team;
                        if (state.o === -1) {
                            state.p = 1;
                            state.o = capTeam;
                            state.ot = team;
                        }
                        else if (capTeam !== state.o) {
                            state.p -= options.teamCollision ? byTeam[capTeam].count : 1;
                            if (state.p <= 0) {
                                state.p = 0;
                                state.o = capTeam;
                                state.ot = team;
                            }
                        }
                        else {
                            state.p += options.teamCollision ? byTeam[capTeam].count : 1;
                            if (state.p > state.l)
                                state.p = state.l;
                        }
                    }
                }
                for (const state of carrier.capZones) {
                    if (state.p < state.l)
                        continue;
                    if (state.f === -1)
                        state.f = 20;
                    else if (state.f !== 0)
                        state.f--;
                    else if (state.ot === 1) {
                        for (const disc of sorted)
                            if (carrier.bodies.has(disc.id) && disc.id !== state.o)
                                carrier.deathCauses.set(disc.id, 3);
                    }
                    else {
                        for (const disc of sorted) {
                            if (carrier.bodies.has(disc.id) && (options.teams[disc.id] ?? 1) !== state.ot)
                                carrier.deathCauses.set(disc.id, 3);
                        }
                    }
                }
                for (let team = 0; team < carrier.instantWin.length; team++) {
                    if (!carrier.instantWin[team])
                        continue;
                    for (const disc of sorted) {
                        if (carrier.bodies.has(disc.id) && (options.teams[disc.id] ?? 1) !== team)
                            carrier.deathCauses.set(disc.id, 3);
                    }
                }
                // OOB deliberately overwrites lethal/capture causes, as in native.
                const centreX = width / 2 / context.physics.ppm;
                const centreY = height / 2 / context.physics.ppm;
                const floor = height / context.physics.ppm;
                const radialLimit = 850 * Math.max(width / 730, height / 500) / context.physics.ppm;
                for (const disc of sorted) {
                    const body = carrier.bodies.get(disc.id);
                    if (!body)
                        continue;
                    const position = body.GetPosition();
                    const dx = position.x - centreX;
                    const dy = position.y - centreY;
                    if (position.y > floor || (options.radialBounds && Math.sqrt(dx * dx + dy * dy) > radialLimit)) {
                        carrier.deathCauses.set(disc.id, 4);
                    }
                }
                carrier.output = discs.map((disc) => {
                    if (!disc)
                        return undefined;
                    const body = carrier.bodies.get(disc.id);
                    const cause = carrier.deathCauses.get(disc.id);
                    const respawned = cause !== undefined && cause !== 3 && options.respawn;
                    const position = body.GetPosition();
                    const velocity = body.GetLinearVelocity();
                    if (cause !== undefined) {
                        carrier.deaths.push({
                            id: disc.id,
                            cause: cause === 1
                                ? carrier.arrowKilledDiscs.has(disc.id)
                                    ? 'arrow'
                                    : 'lethal-contact'
                                : cause === 3
                                    ? 'capture'
                                    : 'out-of-world',
                            x: position.x,
                            y: position.y,
                            xv: velocity.x,
                            yv: velocity.y,
                        });
                        // Native omits the disc-table entry entirely unless this is a
                        // respawn; capture deaths and non-respawn elimination are holes.
                        if (!respawned)
                            return undefined;
                    }
                    // Native grapple retention gate (7177-7187): a swing present on the
                    // rebuilt joint survives only without a disc-disc collision event and
                    // with accumulated normal impulses below 300; otherwise the swing is
                    // dropped and energy is zeroed. Respawn deletes the swing (7202).
                    let swing;
                    let energy = carrier.energies.get(disc.id);
                    if (options.mode === 'sp') {
                        if (carrier.retainedSwings.has(disc.id)) {
                            const impulse = body.GetUserData().impulsesThisStep;
                            if (!carrier.swingCollideDestroyEvents.includes(disc.id) && impulse < 300) {
                                swing = disc.swing;
                            }
                            else {
                                energy = 0;
                            }
                        }
                        else if (disc.swing !== undefined && carrier.firedSwings.has(disc.id)) {
                            // Native (7167-7175): a newly fired attachment this tick is
                            // serialized as-is, independent of the retention gate.
                            swing = disc.swing;
                        }
                        if (respawned)
                            swing = undefined;
                    }
                    return {
                        id: disc.id,
                        x: respawned ? disc.sx : position.x,
                        y: respawned ? disc.sy : position.y,
                        xv: respawned ? disc.sxv : velocity.x,
                        yv: respawned ? disc.syv : velocity.y,
                        angle: body.GetAngle(),
                        angularVelocity: body.GetAngularVelocity(),
                        radius: carrier.radii.get(disc.id),
                        energy,
                        heavy: (inputs.get(disc.id) & 16) !== 0,
                        alive: true,
                        lhid: disc.lhid,
                        lht: disc.lht,
                        sx: disc.sx,
                        sy: disc.sy,
                        sxv: disc.sxv,
                        syv: disc.syv,
                        ni: respawned,
                        ds: disc.ds,
                        da: disc.da,
                        vt: disc.vt,
                        ...(swing === undefined ? {} : { swing }),
                    };
                });
                const outputProjectiles = Array.from({ length: projectiles.length }, () => undefined);
                projectiles.forEach((arrow, index) => {
                    if (!arrow)
                        return;
                    const record = carrier.projectileRecords.get(index);
                    const body = carrier.projectileBodies.get(index);
                    if (!body || !record || record.destroyThisStep || record.fte <= 0)
                        return;
                    outputProjectiles[index] = {
                        x: body.GetPosition().x,
                        y: body.GetPosition().y,
                        xv: body.GetLinearVelocity().x,
                        yv: body.GetLinearVelocity().y,
                        a: body.GetAngle(),
                        av: body.GetAngularVelocity(),
                        did: arrow.did,
                        fte: Math.max(0, arrow.fte - 1),
                        type: arrow.type,
                        team: arrow.team,
                    };
                });
                while (outputProjectiles.length > 0 && outputProjectiles[outputProjectiles.length - 1] === undefined) {
                    outputProjectiles.pop();
                }
                outputProjectiles.push(...releasedArrows);
                carrier.outputProjectiles = outputProjectiles;
            },
        });
        return {
            physics,
            discs: carrier.output,
            projectiles: carrier.outputProjectiles,
            arrowContacts: carrier.arrowContacts,
            shake: carrier.shakeVector,
            capZones: carrier.capZones,
            capZoneContacts: carrier.capZoneContacts,
            capZoneTeamGoals: carrier.capZoneTeamGoals,
            hits: carrier.output
                .filter((disc) => disc !== undefined && disc.lht > 0 && disc.lhid >= 0)
                .map((disc) => ({ player: disc.id, other: disc.lhid })),
            deaths: carrier.deaths,
        };
    }
    return {
        step,
        dispose() {
            if (disposed)
                return;
            disposed = true;
            nativeWorld.dispose();
        },
    };
}
