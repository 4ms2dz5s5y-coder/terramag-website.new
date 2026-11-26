import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStrict } from './strict-json.mjs';

test('parseStrict: gültiges JSON wie JSON.parse', () => {
  const t = '{"a":1,"b":[{"c":"x,{}"},{"c":2}],"d":{},"e":[],"f":"\\"}"}';
  assert.deepEqual(parseStrict(t), JSON.parse(t));
  assert.equal(parseStrict('"text"'), 'text');
  assert.deepEqual(parseStrict('[1, {"a": {}}, "b"]'), [1, { a: {} }, 'b']);
});

test('parseStrict: ungültiges JSON wirft SyntaxError', () => {
  assert.throws(() => parseStrict('{'), SyntaxError);
});

test('parseStrict: doppelter Schlüssel auf oberster Ebene wird abgelehnt', () => {
  assert.throws(() => parseStrict('{"lane":"L2","lane":"L1"}'), /doppelter Schlüssel: "lane"/);
});

test('parseStrict: doppelter Schlüssel in verschachteltem Objekt, auch nach leerem Objekt', () => {
  assert.throws(() => parseStrict('{"a":{},"x":[{"k":1,"k":2}]}'), /doppelter Schlüssel: "k"/);
  assert.throws(() => parseStrict('{"a":{},"a":1}'), /doppelter Schlüssel: "a"/);
});

test('parseStrict: Escape-Schreibweise desselben Schlüssels gilt als doppelt', () => {
  assert.throws(() => parseStrict('{"a":1,"\\u0061":2}'), /doppelter Schlüssel/);
});

test('parseStrict: gleiche Schlüssel in verschiedenen Objekten sind erlaubt; Werte sind keine Schlüssel', () => {
  assert.deepEqual(parseStrict('[{"a":1},{"a":2}]'), [{ a: 1 }, { a: 2 }]);
  assert.deepEqual(parseStrict('{"a":"a","b":["a","a"]}'), { a: 'a', b: ['a', 'a'] });
});
