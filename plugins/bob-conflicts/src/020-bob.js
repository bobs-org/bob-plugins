// Finding bob and running it.

const CONFLICTS_BOB_DIRS = [".cargo/bin", ".local/bin", "/opt/homebrew/bin", "/usr/local/bin"];

function conflictsBobDirs(home) {
  return CONFLICTS_BOB_DIRS
    .map((dir) => (dir.startsWith("/") ? dir : home ? `${home}/${dir}` : ""))
    .filter(Boolean);
}

// The setting, then Bob Ledger Tools' answer when that plugin is loaded, then
// the usual install places, then PATH.
function conflictsBobPath({ configured = "", ledger, home = "", exists = () => false } = {}) {
  const chosen = String(configured || "").trim();
  if (chosen) return chosen.replace(/^~(?=\/)/, () => home);
  try {
    const found = ledger?.();
    const path = found && typeof found === "object" ? found.path : found;
    if (typeof path === "string" && path.startsWith("/")) return path;
  } catch (error) {
    // The other plugin is broken. Look for bob without it.
  }
  return conflictsBobDirs(home).map((dir) => `${dir}/bob`).find((path) => exists(path)) || "bob";
}

function conflictsBobEnv(parent, vault, home) {
  const env = { ...parent, BOB_DIR: vault, NO_COLOR: "1" };
  // A Mac app starts with a short PATH, and bob needs git.
  const path = String(env.PATH || "").split(":").filter(Boolean);
  env.PATH = [...conflictsBobDirs(home).filter((dir) => !path.includes(dir)), ...path].join(":");
  delete env.BOB_NOW;
  delete env.BOB_DAY_FILE;
  // A bare `date` there makes bob start a process for every clock read.
  if (/^\s*g?date\s*$/.test(env.DATE || "")) delete env.DATE;
  return env;
}

function conflictsSentence(text) {
  const line = String(text || "").trim().split(/\r?\n/)[0].trim();
  if (!line) return "";
  const sentence = line[0].toUpperCase() + line.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

// What one run of `bob … -f json` means: `{ ok: true, json }`, or
// `{ ok: false, code, exit, message }`. The codes are bob's own, and:
//   missing      there is no bob here
//   unsupported  this bob is older than `bob conflicts`
//   timeout      bob was stopped, so nobody knows what it did
//   failed       anything else that is not an answer
function conflictsReply(error, stdout, stderr) {
  const exit = typeof error?.code === "number" ? error.code : error ? null : 0;
  if (error?.code === "ENOENT") return { ok: false, code: "missing", exit, message: "Bob was not found." };
  let json = null;
  try {
    json = JSON.parse(stdout);
  } catch (failure) {
    json = null;
  }
  if (json && json.ok === false) {
    const code = typeof json.error?.code === "string" ? json.error.code : "failed";
    return { ok: false, code, exit, message: conflictsSentence(json.error?.message) || "Bob reported an error." };
  }
  if (json && json.ok === true && !error) {
    if (json.schema_version === CONFLICTS_SCHEMA) return { ok: true, json };
    return { ok: false, code: "schema", exit, message: "This Bob is newer than the plugin. Update Bob Conflicts." };
  }
  if (error?.killed) return { ok: false, code: "timeout", exit, message: "Bob took too long to answer." };
  if (exit === 2 && /unrecognized subcommand/i.test(String(stderr))) {
    return { ok: false, code: "unsupported", exit, message: "This Bob is too old for conflicts. Update it." };
  }
  const said = conflictsSentence(String(stderr || "").replace(/^\s*error:\s*/i, ""));
  return { ok: false, code: "failed", exit, message: said || "Bob did not answer." };
}

// Resolves a `conflictsReply` and never rejects.
function conflictsRunner({ vault, bobPath, home = "", env = {}, execFile }) {
  return (args, timeout) => new Promise((resolve) => {
    try {
      execFile(bobPath(), ["conflicts", ...args, "-f", "json"], {
        cwd: vault, env: conflictsBobEnv(env, vault, home), timeout, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
      }, (error, stdout, stderr) => resolve(conflictsReply(error, stdout, stderr)));
    } catch (error) {
      resolve(conflictsReply(error, "", ""));
    }
  });
}
