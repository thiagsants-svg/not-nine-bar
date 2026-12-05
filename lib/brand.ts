/**
 * Not Nine Bar: a station for the Meticulous, built on MetBarista by Asaf Nakash
 * (MIT). Name, links and credits live here so every page says the same thing.
 */

export const APP_NAME = "Not Nine Bar";
export const APP_TAGLINE = "A station for your Meticulous. Pressure is a variable, not a rule.";
export const SITE_URL = "https://not9bar.com";
export const REPO = "thiagsants-svg/not-nine-bar";
export const REPO_URL = `https://github.com/${REPO}`;

/** Who to talk to about Not Nine Bar: the maintainer on Discord (add as a friend by username) */
export const CONTACT = { name: "Pava", discord: "propofol9495" } as const;

/** The project this one is built on: always credited */
export const UPSTREAM = {
  name: "MetBarista",
  author: "Asaf Nakash",
  authorUrl: "https://nakashon.com",
  repoUrl: "https://github.com/nakashon/metbarista",
  siteUrl: "https://metbarista.com",
} as const;
