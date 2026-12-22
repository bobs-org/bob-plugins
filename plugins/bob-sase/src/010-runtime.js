function requireOptionalNodeModule(name) {
  try {
    return typeof require === "function" ? require(name) : null;
  } catch {
    return null;
  }
}

const {
  Plugin = class {}, PluginSettingTab = class {}, Setting, Notice, Platform, Scope,
  editorInfoField, editorLivePreviewField, MarkdownRenderer, MarkdownRenderChild, Component,
} = requireOptionalNodeModule("obsidian") || {};

function resolveSase(override, fs, path, home, searchPath) {
  if (!fs || !path) return null;
  const name = path.delimiter === ";" ? "sase.exe" : "sase";
  const candidates = [
    override?.trim().replace(/^~[\\/]/, () => home + path.sep),
    home && path.join(home, ".local", "bin", name),
    "/opt/homebrew/bin/sase",
    "/usr/local/bin/sase",
    ...searchPath.split(path.delimiter).filter(Boolean).map(dir => path.join(dir, name)),
  ];
  for (const candidate of candidates) {
    // Never resolve relative to the vault.
    if (!candidate || !path.isAbsolute(candidate)) continue;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Keep looking. Missing executables are normal on a synced vault.
    }
  }
  return null;
}

// Called for the first eligible fence or the idle warm start, whichever comes
// first. Mobile never touches a Node API.
function saseRuntime(settings, vaultRoot) {
  if (!settings.enabled || Platform?.isMobile || typeof process === "undefined") return null;
  const binary = resolveSase(settings.sasePath, requireOptionalNodeModule("fs"),
    requireOptionalNodeModule("path"), requireOptionalNodeModule("os")?.homedir() || "",
    process.env.PATH || "");
  const child = binary && requireOptionalNodeModule("child_process");
  if (!child?.spawn || !child.execFile) return null;
  const env = { ...process.env, NO_COLOR: "1" };
  if (env.DATE === "date" || env.DATE === "gdate") delete env.DATE;
  if (vaultRoot) env.BOB_DIR = vaultRoot;
  const options = { env, cwd: vaultRoot || undefined, windowsHide: true };
  return {
    spawn: () => child.spawn(binary, ["lsp"], { ...options, stdio: ["pipe", "pipe", "ignore"] }),
    preview(path, ownerIndex, signal) {
      const args = ["bob", "preview", "--note", path, "--line", String(ownerIndex + 1), "-f", "json"];
      return new Promise(resolve => {
        child.execFile(binary, args, { ...options, timeout: 12000, maxBuffer: 1024 * 1024, signal },
          (error, stdout) => {
            try {
              resolve(error ? null : JSON.parse(stdout));
            } catch {
              resolve(null);
            }
          });
      });
    },
  };
}

// Only reached from a desktop preview reply, never the editor update path.
// Bob hashes the exact UTF-8 interior. CM6 normalizes CRLF to LF.
function saseMatchesDigest(text, digest) {
  const crypto = requireOptionalNodeModule("crypto");
  if (!crypto?.createHash) return false;
  const matches = value => "sha256:" + crypto.createHash("sha256").update(value).digest("hex") === digest;
  return matches(text) || (text.includes("\n") && matches(text.replaceAll("\n", "\r\n")));
}
