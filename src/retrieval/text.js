const STOPWORDS = new Set(
  `a an and are as at be been but by can could did do does doing for from had has have having he her his how i if in into is it its
   me my of on or our she so than that the their them then there these they this those to too us was we were what when where which
   who whom why will with would you your yours am any all also about may might must should shall just only own same such very
   tell know please want need get got give`.split(/\s+/)
);

/** Very small suffix stemmer — good enough to match plural/tense variants for BM25. */
export function stem(w) {
  if (w.length <= 3 || /\d/.test(w)) return w;
  for (const [suf, rep] of [
    ['ational', 'ate'], ['ization', 'ize'], ['iveness', 'ive'], ['fulness', 'ful'],
    ['ities', 'ity'], ['ility', 'il'], ['ments', 'ment'], ['ness', ''], ['ings', ''], ['ing', ''],
    ['ies', 'y'], ['ied', 'y'], ['edly', ''], ['ed', ''], ['es', ''], ['s', ''],
  ]) {
    if (w.endsWith(suf) && w.length - suf.length >= 3) {
      if (suf === 's' && /(ss|us|is)$/.test(w)) return w;
      return w.slice(0, -suf.length) + rep;
    }
  }
  return w;
}

export function tokenize(text) {
  return (String(text).toLowerCase().match(/[a-z0-9]+(?:\.[0-9]+)?/g) || [])
    .filter((t) => !STOPWORDS.has(t) && (t.length > 1 || /\d/.test(t)))
    .map(stem);
}
