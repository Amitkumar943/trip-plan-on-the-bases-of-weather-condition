export function normalizePlace(value) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function getDuplicateValues(values, normalize = (value) => value) {
  const seen = new Set();
  const duplicates = new Set();

  values.forEach((value) => {
    const normalizedValue = normalize(value);
    if (!normalizedValue) {
      return;
    }

    if (seen.has(normalizedValue)) {
      duplicates.add(normalizedValue);
      return;
    }

    seen.add(normalizedValue);
  });

  return duplicates;
}
