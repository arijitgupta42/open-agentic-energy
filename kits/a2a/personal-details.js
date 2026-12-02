// Copyright 2026 Open Agentic Energy contributors. Licensed under the Apache License, Version 2.0.
//
// A screen for the shapes of personal details in what a caller sends, on its own so a
// page can use it without loading the A2A server. Dependency-free.

/**
 * Looks for the shapes of personal details in what a caller sends. A public, read-only
 * skill needs none, so a request that carries one is refused before any skill runs.
 *
 * It is a screen, not a guarantee: it catches an email address, a phone number (ten or
 * more digits, or a plus sign and eight) and a reference code (capital letters, then
 * digits, such as EW-DEMO-1042). It cannot recognise a name.
 */
export class PersonalDetails {
  static EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
  static PHONE_PLUS = /\+\d[\d\s().-]{6,}\d/;
  static PHONE_PLAIN = /\d[\d\s().-]{8,}\d/;
  static REFERENCE = /\b[A-Z]{2,}(?:-[A-Z0-9]+)*-\d{3,}\b/;

  /** Count the digits in the first match of a pattern. */
  static digits(pattern, text) {
    return (text.match(pattern) || [""])[0].replace(/\D/g, "").length;
  }

  /**
   * Screen one piece of text.
   *
   * :param text: A string.
   * :return: What it looks like ("an email address", "a phone number", "a reference code"), or null.
   */
  static in(text) {
    if (PersonalDetails.EMAIL.test(text)) {
      return "an email address";
    }
    if (PersonalDetails.digits(PersonalDetails.PHONE_PLUS, text) >= 8 || PersonalDetails.digits(PersonalDetails.PHONE_PLAIN, text) >= 10) {
      return "a phone number";
    }
    if (PersonalDetails.REFERENCE.test(text)) {
      return "a reference code";
    }
    return null;
  }

  /**
   * Screen every string inside a value, however deep.
   *
   * :param value: Any JSON value.
   * :return: What the first match looks like, or null.
   */
  static within(value) {
    if (typeof value === "string") {
      return PersonalDetails.in(value);
    }
    if (Array.isArray(value)) {
      return value.map((item) => PersonalDetails.within(item)).find(Boolean) ?? null;
    }
    if (value !== null && typeof value === "object") {
      return Object.values(value).map((item) => PersonalDetails.within(item)).find(Boolean) ?? null;
    }
    return null;
  }
}
