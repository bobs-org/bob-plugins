// Machine capacity test helpers (`295f`). Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      machineCapacityDecode,
      machineCapacityNextExpiry,
      machineCapacityRows,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
