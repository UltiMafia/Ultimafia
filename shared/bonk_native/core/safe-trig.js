"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.safeATan2 = exports.safeATan = exports.safeACos = exports.safeASin = exports.safeTan = exports.safeCos = exports.safeSin = void 0;
// Numeric contract observed in the pinned public SafeTrig dependency: round the
// result (not the angle) at 1e-7 precision. Keep Math.round's signed-zero behavior.
const round = (value) => Math.round(value * 10000000) / 10000000;
const safeSin = (angle) => round(Math.sin(angle));
exports.safeSin = safeSin;
const safeCos = (angle) => round(Math.cos(angle));
exports.safeCos = safeCos;
const safeTan = (angle) => round(Math.tan(angle));
exports.safeTan = safeTan;
const safeASin = (value) => round(Math.asin(value));
exports.safeASin = safeASin;
const safeACos = (value) => round(Math.acos(value));
exports.safeACos = safeACos;
const safeATan = (value) => round(Math.atan(value));
exports.safeATan = safeATan;
const safeATan2 = (y, x) => round(Math.atan2(y, x));
exports.safeATan2 = safeATan2;
