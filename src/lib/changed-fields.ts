/**
 * The fields of `after` that differ from `before`. Edits send only these, so
 * saving one never undoes what someone else changed in the others meanwhile.
 */
export function changedFields<T extends Record<string, string | number | null>>(
  before: T,
  after: T,
): Partial<T> {
  return Object.fromEntries(
    Object.entries(after).filter(([key, value]) => value !== before[key]),
  ) as Partial<T>;
}
