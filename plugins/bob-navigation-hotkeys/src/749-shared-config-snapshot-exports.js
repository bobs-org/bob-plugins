// Shared config snapshot exports. Sibling fragment so the main exports file
// stays under the fragment cap; keeps the twin's registry helpers available
// to tests through the built bundle.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    SHARED_CONFIG_TWIN_VERSION,
    SHARED_CONFIG_MAX_PATHS,
    sharedConfigPath,
    sharedConfigFingerprint,
    sharedConfigSnapshot,
    sharedConfigSnapshotSafe,
    sharedConfigCacheKey,
    sharedConfigBooleanViaSnapshot,
    sharedConfigRawViaSnapshot,
    resetSharedConfigSnapshotCache,
    sharedConfigTestCounters,
    VAULT_ROOT_FILE_DEFAULT,
    VAULT_ROOT_FILE_RESERVED,
    vaultRootPath,
    vaultRootStem,
    vaultRootLabel,
    vaultRootLabelFor,
    vaultRootPathText,
    vaultRootIsPath,
    vaultRootIsLinkTarget,
    vaultRootValidateStem,
    vaultRootExplicitConfigPath,
    vaultRootResolveConfig,
  });
}
