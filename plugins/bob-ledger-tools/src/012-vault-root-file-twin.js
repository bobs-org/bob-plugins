// Shared vault-root file identity (byte-identical twin; marker: bob-vault-root-file-v1).
const VAULT_ROOT_FILE_DEFAULT = "root";
const _VRF_RE = /^[a-z0-9_][a-z0-9_-]*$/;
const VAULT_ROOT_FILE_RESERVED = Object.freeze(
  "area,project,type,bank,dash,all_time,inbox,mac_inbox,gmail_inbox,gkeep_inbox,meet_inbox".split(","),
);
const _VRF_RES = new Set(VAULT_ROOT_FILE_RESERVED);

function vaultRootPathText(v) {
  try {
    const s = typeof v === "string" ? v : v && typeof v.path === "string" ? v.path : "";
    return String(s || "").replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/\/$/, "");
  } catch (_) { return ""; }
}

function vaultRootLabelFor(s) {
  const t = typeof s === "string" && s ? s : VAULT_ROOT_FILE_DEFAULT;
  return t[0].toUpperCase() + t.slice(1);
}

function vaultRootValidateStem(raw) {
  if (typeof raw !== "string") return { ok: false, reason: "must be a string" };
  const stem = raw.trim();
  if (!stem) return { ok: false, reason: "must not be empty" };
  if (!_VRF_RE.test(stem) || !/[a-z]/.test(stem)) return { ok: false, reason: "invalid stem" };
  if (_VRF_RES.has(stem)) return { ok: false, reason: `reserved "${stem}"` };
  return { ok: true, stem };
}

function vaultRootExplicitConfigPath(o = {}) {
  try { if (typeof o.configPath === "string" && o.configPath.trim()) return o.configPath.trim(); } catch (_) {}
  try {
    const env = o.env || (typeof process !== "undefined" && process.env) || {};
    const raw = typeof env.BOB_CONFIG_FILE === "string" ? env.BOB_CONFIG_FILE.trim() : "";
    if (!raw || (raw !== "~" && !raw.startsWith("~/"))) return raw || undefined;
    const osM = o.osModule === undefined ? sharedConfigRequireOptionalNodeModule("os") : o.osModule;
    const h = String(sharedConfigHomeDir(osM, env) || "").replace(/\/+$/, "");
    return raw === "~" ? h || "~" : `${h}/${raw.slice(2).replace(/^\/+/, "")}`;
  } catch (_) { return undefined; }
}

function vaultRootResolveConfig(opts = {}) {
  const D = VAULT_ROOT_FILE_DEFAULT;
  const o = opts && typeof opts === "object" ? opts : {};
  const mk = (stem, source = "default", configPath = null, warning = null) => Object.freeze({
    stem, path: `${stem}.md`, label: vaultRootLabelFor(stem),
    invalid: Boolean(warning), warning, configPath, source,
  });
  let plat = o.Platform;
  if (plat === undefined) { try { plat = typeof Platform !== "undefined" ? Platform : globalThis.Platform; } catch (_) {} }
  if (plat && plat.isDesktopApp === false) return mk(D, "mobile");
  if (typeof sharedConfigSnapshot !== "function") return mk(D, "unavailable");
  const so = {};
  const exp = vaultRootExplicitConfigPath(o);
  if (exp) so.configPath = exp;
  for (const k of ["env", "osModule", "fsModule"]) if (o[k] !== undefined) so[k] = o[k];
  if (Object.hasOwn(o, "parseYaml")) so.parseYaml = o.parseYaml;
  const snap = sharedConfigSnapshot(so);
  const cfg = (snap && snap.configPath) || exp || null;
  if (!snap || snap.status !== "ok") return mk(D, (snap && snap.status) || "unavailable", cfg);
  const p = snap.parsed;
  if (!p || typeof p !== "object" || Array.isArray(p) || p.vault == null) return mk(D, "default", cfg);
  const fail = (w) => {
    try { (typeof o.warn === "function" ? o.warn : console.warn)(w); } catch (_) {}
    return mk(D, "invalid", cfg, w);
  };
  if (typeof p.vault !== "object" || Array.isArray(p.vault)) return fail(`bob: invalid vault in ${cfg || "config.yml"}`);
  const raw = p.vault.root_file;
  if (raw == null) return mk(D, "default", cfg);
  const v = vaultRootValidateStem(raw);
  return v.ok ? mk(v.stem, "config", cfg)
    : fail(`bob: invalid vault.root_file (${JSON.stringify(raw)}) in ${cfg || "config.yml"}: ${v.reason}`);
}

const VAULT_ROOT_CONFIG = vaultRootResolveConfig();
function vaultRootStem() { return VAULT_ROOT_CONFIG.stem; }
function vaultRootPath() { return VAULT_ROOT_CONFIG.path; }
function vaultRootLabel() { return VAULT_ROOT_CONFIG.label; }
function vaultRootIsPath(p) { try { return vaultRootPathText(p) === VAULT_ROOT_CONFIG.path; } catch (_) { return false; } }
function vaultRootIsLinkTarget(t) {
  try {
    const s = vaultRootPathText(t);
    return Boolean(s) && !s.includes("/") && s.replace(/\.md$/i, "").toLowerCase() === VAULT_ROOT_CONFIG.stem;
  } catch (_) { return false; }
}
