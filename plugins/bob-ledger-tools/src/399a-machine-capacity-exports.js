// Machine capacity test helpers (`295f`, `295g`). Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      machineCapacityAge,
      machineCapacityCreateDom,
      machineCapacityDecode,
      machineCapacityNextExpiry,
      machineCapacityPaint,
      machineCapacityRows,
      machineCapacityTooltip,
      machineCapacityUpdated,
      machineCapacityView,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
