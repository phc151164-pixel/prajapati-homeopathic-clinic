'use strict';

const {readFileSync} = require('node:fs');

function edits(reference,candidate) {
  const previous = Array.from({length:candidate.length + 1},(_,i) => i);
  for (const token of reference) {
    let substitution = previous[0]++;
    for (let i = 0; i < candidate.length; i++) {
      const next = Math.min(previous[i] + 1,previous[i + 1] + 1,substitution + Number(token !== candidate[i]));
      substitution = previous[i + 1];
      previous[i + 1] = next;
    }
  }
  return previous[candidate.length];
}

function score(samples) {
  if (!Array.isArray(samples) || !samples.length) throw Error('Provide a non-empty array of synthetic transcripts.');
  const groups = new Map();
  for (const {language,reference,actual} of samples) {
    if (typeof language !== 'string' || typeof reference !== 'string' || typeof actual !== 'string') {
      throw Error('Each row needs language, reference and actual strings.');
    }
    const words = new Intl.Segmenter(language,{granularity:'word'});
    const graphemes = new Intl.Segmenter(language,{granularity:'grapheme'});
    const tokenize = text => [...words.segment(text.normalize('NFC').toLocaleLowerCase(language))]
      .filter(part => part.isWordLike).map(part => part.segment);
    const letters = tokens => [...graphemes.segment(tokens.join(''))].map(part => part.segment);
    const expected = tokenize(reference);
    if (!expected.length) throw Error('Each reference needs at least one spoken word.');
    const observed = tokenize(actual);
    const referenceLetters = letters(expected);
    const counts = groups.get(language) || {clips:0,words:0,wordErrors:0,graphemes:0,graphemeErrors:0};
    counts.clips++;
    counts.words += expected.length;
    counts.wordErrors += edits(expected,observed);
    counts.graphemes += referenceLetters.length;
    counts.graphemeErrors += edits(referenceLetters,letters(observed));
    groups.set(language,counts);
  }
  return Array.from(groups,([language,counts]) => ({
    language,...counts, wordErrorRate:counts.wordErrors / counts.words,
    graphemeErrorRate:counts.graphemeErrors / counts.graphemes
  }));
}

if (require.main === module) {
  try {
    process.stdout.write(JSON.stringify(score(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2) + '\n');
  } catch (error) {
    process.stderr.write('Cannot score transcripts. ' + (error.code ? 'Provide a readable JSON file.' : error.message) + '\n');
    process.exitCode = 1;
  }
}
module.exports = {score};
