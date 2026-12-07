// Test-facing exports for the Root Card kit (bob-cli-t6.2 card-core).
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      VAULT_ROOT_PATH,
      VAULT_ROOT_CARD_KIND,
      vaultRootPathText,
      vaultRootIsPath,
      rootCardPathIsDatedOrAllTime,
      rootCardPathCanChangeMembership,
      rootCardPathIsRelevant,
      rootCardHandleSourceEvent,
      vaultRootCardStem,
      vaultRootCardTitleModel,
      vaultRootCardLint,
      vaultRootCardTimeRow,
      vaultRootCardQuarter,
      vaultRootCardDayNotePath,
      vaultRootCardLifeFromReport,
      vaultRootCardModel,
      ROOT_CARD_SURFACE_CLASS,
      ROOT_CARD_MOUNT_ATTR,
      ROOT_CARD_ICON_PREFERRED,
      ROOT_CARD_ICON_FALLBACK,
      rootCardResolvedIcon,
      rootCardBuildEl,
      ROOT_CARD_HOST_KIND,
      ROOT_CARD_HOST_SURFACE_CLASS,
      ROOT_CARD_READING_PRIORITY,
      rootCardMountedInSurface,
      BobLedgerToolsRootCardMixin,
      ROOT_CARD_FOOT_KIND,
      BobLedgerToolsRootCardFootMixin,
    });
  }
} catch (_) {}
