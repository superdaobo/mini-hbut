/** Browser-local cosmetic saves, not authentication. Native/old origins retain their exact keys. */
export function localSaveKey(key, frameName = '') {
  return /^mh-playground:oid_[0-9a-f]{64}$/.test(frameName)
    ? frameName + ':' + key : key
}
