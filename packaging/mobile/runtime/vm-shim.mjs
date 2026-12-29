// The only script evaluated by the backend is the trusted bundled reference-data.js.
// Its values are materialised at build time; this shim injects that same object without eval.
import referenceObject from './generated-reference.mjs';

export function runInNewContext(_code, context) {
  if (!context || typeof context !== 'object') throw new Error('vm context must be an object');
  if (!context.window || typeof context.window !== 'object') context.window = {};
  context.window.TIME_SPACE_REFERENCE = referenceObject;
  return context;
}

export default { runInNewContext };
