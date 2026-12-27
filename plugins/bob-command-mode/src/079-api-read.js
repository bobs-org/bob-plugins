// Bob Command Mode: api.commandMode.read. Another plugin gets the output of a
// read-only bob command, with no run record, toast, or saved editors.
const CM_API_READ_TIMEOUT_MS = 15000;
const CM_API_READ_MAX_BYTES = 8 * 1024 * 1024;

// Settles {ok, code, exitCode, stdout, stderr, reason} and never rejects.
// `code` is null for a command that exited 0. Before a spawn it is `loading`
// (no catalog yet), `unknown` (this bob has no such command), or `refused`;
// after one it is `missing` (no bob), `timeout`, or `exit`.
function cmApiRead(runner, argv, options = {}) {
  const settled = (code, reason, fields = {}) => ({
    ok: code === null, code, exitCode: null, stdout: "", stderr: "", reason, ...fields,
  });
  const words = Array.isArray(argv) ? argv.map(String) : [];
  const catalog = runner.catalog();
  if (!catalog) return Promise.resolve(settled("loading", "bob's commands are still loading"));
  const excluded = cmExcludedReason(catalog, words);
  if (excluded) return Promise.resolve(settled("refused", excluded));
  const entry = cmFindEntryForArgv(catalog, words);
  if (!entry) return Promise.resolve(settled("unknown", "this bob has no such command"));
  if (!cmIsEffectReads(entry)) return Promise.resolve(settled("refused", "this command writes"));
  const { deps } = runner;
  const vaultBase = deps.vaultBase();
  if (deps.isWin32 || !vaultBase) return Promise.resolve(settled("refused", "Command mode needs a local vault"));
  const env = cmBuildChildEnv({
    env: { ...deps.env, NO_COLOR: "1" },
    vaultBase,
    pathModule: deps.path,
    home: deps.home || cmHomeDir({ env: deps.env, osModule: deps.os }),
  });
  const execOptions = {
    cwd: vaultBase, env, timeout: Number(options.timeoutMs) || CM_API_READ_TIMEOUT_MS, maxBuffer: CM_API_READ_MAX_BYTES,
  };
  return new Promise((resolve) => {
    const done = (error, stdout, stderr) => {
      const output = { stdout: String(stdout || ""), stderr: String(stderr || "") };
      if (!error) return resolve(settled(null, null, { ...output, exitCode: 0 }));
      if (error.code === "ENOENT") return resolve(settled("missing", "bob was not found", output));
      if (error.killed) return resolve(settled("timeout", "bob took too long to answer", output));
      const reason = cmFirstErrorLine(output.stderr).replace(/^error:\s*/i, "") ||
        cmFirstMeaningfulLine(output.stderr) || String(error.message || "bob failed");
      return resolve(settled("exit", reason, {
        ...output, exitCode: typeof error.code === "number" ? error.code : null,
      }));
    };
    try {
      runner.childProcess().execFile(deps.resolveBob().path, words, execOptions, done);
    } catch (error) {
      done(error, "", "");
    }
  });
}
