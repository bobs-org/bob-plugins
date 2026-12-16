// Locates the bob-cli checkout whose canonical fixtures the plugin copies
// mirror byte for byte. `BOB_CLI_DIR` wins and never falls through; without
// it, the checkout is the one this repo sits inside when it is linked into a
// bob-cli workspace (five levels above `scripts/`).
//
// Outside that layout (a standalone or external clone) the cross-repo checks
// skip with BOB_CLI_SKIP, one message for every guarded test, instead of
// throwing ENOENT. A set `BOB_CLI_DIR` never skips: when it names no bob-cli
// checkout, the guarded tests fail on the missing file, which is the point.
const fs = require("node:fs");
const path = require("node:path");

const BOB_CLI_DIR_FROM_ENV = Boolean(process.env.BOB_CLI_DIR && process.env.BOB_CLI_DIR.trim());
const BOB_CLI_DIR = BOB_CLI_DIR_FROM_ENV
  ? path.resolve(process.env.BOB_CLI_DIR)
  : path.resolve(__dirname, "..", "..", "..", "..", "..");

// True when `dir` looks like a bob-cli checkout: a Cargo manifest and the
// shared `tests/fixtures` tree.
function isBobCliCheckout(dir) {
  try {
    return fs.statSync(path.join(dir, "Cargo.toml")).isFile() &&
      fs.statSync(path.join(dir, "tests", "fixtures")).isDirectory();
  } catch (error) {
    return false;
  }
}

const BOB_CLI_PRESENT = isBobCliCheckout(BOB_CLI_DIR);
// A node:test `skip` option: false when the checkout is present or
// BOB_CLI_DIR is set, else the one message every guarded test prints.
const BOB_CLI_SKIP = BOB_CLI_PRESENT || BOB_CLI_DIR_FROM_ENV
  ? false
  : "bob-cli checkout not found beside this repo; set BOB_CLI_DIR to a bob-cli checkout to run the cross-repo fixture checks";

// `<bob-cli>/tests/fixtures/<...parts>`.
function bobCliFixturePath(...parts) {
  return path.join(BOB_CLI_DIR, "tests", "fixtures", ...parts);
}

module.exports = {
  BOB_CLI_DIR,
  BOB_CLI_PRESENT,
  BOB_CLI_SKIP,
  bobCliFixturePath,
  isBobCliCheckout,
};
