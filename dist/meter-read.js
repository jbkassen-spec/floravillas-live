// Picks the most likely meter reading from the text a phone found in a photo.
// It is only a suggestion: a person always checks it against the photo.
globalThis.floraReading = (lines, { number = '', last = null } = {}) => {
  const clean = (s) => s.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const known = clean(number);
  const found = [];
  for (const { text, height = 0 } of lines) {
    // Meter wheels are often read with gaps, so join digits that stand apart: "4 5 2 1 0".
    const joined = text.replace(/(?<=\d)[ ·|:](?=\d)/g, '');
    for (const word of joined.split(/[^0-9A-Za-z.,]+/)) {
      if ((word.match(/\d/g) || []).length < 3) continue;
      // Letters that are really digits, but only in a word that is mostly digits.
      const letters = (word.match(/[A-Za-z]/g) || []).length;
      if (letters > 1) continue;
      const fixed = word.replace(/[OoQD]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(',', '.').replace(/\.+$/, '');
      if (!/^\d{3,8}(\.\d{1,3})?$/.test(fixed)) continue;
      if (known && (clean(word) === known || clean(fixed) === known)) continue;
      const value = Number(fixed);
      if (last !== null && value < Number(last)) continue; // meters never run backwards
      const whole = fixed.split('.')[0].length;
      let score = height + (whole >= 4 && whole <= 6 ? 10 : 0);
      if (last !== null) score += 40 / (1 + (value - Number(last)) / 500); // close to the last reading
      // Leading zeros are dropped and at most two decimals are kept, as in our records.
      found.push({ value: String(Math.trunc(value * 100) / 100), score });
    }
  }
  found.sort((a, b) => b.score - a.score);
  return found[0]?.value ?? '';
};
