// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// JSON Canonicalization Scheme, RFC 8785: the same JSON value always gives the same text,
// so any implementation can reproduce the bytes that were hashed or signed.
// Keys sort by UTF-16 code unit, numbers print as ECMAScript prints them, strings use
// the JSON escapes, and there is no white space. Dependency-free.

/**
 * RFC 8785 canonical JSON.
 */
export class Jcs {
  /**
   * Serialise a value as canonical JSON.
   *
   * :param value: A JSON value: null, boolean, finite number, string, array or plain object.
   *   An object property whose value is undefined is left out, as JSON.stringify does.
   * :return: The canonical text.
   * :raises TypeError: For a number that is not finite, or a value JSON cannot hold.
   */
  static canonicalize(value) {
    if (value === null || typeof value === "boolean" || typeof value === "string") {
      return JSON.stringify(value);
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        throw new TypeError("JCS cannot hold a number that is not finite.");
      }
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return `[${value.map((item) => Jcs.canonicalize(item === undefined ? null : item)).join(",")}]`;
    }
    if (typeof value === "object") {
      const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
      return `{${keys.map((key) => `${JSON.stringify(key)}:${Jcs.canonicalize(value[key])}`).join(",")}}`;
    }
    throw new TypeError(`JCS cannot hold a value of type ${typeof value}.`);
  }
}
