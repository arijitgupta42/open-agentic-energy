// The JCS implementation against the test data in RFC 8785.
import assert from "node:assert/strict";
import test from "node:test";
import { Jcs } from "../jcs.js";

test("RFC 8785 appendix B: numbers print as ECMAScript prints them", () => {
  const vectors = [
    [0, "0"],
    [-0, "0"],
    [1e30, "1e+30"],
    [4.5, "4.5"],
    [2e-3, "0.002"],
    [0.000001, "0.000001"],
    [1e-7, "1e-7"],
    [333333333.33333329, "333333333.3333333"],
    [1e21, "1e+21"],
    [9007199254740992, "9007199254740992"],
    [-1.5e-10, "-1.5e-10"],
  ];
  for (const [number, text] of vectors) {
    assert.equal(Jcs.canonicalize(number), text);
  }
});

test("RFC 8785 section 3.2.3: properties sort by UTF-16 code unit", () => {
  const input = {
    "€": "Euro Sign",
    "\r": "Carriage Return",
    "דּ": "Hebrew Letter Dalet With Dagesh",
    "1": "One",
    "😀": "Emoji: Grinning Face",
    "\u0080": "Control",
    "ö": "Latin Small Letter O With Diaeresis",
  };
  // Read the keys from the text: a parsed object puts integer-like keys first.
  const keys = [...Jcs.canonicalize(input).matchAll(/"((?:[^"\\]|\\.)*)":"/g)].map((match) => JSON.parse(`"${match[1]}"`));
  assert.deepEqual(keys, ["\r", "1", "\u0080", "ö", "€", "😀", "דּ"]);
});

test("RFC 8785 section 3.2.2: the example document", () => {
  const input = {
    numbers: [333333333.33333329, 1E30, 4.50, 2e-3, 0.000000000000000000000000001],
    // Euro sign, $, U+000F, line feed, A, apostrophe, B, quote, backslash, backslash, quote, slash.
    string: String.fromCharCode(0x20ac, 0x24, 0x0f, 0x0a, 0x41, 0x27, 0x42, 0x22, 0x5c, 0x5c, 0x22, 0x2f),
    literals: [null, true, false],
  };
  const expectedString = String.fromCharCode(0x22, 0x20ac, 0x24) + String.raw`\u000f\nA'B\"\\\\\"/` + String.fromCharCode(0x22);
  assert.equal(
    Jcs.canonicalize(input),
    `{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":${expectedString}}`,
  );
});

test("strings use the short JSON escapes and keep other characters as they are", () => {
  assert.equal(Jcs.canonicalize("\b\t\n\f\r\u0001\u001f"), '"\\b\\t\\n\\f\\r\\u0001\\u001f"');
  assert.equal(Jcs.canonicalize("\u007f "), '"\u007f "');
});

test("nested values, no white space, and undefined properties are left out", () => {
  assert.equal(Jcs.canonicalize({b: [1, {d: 1, c: 2}], a: undefined}), '{"b":[1,{"c":2,"d":1}]}');
});

test("a number that is not finite is refused", () => {
  assert.throws(() => Jcs.canonicalize(Infinity), TypeError);
  assert.throws(() => Jcs.canonicalize(NaN), TypeError);
});
