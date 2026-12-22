"use strict";
/**
 * Shared simulation timing units.
 *
 * Only the evidenced fixed tick rate is declared here. Physics constants stay
 * out of this module until their values are verified.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DT = exports.TPS = void 0;
/** bonk.io runs at 30 ticks per second. */
exports.TPS = 30;
exports.DT = 1 / exports.TPS;
