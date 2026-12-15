'use strict';

const fileLimit = 16 * 1024 * 1024;
const pageMarker = /^[\t \f\uFEFF]*【[\t ]*PDF[\t ]+पृष्ठ[\t ]+([0-9०-९]{1,5})[\t ]*】[\t ]*\r?$/gmu;
const hindiDigit = digit => String(digit.charCodeAt(0) - 0x0966);
const normalize = text => text.normalize('NFD').replace(/[\u093c\u200c\u200d]/gu, '')
  .normalize('NFC').replace(/ँ/gu, 'ं').toLowerCase();
const words = text => normalize(text).match(/[\p{L}\p{M}\p{N}]+/gu) || [];
const searchWord = word => /\p{Script=Devanagari}/u.test(word) ? word.replace(/(?<=.{3})(?:ें|ों|ियां)$/u, '') : word;
const fillers = new Set(words('मुझे मेरे मेरी मेरा रोगी मरीज मरीज़ है हैं हूं हूँ था थी थे होता होती होते आता आती आते रहा रहती रहे लगता लगती लगते करता करती करते बहुत ज्यादा भी और या में से का की के को कि पर तक फिर बार रहा ऐसा इस उस एक अपने साथ हो गया गयी गई हुआ हुई'));

function indexHindiRepertory(text) {
  const markers = [...text.matchAll(pageMarker)];
  if (!markers.length || text.slice(0, markers[0].index).replace(/\uFEFF/gu, '').trim()) {
    throw Error('Choose the OCR TXT with PDF page markers.');
  }
  const pages = new Map();
  const rows = [];
  const postings = new Map();
  let previousPage;
  for (const [i, marker] of markers.entries()) {
    const page = Number(marker[1].replace(/[०-९]/gu, hindiDigit));
    if (page < 1 || (previousPage !== undefined && page !== previousPage + 1)) {
      throw Error('The OCR has skipped, repeated or out-of-order PDF pages. Choose the complete file.');
    }
    previousPage = page;
    const body = text.slice(marker.index + marker[0].length, markers[i + 1]?.index).trim();
    if (!body) throw Error('PDF page ' + page + ' has no OCR text.');
    pages.set(page, body);
    const lines = body.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
    for (const [line, content] of lines.entries()) {
      const separator = content.match(/^(.{2,140}?)(?:-{2,}|[—–]|\s+-\s+|-[\t ]+)/u);
      const heading = separator?.[1].trim() || '';
      const afterHeading = separator ? content.slice(separator[0].length) : '';
      const english = heading.match(/\(\s*([A-Za-z][A-Za-z -]{3,55})\s*\)/u)?.[1].trim() ||
        afterHeading.match(/^\s*\(\s*([A-Za-z][A-Za-z -]{3,55})\s*\)\s*(?:-{2,}|[—–])/u)?.[1].trim();
      const id = rows.length;
      const terms = new Set(words([content, lines[line + 1] || ''].join(' ')).map(searchWord));
      rows.push({page, heading, english, headingWords: new Set(words(heading).map(searchWord)), content, following: lines[line + 1] || ''});
      for (const word of terms) {
        if (!postings.has(word)) postings.set(word, []);
        postings.get(word).push(id);
      }
    }
  }
  return {pages, rows, postings, first: pages.keys().next().value, last: previousPage};
}

function findHindiRepertory(index, query, symptom = false) {
  if (!index) return {matches: [], total: 0};
  const tokens = words(query.slice(0, 350)).filter(token => !symptom || !fillers.has(token)).map(searchWord);
  const unique = [...new Set(tokens)].slice(0, 16);
  if (!unique.length) return {matches: [], total: 0};
  const required = symptom ? Math.max(1, Math.ceil(unique.length * .65)) : unique.length;
  const counts = new Map();
  for (const token of unique) {
    for (const id of index.postings.get(token) || []) counts.set(id, (counts.get(id) || 0) + 1);
  }
  const phrase = unique.join(' ');
  const results = [];
  for (const [id, count] of counts) {
    if (count < required) continue;
    const row = index.rows[id];
    const headingCount = unique.filter(word => row.headingWords.has(word)).length;
    const contentWords = words(row.content).map(searchWord);
    const contiguous = (' ' + contentWords.join(' ') + ' ').includes(' ' + phrase + ' ');
    if (symptom && headingCount < required && !contiguous) continue;
    results.push({page: row.page, heading: row.heading, text: [row.content, row.following].filter(Boolean).join(' ').slice(0, 360),
      ...(symptom && headingCount === unique.length && row.english ? {english:row.english} : {}),
      score: Number(contiguous) * 8 + count * 3 + headingCount * 2});
  }
  results.sort((a, b) => b.score - a.score || a.page - b.page);
  const seen = new Set();
  const distinct = results.filter(({page, heading, text}) => {
    const key = page + '\n' + (symptom && heading || text);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {matches: distinct.slice(0, symptom ? 3 : 25).map(({score, ...match}) => match),
    total: distinct.length};
}

if (typeof module !== 'undefined') module.exports = {indexHindiRepertory, findHindiRepertory};
else {
  let account;
  let index;
  let pending = Promise.resolve();
  const summary = () => index ? {pages:index.pages.size, first:index.first, last:index.last} : null;

  async function storage(file) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('phc-hindi-repertory', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(Error('Could not open browser storage.'));
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('files', file ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('files');
        const request = file ? store.put(file, account) : store.get(account);
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(Error('Could not save or read the Hindi OCR on this device.'));
      });
    } finally {
      db.close();
    }
  }

  async function parse(file) {
    if (!(file instanceof Blob) || !file.size || file.size > fileLimit) throw Error('Choose a non-empty OCR TXT under 16 MB.');
    let text;
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()); }
    catch { throw Error('Choose a UTF-8 OCR TXT file.'); }
    return indexHindiRepertory(text);
  }

  self.onmessage = ({data}) => {
    pending = pending.then(async () => {
      try {
        let result;
        if (data.action === 'open') {
          account = data.account;
          const file = await storage();
          index = file ? await parse(file) : undefined;
          result = summary();
        } else if (data.action === 'import') {
          const next = await parse(data.file);
          await storage(data.file);
          index = next;
          result = summary();
        } else if (data.action === 'search') {
          result = data.queries.map(query => findHindiRepertory(index, query, data.symptom));
        } else if (data.action === 'page') {
          result = index?.pages.get(data.page) || '';
        } else throw Error('Unknown Hindi OCR request.');
        self.postMessage({id:data.id,result});
      } catch (error) {
        self.postMessage({id:data.id,error:error.message});
      }
    });
  };
}
