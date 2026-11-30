// pine-engine — an incremental Pine Script v5-compatible study engine.
//
// Public API:
//   compile(source)                 -> CompiledScript  (throws CompileError)
//   new ScriptRunner(script, opts)  -> runs it over a BarSeries
//   BarSeries, randomWalk           -> data side
//
// See README.md for the full surface and the integration recipes.
export { compile, CompileError } from './src/compile.js';
export { ScriptRunner } from './src/engine.js';
export { BarSeries, randomWalk, sourceValueOf } from './src/bars.js';
export { ScriptRuntime, parseRes, LOG_LIMIT } from './src/runtime.js';
export { IMPLS, CONSTS, METHODS } from './src/stdlib.js';
export { PARAMS } from './src/runtime.js';
export { TA_IMPLS } from './src/ta.js';
export { lex } from './src/lexer.js';
export { parse } from './src/parser.js';
export { fromCssSafe } from './src/engine-helpers.js';
export { colorFromGradient, namedColor, toCss as colorToCssString } from './src/colors.js';
