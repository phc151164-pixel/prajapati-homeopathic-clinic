(() => {
  'use strict';

  const endpoint = 'smart-clinic';
  const normalize = text => text.normalize('NFC').toLowerCase().replace(/œ/g, 'oe')
    .normalize('NFD').replace(/([a-z])\p{M}+/gu, '$1').normalize('NFC');
  const chartLabels = new Map([
    ['chief complaint', 'Chief complaint'], ['मुख्य शिकायत', 'Chief complaint'],
    ['duration', 'Duration'], ['अवधि', 'Duration'],
    ['patient history', 'Patient history'], ['मरीज का इतिहास', 'Patient history']
  ]);
  const classicalHeadings = [
    'Chief complaint', 'Onset and duration', 'Location and sensation',
    'Aggravating and relieving factors', 'Accompanying symptoms',
    'Sleep, appetite and thirst', 'Patient-reported mood or stress',
    'Past and family history', 'Current medicines and allergies'
  ];
  const historyFormHeadings = ['Chief complaint', 'Duration', 'Patient history', ...classicalHeadings.slice(1)];
  const caseRecordHeadings = [...historyFormHeadings,
    'Mental symptoms', 'Physical symptoms', 'Investigations or lab results'];
  const historyHeadingNames = new Map(caseRecordHeadings.map(heading => [normalize(heading), heading]));

  function historyHeading(line) {
    const match = line.match(/^\s*([^:：]+)[:：](.*)$/u);
    if (!match) return null;
    const key = normalize(match[1]).trim();
    const heading = chartLabels.get(key) || historyHeadingNames.get(key);
    return heading ? {heading, text: match[2].trim()} : null;
  }

  function historyWithHeadings(notes) {
    const text = draftChart(notes || '');
    const present = new Set(text.split(/\r?\n/u).map(line => historyHeading(line)?.heading));
    const missing = historyFormHeadings.filter(heading => !present.has(heading));
    return [text.trimEnd(), ...missing.map(heading => heading + ':')].filter(Boolean).join('\n\n');
  }

  function historyWithoutEmptyHeadings(notes) {
    const kept = [];
    let hasContent = false;
    for (const line of draftChart(notes).split(/\r?\n/u).reverse()) {
      const heading = historyHeading(line);
      if (heading) {
        if (heading.text || hasContent) kept.push(line);
        hasContent = false;
      } else {
        if (line.trim()) hasContent = true;
        kept.push(line);
      }
    }
    return kept.reverse().join('\n').replace(/\n{3,}/gu, '\n\n').trim();
  }
  function draftChart(transcript) {
    return transcript.split(/\n/u).map(line => {
      const label = line.match(/^\s*([^:：]+)[:：]\s*(.+)$/u);
      const heading = label && chartLabels.get(normalize(label[1]).trim());
      return heading ? heading + ': ' + label[2].trim() : line;
    }).join('\n');
  }
  function transcriptDraft(transcript) {
    // Spoken headings can delimit sections even when recognition returns one line.
    const labels = /(?:^|[.?!।]\s+|\n+)(chief complaint|duration|patient history|मुख्य शिकायत|अवधि|मरीज का इतिहास)\s*[:：,]?\s+(?=\S)/giu;
    return draftChart(transcript.replace(labels, (match, heading, offset) => {
      const prefix = match.slice(0, match.indexOf(heading)).trim();
      return (offset ? prefix + '\n' : '') + heading + ': ';
    }));
  }

  const historyCues = [
    [/\b(?:started|began|since|for (?:\d+|one|two|three|four|five|six|seven|a few|several) (?:days?|weeks?|months?|years?)|(?:din|hafte|mahine|saal) se)\b|शुरू|पहले से|(?:दिन|हफ्त[ेों]|महीन[ेों]|साल|घंट[ेों])\s*से|(?:कल|परसों|आज|बचपन)\s*से/iu, 1],
    [/\b(?:pain|ache|burning|tingling|numb(?:ness)?|stinging|throbbing|stiffness|pressure|dard|jalan|chubhan|sunn)\b|दर्द|पीड़ा|जलन|चुभन|झनझन|सनसनाहट|सुन्न|अकड़न|दबाव/iu, 2],
    [/\b(?:worse|better|aggravates?|relie(?:f|ves?)|improves?|gets? (?:worse|better)|(?:badh|kam) (?:jata|jati|hota|hoti)|aaram|rahat)\b|(?:बढ़|बढ|कम)\s*(?:जात[ाीे]|होत[ाीे]|पड़)|बढ़ता|बढ़ती|आराम|राहत/iu, 3],
    [/\b(?:along with|accompanied by|also (?:have|feel|get)|saath (?:me|mein)|bhi (?:hai|hota|hoti))\b|साथ\s*(?:में|ही)|भी\s*(?:है|होत[ाीे]|आत[ाीे])/iu, 4],
    [/\b(?:sleep\w*|insomnia|appetite|thirst\w*|neend|bhookh?|pyaa?s)\b|नींद|भूख|प्यास/iu, 5],
    [/\b(?:stress(?:ed)?|anxious|anxiety|worr\w*|sad|mood|tension|ghabrahat|chinta|udaasi)\b|तनाव|चिंता|घबराहट|उदास|मूड/iu, 6],
    [/\b(?:family history|my (?:mother|father|sister|brother|parents?)|in the past|previously diagnosed|had surgery|hospitali[sz]ed|pehle (?:tha|thi)|ghar mein)\b|परिवार में|मेरे (?:पिता|भाई)|मेरी (?:माँ|मां|बहन)|पहले (?:मुझे|भी हुआ)|ऑपरेशन हुआ|भर्ती हुआ/iu, 7],
    [/\b(?:taking|take|on) (?:\w+ ){0,2}(?:medicine|medication|tablets?)\b|\b(?:allerg\w*|dawai|davai|goli|medicine|medication)\b|एलर्जी|दवा|दवाई|गोली/iu, 8]
  ];
  const patientWording = /(?:^|\s)(?:मुझे|मुझको|मुझमें|मेरे|मेरी|मेरा|हमको|मैं|मुझसे)(?=\s|$)|\b(?:i|my|mujhe|mujhko|mere|meri|mera|main)\b/iu;
  const historyQuestion = /\?|(?:^|\s)(?:क्या|कब|कितने|कहाँ|कहां|क्यों|कैसे|कितनी|कौन सी)(?=\s|$)|\b(?:do you|did you|are you|have you|how long|what is|when did|kab se|kya aap)\b/iu;
  const emotionQuestion = /^(?:(?:doctor|clinician|डॉक्टर)\s*[:：]\s*)?(?:क्या\s|kya\s|(?:do you|did you|are you|have you)\b)/iu;

  function reportedHistoryDraft(transcript) {
    const sections = classicalHeadings.map(() => new Set());
    let firstComplaint;
    let speaker = '';
    let askingDuration = false;
    const labels = new Map(classicalHeadings.map((heading, i) => [normalize(heading), i]));
    labels.set('duration', 1);
    labels.set('मुख्य शिकायत', 0);
    labels.set('अवधि', 1);
    function capture(text, explicit, continuation) {
      if (!text) return;
      if (historyQuestion.test(text)) {
        askingDuration = /कब से|कितने दिन|कितने समय|\b(?:how long|when did .*start|kab se|kitne din)\b/iu.test(text);
        return;
      }
      const durationAnswer = askingDuration && historyCues[0][0].test(text);
      askingDuration = false;
      if (
          /\b(?:i recommend|i prescribe|you should|take this medicine)\b|आपको\s*(?:लेना चाहिए|दवा लेनी)|मैं\s*(?:दवा लिख|सलाह दे)/iu.test(text)) return;
      if (explicit !== undefined) {
        sections[explicit].add(text);
        return;
      }
      if (speaker !== 'patient' && !durationAnswer && !continuation && !patientWording.test(text)) return;
      const mood = mindVocabulary.some(([, pattern]) => pattern.test(normalizePhrase(text)));
      for (const [cue, section] of historyCues) {
        const matched = cue.test(text) || (section === 6 && mood);
        if (matched && (section !== 4 || hasSymptom(text))) sections[section].add(text);
      }
      if (!firstComplaint && !sections[0].size && !mood && !unresolvedNegation(normalizePhrase(text)) &&
          !uncertain.test(text) && !historyCues.slice(5).some(([cue]) => cue.test(text)) && hasSymptom(text)) {
        firstComplaint = text;
      }
    }
    for (const line of transcriptDraft(transcript).split(/\r?\n/u)) {
      const turn = line.match(/^\s*(patient|pt\.?|मरीज|मरीज़|रोगी|doctor|dr\.?|clinician|डॉक्टर)\s*[:：]\s*(.*)$/iu);
      if (turn) speaker = /^(?:patient|pt\.?|मरीज|मरीज़|रोगी)$/iu.test(turn[1]) ? 'patient' : 'clinician';
      if (speaker === 'clinician') continue;
      let text = (turn?.[2] ?? line).trim();
      const labelled = text.match(/^([^:：]+)[:：]\s*(.*)$/u);
      const explicit = labelled ? labels.get(normalize(labelled[1]).trim()) : undefined;
      if (explicit !== undefined) text = labelled[2];
      let continuation = false;
      for (const part of text.match(/[^.!?।॥;]+[.!?।॥;]*/gu) || []) {
        if (historyQuestion.test(part)) continuation = false;
        capture(part.trim(), explicit, continuation);
        if (!historyQuestion.test(part) && patientWording.test(part)) continuation = true;
      }
    }
    if (!sections[0].size && firstComplaint) sections[0].add(firstComplaint);
    return sections.map((values, i) => ({heading: classicalHeadings[i], values: [...values]}))
      .filter(section => section.values.length);
  }

  function mergeReportedHistory(notes, sections, limit) {
    const lines = notes ? notes.split('\n') : [];
    for (const {heading, values} of sections) {
      const prefix = heading + ':';
      let at = lines.findLastIndex(line => historyHeading(line)?.heading === heading);
      const existing = new Set(at < 0 ? [] : [historyHeading(lines[at]).text]);
      while (at >= 0 && at + 1 < lines.length && lines[at + 1].startsWith('  ')) existing.add(lines[++at].trim());
      for (const value of values) {
        if (existing.has(value)) continue;
        const next = [...lines];
        let insertAt = at;
        if (at === -1) {
          next.push(prefix + ' ' + value);
          insertAt = next.length - 1;
        } else if (historyHeading(next[at])?.text === '') {
          next[at] = prefix + ' ' + value;
        } else {
          next.splice(++insertAt, 0, '  ' + value);
        }
        if (next.join('\n').length > limit) return {text: lines.join('\n'), truncated: true};
        lines.splice(0, lines.length, ...next);
        at = insertAt;
        existing.add(value);
      }
    }
    return {text: lines.join('\n'), truncated: false};
  }

  function caseRecordSections(notes, observations, followUp) {
    const sections = new Map(caseRecordHeadings.map(heading => [heading, []]));
    const headings = new Map(caseRecordHeadings.map(heading => [normalize(heading), heading]));
    const other = [];
    let current = other;
    for (const line of draftChart(notes).split(/\r?\n/u)) {
      const match = line.match(/^\s*([^:：]+)[:：]\s*(.*)$/u);
      const heading = match && headings.get(normalize(match[1]).trim());
      if (heading) current = sections.get(heading);
      if ((heading ? match[2] : line).trim()) current.push((heading ? match[2] : line).trim());
    }
    const result = Array.from(sections, ([label, lines]) => ({label, value: lines.join('\n')}));
    result.push({label: 'Unlabelled source notes', value: other.join('\n')},
      {label: 'Clinician observations', value: observations.trim()},
      {label: 'Clinician follow-up plan', value: followUp.trim()});
    return result;
  }

  const symptomVocabulary = [
    [/स[िे]र\s*(?:में\s+|का\s+)?(?:(?:बहुत|तेज\u093c?)\s+)?(?:दर्द|पीड़ा)|सर\s+(?:दर्द|पीड़ा)|\b(?:sar|sir|seer)\s*(?:me(?:in)?\s+|ka\s+)?(?:(?:bahut|bohut|tez)\s+)?dard\b|\bheadaches?\b/giu, 'head pain', 'Head'],
    [/ख[ााँं]+स[ीि](?:\s|[।,.!?;]|$)|(?:खाँस|खांस)(?:ना|ती|ता|ते)|\b(?:khans[iy]|khasi|khaansi|khaasi|cough(?:s|ing)?)\b/giu, 'cough', 'Cough'],
    [/दबाव|dabav|dabaav|pressing/giu, 'pressing'],
    [/दाहिनी तरफ|दाईं तरफ|dahini taraf|right side/giu, 'right'],
    [/बाईं तरफ|baayi taraf|bain taraf|left side/giu, 'left'],
    [/झुकने पर|jhukne par|stooping/giu, 'stooping'],
    [/कनपटी|kanpati|temples?/giu, 'temples'],
    [/अंधेरा|अँधेरा|andhera|darkness/giu, 'darkness'],
    [/मतली|जी मिचल|matli|jee michal|\bnausea\b/giu, 'nausea'],
    [/उल्टी|उलटी|\bulti\b|vomit(?:ing)?/giu, 'vomiting'],
    [/दस्त|\bdast\b|diarrh[oe]+a/giu, 'diarrh'],
    [/कब्ज़?|\bkabz\b|constipation/giu, 'constipation'],
    [/चक्कर|\bchakkar\b|dizz(?:y|iness)|vertigo/giu, 'vertigo'],
    [/प्यास|प्‍यास|\bpyaas\b|thirst/giu, 'thirst'],
    [/जलन|\bjalan\b|burning/giu, 'burning'],
    [/बुखार|\bbukhar\b|fever/giu, 'fever']
  ];
  // Common spoken phrases mapped to words printed in Kent's chapter/rubric headings.
  const mindVocabulary = [
    ['anxiety', /घबरा(?:हट|ता|ती|ते|ना)|चिंता|चिन्ता|फ\u093c?िक्र|\b(?:ghabra\w*|chinta|fikar|fikr|worried|worry|anxious|anxiety)\b/iu],
    ['restlessness', /बेचैन|अशांत|\b(?:bechain\w*|restless\w*|uneasy)\b/iu],
    ['fear', /डर(?!ावन)|भय(?!ानक|ावह)|खौफ|ख़ौफ़|\b(?:dar|darr|bhay|khauf|fear\w*|afraid|scared)\b/iu],
    ['anger', /गुस्सा|गुस्स[ेा]|क्रोध|\b(?:guss[ae]|gussa|krodh|angry|anger)\b/iu],
    ['irritability', /चि[ड़ड]\u093c?चि[ड़ड]|झुंझल|झुँझल|\b(?:chidchid\w*|chidhchid\w*|jhunjhla\w*|irritab\w*|annoyed easily|easily annoyed)\b/iu],
    ['sadness', /उदास(?!ीन)|मायूस|मन\s*(?:भारी|उख[डड़]ा)|दिल\s*(?:भारी|बुझा\s*बुझा)|\b(?:udaas(?:i)?|udas(?:i)?|mayus\w*|sad|sadness|low mood|feel(?:ing)? down|(?:dil|mann?) (?:bahut )?bhaari|(?:dil|mann?) (?:bahut )?bhari)\b/iu],
    ['weeping', /रोना|रो\s+(?:प[ड़ड]|दे|दिया)|आ[ँं]सू\s*(?:आ|निकल)|आ[ँं]ख[ोों]*\s*भर\s*(?:आ|जात)|\b(?:rona|ro pad\w*|aans(?:u|oo) (?:aa|nikal)\w*|cry|cries|crying|weeping|tearful)\b/iu],
    ['grief', /शोक|किसी\s*अपने\s*के\s*(?:गु[ज़ज]\u093c?र|चल\s*बस)|\b(?:shok|grief|griev\w*|bereave\w*|grieving a loss)\b/iu],
    ['despair', /हताश|निराशा|उम्मीद\s*खो|\b(?:hataash\w*|nirasha|despair|hopeless\w*)\b/iu],
    ['concentration difficult', /ध्यान\s*(?:न(?:हीं|ही)\s*लग|भटक|लगाने में (?:दिक्कत|मुश्किल))|एकाग्र\S*\s*(?:में (?:दिक्कत|कमी)|न(?:हीं|ही))|\b(?:dhya+n (?:nahi|nahin|nhi) lag\w*|dhya+n bhatak\w*|(?:difficulty|trouble) (?:with |in )?(?:concentrating|concentration|focusing)|(?:cannot|can't|can’t) (?:focus|concentrate))\b/iu],
    ['forgetful', /भूल\s*(?:जा|गया|गई)|भुलक्कड़|याद\s*(?:न(?:हीं|ही)\s*रह|दाश्त\s*कम[ज़ज]ोर)|\b(?:bhool ja\w*|bhul ja\w*|yaad (?:nahi|nahin|nhi) reh\w*|forget\w*|poor memory|weak memory)\b/iu],
    ['confidence want self', /आत्म[-\s]?विश्वास\s*(?:कम|की कमी|न(?:हीं|ही))|\b(?:atma\s*vishwas kam|self[- ]confidence (?:is )?low|(?:low|lack of) (?:self[- ]?)?confidence)\b/iu],
    ['company aversion', /अकेल[ेी]\s*(?:रहना|रहने)\s*(?:ही\s*)?(?:पसंद|अच्छा\s*लगत[ाी])|(?:लोगों|किसी)\s*से\s*मिलने\s*का\s*मन\s*न(?:हीं|ही)|\b(?:akel[ei] rehna (?:hi )?(?:pasand|(?:achha|accha|achchha) lagt[ai])|(?:kisi|logon) se milne ka man[n]? (?:nahi|nahin|nhi)|prefer(?:s)? to be alone|avoid(?:s|ing)? company|aversion to company)\b/iu],
    ['forsaken feeling', /सबने\s*(?:मेरा\s*साथ\s*|मुझे\s*(?:अकेल[ाी]\s*)?|अकेल[ाी]\s*)?छो[ड़ड]\u093c?\s*दिया|\b(?:feel(?:s|ing)? (?:forsaken|abandoned)|forsaken feeling|sabne (?:mera saath |mujhe (?:akel[ai] )?|akel[ai] )?chho[dr] diya)\b/iu],
    ['home sickness', /घर\s*की\s*याद\s*(?:आ|सता)|\b(?:ghar ki yaad (?:aa|sata)\w*|homesick(?:ness)?|miss(?:ing)? (?:my )?home)\b/iu],
    ['remorse', /पछतावा|\b(?:pachhta(?:wa|va)|pachta(?:wa|va)|remorse(?:ful)?)\b/iu],
    ['dwells past disagreeable', /पुरानी\s*(?:बुरी|दुखद)\s*बातें\s*(?:सोच|याद)|\b(?:purani (?:buri|dukhi) baat\w* (?:soch|yaad)\w*|dwell\w* on (?:bad |unpleasant )?past events)\b/iu],
    ['offended easily', /बात\s*बात\s*(?:पर\s*)?बुरा\s*लग|जल्दी\s*बुरा\s*लग|\b(?:jaldi bura lag\w*|easily offended|offended easily)\b/iu],
    ['suspicious', /शक\s*(?:कर|हो|रह)|संदेह\s*कर|\b(?:shak kar\w*|shak ho\w*|suspicious|mistrustful)\b/iu],
    ['jealousy', /ईर्ष्या|इर्ष्या|\b(?:irshya|eershya|jealous\w*)\b/iu],
    ['impatience', /अधीर|सब्र\s*न(?:हीं|ही)|\b(?:adheer\w*|sabr (?:nahi|nahin|nhi)|impatien\w*)\b/iu],
    ['indifference', /उदासीन|\b(?:udaseen|udasin|indifferen\w*|apathetic|apathy)\b/iu],
    ['timidity', /संकोची|झिझक|\b(?:sankochi|jhijhak|timid\w*|shy|shyness)\b/iu],
    ['hurry', /हमेशा\s*जल्दी\s*में|\b(?:hamesha jaldi mein|always in a hurry)\b/iu],
    ['obstinate', /ज़िद्दी|जिद्दी|\b(?:ziddi|jiddi|obstinate|stubborn)\b/iu],
    ['quarrelsome', /झगड़ालू|झगडालू|\b(?:jhagdalu|jhagdaalu|quarrelsome)\b/iu]
  ];
  const constipationWording = /कब्[ज़ज]|क़ब्[ज़ज]|क[ॉो]?[ंन्]*स[तट्]+[िी]प[ेै]श[न्]+|\b(?:kab[sz]|qabz|constipat\w*)\b/iu;
  const unsuccessfulBowelMovement = /(?:मल|स्टूल|पाखाना|शौच)\s*(?:भी\s*)?न(?:हीं|ही)\s*(?:आ|हो|निकल)|\b(?:no bowel movements?|no stools?|(?:cannot|can['’]t) (?:pass (?:a )?stool|have a bowel movement))\b/iu;
  const unsuccessfulFresh = /फ्रेश\s+न(?:हीं|ही)\s+हो\s*पा?[तट]/iu;
  const chapterVocabulary = [
    ['Vertigo', 'vertigo', /चक्कर|(?:सिर|कमरा|दुनिया)\s+घूमत|\b(?:chakkar|dizzy|dizziness|vertigo|room (?:is )?spinning)\b/iu],
    ['Eye', 'pain', /आँख(?:ों)?\s*(?:में\s*)?दर्द|आंख(?:ों)?\s*(?:में\s*)?दर्द|\b(?:eye pain|aankh (?:mein |me )?dard)\b/iu],
    ['Vision', 'dim', /धुंधला\s*(?:दिख|देख)|धुँधला\s*(?:दिख|देख)|\b(?:blurred vision|blurry vision|dhundhla dikh)\b/iu],
    ['Ear', 'pain', /कान\s*(?:में\s*)?दर्द|\b(?:earache|ear pain|kaan (?:mein |me )?dard)\b/iu],
    ['Hearing', 'impaired', /कम\s*सुनाई|सुनाई\s*कम|\b(?:hearing loss|poor hearing|kam sunai)\b/iu],
    ['Nose', 'sneezing', /छींक|\b(?:chheenk|cheenk|sneez\w*)\b/iu],
    ['Nose', 'discharge', /नाक\s*(?:बह|से\s*पानी)|\b(?:runny nose|nasal discharge|naak (?:beh\w*|se paani))\b/iu],
    ['Nose', 'obstruction', /नाक\s*(?:बंद|बन्द|जाम|भरी)|\b(?:blocked nose|stuffy nose|nasal congestion|naak (?:band|bandh|jam))\b/iu],
    ['Nose', 'coryza', /[ज़ज][ुू]काम|न[ज़ज]ला|\b(?:zukaa?m|jukaa?m|nazla|nazala|cold in (?:the )?head|coryza)\b/iu],
    ['Chill', 'chilliness', /ठ[ंण]ड(?:ी)?\s*लग|\b(?:thand lag\w*|feel(?:s|ing)? cold|chilliness)\b/iu],
    ['Face', 'pain', /चेहरे\s*(?:में\s*)?दर्द|\b(?:facial pain|face pain|chehre (?:mein |me )?dard)\b/iu],
    ['Mouth', 'dryness', /मुँह\s*सूख|मुंह\s*सूख|\b(?:dry mouth|munh sookh\w*)\b/iu],
    ['Teeth', 'pain', /दाँत\s*(?:में\s*)?दर्द|दांत\s*(?:में\s*)?दर्द|\b(?:toothache|tooth pain|daant (?:mein |me )?dard)\b/iu],
    ['Throat', 'pain', /गल[ेा]\s*(?:में\s*)?(?:दर्द|खराश)|\b(?:sore throat|throat pain|gale (?:mein |me )?(?:dard|kharash))\b/iu],
    ['External Throat', 'swelling', /गर्दन\s*(?:में\s*|की\s*)?सूजन|\b(?:neck swelling|swollen neck|gardan (?:mein |me )?sujan)\b/iu],
    ['Stomach', 'nausea', /मतली|जी\s*मिचल|उल्?टी\s*(?:जैसा|की इच्छा|आने जैसा)|\b(?:matli|j[ie]+ michal\w*|nausea|nauseous|queasy|feel like vomiting)\b/iu],
    ['Stomach', 'hiccough', /हिचक[ीि](?:याँ|यां|यों)?|\b(?:hichki|hichkiyan|hiccu(?:p|ps|pping)|hiccoughs?)\b/iu],
    ['Stomach', 'eructations', /डकार|\b(?:dakaar|dakar|belch\w*|burp\w*|eructations?)\b/iu],
    ['Stomach', 'vomiting', /उल्?टी(?!\s*(?:जैसा|की इच्छा|आने जैसा))|\b(?:ulti|vomit(?:ed|ing|s)?|throw(?:ing)? up|threw up)\b/iu],
    ['Stomach', 'thirst', /प्यास|प्‍यास|\b(?:pyaas|pyas|thirsty|thirst)\b/iu],
    ['Abdomen', 'pain', /पेट\s*(?:(?:में|का)\s*)?(?:(?:बहुत|काफी|काफ़ी|ज़्यादा|ज्यादा|तेज़|तेज|अधिक)\s+)*(?:दर्द|पीड़ा)|\b(?:abdominal pain|belly pain|stomachache|pet (?:mein |me )?(?:(?:bahut|bohot|zyada|tez) )*dard)\b/iu],
    ['Rectum', 'constipation', constipationWording],
    ['Rectum', 'diarrh', /दस्त|पतल[ेा]\s*(?:मल|दस्त)|लू[ज़ज]\u093c?\s*मोशन|मुझे\s+(?:(?:एकदम|ईकदम|अचानक)(?:\s+से)?\s+)?लू[ज़ज]\u093c?\s+(?:हो|आ)|\b(?:dast|loose motions?|diarrh[oe]+a)\b/iu],
    ['Stool', 'hard', /(?:सख्त|सख़्त|कड़[ाे])\s*मल|(?:स्टूल|मल|पाखाना)(?:\s+(?:जो|है|व[हो]|काफी|काफ़ी|बहुत|ज़्यादा|ज्यादा)){0,6}\s+(?:टाइट|सख्त|सख़्त|हार्ड|कड़ा)|\b(?:hard stools?|stools? (?:is |are |comes? out )?(?:very )?hard|sakht mal)\b/iu],
    ['Bladder', 'urging frequent', /बार[ -]*बार\s*(?:पेशाब|मूत्र)|\b(?:frequent urination|baar baar peshab)\b/iu],
    ['Kidneys', 'pain', /गुर्द[ेो]\s*(?:में\s*)?दर्द|\b(?:kidney pain|gurde (?:mein |me )?dard)\b/iu],
    ['Prostate gland', 'swelling', /प्रोस्टेट\s*(?:में\s*|की\s*)?सूजन|\b(?:swollen prostate|prostate swelling)\b/iu],
    ['Urethra', 'burning', /पेशाब\s*(?:के समय|करते समय|में)\s*जलन|\b(?:burning urination|burning (?:when|while) urinating|peshab mein jalan)\b/iu],
    ['Urine', 'bloody', /पेशाब\s*में\s*खून|\b(?:blood in (?:the )?urine|bloody urine|peshab mein khoon)\b/iu],
    ['Genitalia Male', 'pain testes', /अंडकोष\s*(?:में\s*)?दर्द|\b(?:testicular pain|testicle pain)\b/iu],
    ['Genitalia Female', 'menses painful', /पीरियड\s*(?:में\s*|का\s*)?दर्द|दर्दनाक\s*माहवारी|\b(?:painful periods|menstrual cramps|period pain)\b/iu],
    ['Larynx and Trachea', 'hoarseness', /आवा[ज़ज]\u093c?\s*(?:बैठ|भारी|भर्रा)|गल[ाे]\s*(?:बैठ|भर्रा)|\b(?:hoarse(?:ness)?|a?awaz baith\w*|gala baith\w*|raspy voice)\b/iu],
    ['Respiration', 'difficult', /साँस\s*फूल|सांस\s*फूल|साँस\s*लेने\s*में\s*दिक्कत|\b(?:shortness of breath|difficulty breathing|saans phool\w*)\b/iu],
    ['Expectoration', 'bloody', /बलगम\s*में\s*खून|\b(?:blood in (?:the )?phlegm|bloody sputum|balgam mein khoon)\b/iu],
    ['Chest', 'pain', /(?:सीने|छाती)\s*(?:में\s*)?(?:दर्द|पीड़ा)|\b(?:chest pain|(?:seene|chha?ati) (?:mein |me )?dard)\b/iu],
    ['Chest', 'palpitation', /दिल\s*(?:बहुत\s+)?तेज\u093c?\s*धड़क|दिल\s*की\s*(?:तेज\u093c?\s+)?धड़कन\s*(?:बढ़|तेज\u093c?)|\b(?:palpitations?|racing heart|heart (?:is )?racing|dil tez dhadak\w*)\b/iu],
    ['Chest', 'swelling axillary glands', /(?:बगल|कांख|काँख|एक्ज\u093c?िला|एक्सिला)(?:[^।.!?,]{0,36})(?:गाँठ|गांठ|गिठान|गठान|सूजन)|\b(?:(?:axilla|axillary region|underarm|armpit).{0,32}(?:lump|swelling)|(?:lump|swelling).{0,32}(?:armpit|underarm|axilla))\b/iu],
    ['Extremities', 'cracks feet heel', /एड\u093c?(?:ी|िय[ाँांों]+)\s*(?:भी\s*)?फट|\b(?:cracked heels?|heels? (?:are )?cracked)\b/iu],
    ['Skin', 'cracks bloody', /(?:खून|रक्त)\s*(?:भी\s*)?(?:निकल|बह).{0,22}एड\u093c?|(?:फटी|फटे)\s*एड\u093c?.{0,25}(?:खून|रक्त)|\b(?:blood|bleed\w*)\b.{0,28}\b(?:cracked heels?|heel cracks?)\b/iu],
    ['Back', 'pain lumbar', /कमर\s*(?:में\s*)?दर्द|\b(?:lower back pain|kamar (?:mein |me )?dard)\b/iu],
    ['Back', 'pain', /पीठ\s*(?:में\s*)?दर्द|\b(?:back pain|backache|peeth (?:mein |me )?dard)\b/iu],
    ['Sleep', 'sleeplessness', /अनिद्रा|नींद\s*(?:की कमी|आने में दिक्कत)|\b(?:insomnia|sleeplessness|trouble sleeping)\b/iu],
    ['Chill', 'shaking', /कंपकंपी|कँपकँपी|\b(?:shivering|kapkapi|chills)\b/iu],
    ['Fever', 'heat in general', /बुखार|\b(?:bukhar|fever)\b/iu],
    ['Perspiration', 'profuse', /बहुत\s*पसीना|ज्यादा\s*पसीना|\b(?:excessive sweating|sweating a lot|zyada pasina)\b/iu],
    ['Perspiration', 'scanty sweat', /पसीना\s*(?:भी\s*)?(?:बहुत\s*)?कम|कम\s*पसीना|\b(?:little sweat(?:ing)?|sweat\w* (?:very )?little|reduced sweating|scanty sweat|pasina (?:bahut )?kam)\b/iu],
    ['Skin', 'itching', /खुजली|खुजाल|\b(?:khujli|khujali|itching|itchy|pruritus)\b/iu],
    ['Skin', 'eruptions', /त्वचा\s*(?:पर|पे)\s*(?:लाल\s+)?(?:चकत्त[ेा]|दाने)|\b(?:skin rash|rash on (?:my |the )?skin|skin eruptions?)\b/iu],
    ['Generalities', 'weakness', /कमज़ोरी|कमजोरी|\b(?:general weakness|weakness|kamzori|kamjori)\b/iu],
    ['Generalities', 'weariness', /थकान|थकावट|\b(?:thakaan|thakan|thakawat|tiredness|fatigue|weariness|exhaustion)\b/iu],
  ];
  // Here absence describes a symptom in its own right; it is not a positive match for the opposite symptom.
  const absenceVocabulary = [
    ['Rectum', 'constipation', unsuccessfulBowelMovement],
    ['Stomach', 'appetite wanting', /भूख\s*न(?:हीं|ही)\s*(?:लग|है)|\b(?:bhookh? (?:nahi|nahin|nhi) lag\w*|no appetite|loss of appetite)\b/iu],
    ['Stomach', 'thirstless', /प्यास\s*(?:भी\s*)?न(?:हीं|ही)\s*(?:लग|है)|\b(?:pyaa?s (?:bhi )?(?:nahi|nahin|nhi) lag\w*|no thirst|thirstless)\b/iu],
    ['Sleep', 'sleeplessness', /नींद\s*न(?:हीं|ही)\s*(?:आ|लग)|\b(?:neend (?:nahi|nahin|nhi) aa\w*|(?:cannot|can['’]t) sleep)\b/iu],
    ['Nose', 'smell lost', /(?:गंध|महक)\s*न(?:हीं|ही)\s*(?:आ|महसूस)|\b(?:loss of smell|(?:cannot|can['’]t) smell)\b/iu]
  ];
  // Hindi repertory terminology and common spoken equivalents, used only as search terms.
  const hindiRepertoryVocabulary = [
    ['Mind', 'loquacity', /वाचाल|बकवाद[ीि]पन|(?:लगातार|बराबर)\s+बोलत[ाेी]\s+(?:रह|जात)|\b(?:bolte rahte|vachaal|bakwadipan)\b/iu],
    ['Mind', 'hypochondriasis', /रोग[-\s]*(?:भ्रम|का वहम)|(?:हमेशा|बार[-\s]*बार)\s+(?:कोई\s+)?बीमारी\s+(?:होने\s+का\s+वहम|का\s+वहम)|\b(?:rog bhram|bimari ka vaham)\b/iu],
    ['Mind', 'destructive', /(?:चीजें|सामान)\s*(?:तोड़ने|फाड़ने)\s*की\s*(?:इच्छा|चाह)|\b(?:cheezein todne ka man|todne ki ichchha)\b/iu],
    ['Mind', 'memory weakness', /स्मरण[-\s]*शक्ति\s*(?:की\s*कमी|कम[जज़]ोर)|\bsmaran shakti kam\w*\b/iu],
    ['Ear', 'noises ringing', /कर्ण[-\s]*नाद|कान(?:ों)?\s*(?:में|के अंदर)\s*(?:घंटी|सीटी|सनसनाहट|भनभनाहट)\s*(?:सी\s*)?(?:बज|सुन|हो|आ)|\b(?:karnanaad|karnanad|kaan (?:mein|me) (?:seeti|ghanti) baj\w*)\b/iu],
    ['Ear', 'itching', /कान(?:ों)?\s+(?:में\s+)?(?:खाज|खुजली)|\bkaan (?:mein|me) (?:khaaj|khaj|khujli)\b/iu],
    ['Ear', 'discharge', /कान(?:ों)?\s+बह(?:ता|ते|ना|ने)|कान(?:ों)?\s+से\s+(?:पीप|मवाद)\s+(?:आ|निक|बह)|\bkaan (?:bahta|behta|se mawaad)\b/iu],
    ['Nose', 'epistaxis', /नकसीर|नाकसीर|नाक\s+से\s+(?:खून|रक्त)\s+(?:आ|बह|निक)|\b(?:nakseer|naksir|naak se khoon)\b/iu],
    ['Mouth', 'salivation', /लार\s*(?:बह|टपक|ज्यादा\s*आ|अधिक\s*आ)|(?:अधिक|ज्यादा)\s*लार|\b(?:laar|lar) (?:bah\w*|tapak\w*|zyada aa\w*)\b/iu],
    ['Mouth', 'aphthae', /मुँह\s*(?:में|के अंदर)\s*छाले|मुंह\s*(?:में|के अंदर)\s*छाले|\bmunh? (?:mein|me) chha?le\b/iu],
    ['Throat', 'constriction', /(?:कंठ|कण्ठ)\s*(?:का\s*|में\s*)?संकुचन|गल[ेा]\s*(?:में\s*)?(?:जकड़न|घुटने\s+जैसा)|\b(?:gale mein jakdan|kanth sankuchan)\b/iu],
    ['Stomach', 'appetite wanting', /क्षुधा[-\s]*हीनता|(?:भोजन|खाने)\s*(?:के\s+प्रति|में)\s*अरुचि|\b(?:kshudhahinta|khane mein aruchi)\b/iu],
    ['Stomach', 'nausea', /मिचली|उबकाइ[याँंयों]*|उबकाई|\b(?:michli|michali|ubkai|ubkaai)\b/iu],
    ['Stomach', 'vomiting', /(?<![\p{L}\p{M}])वमन(?![\p{L}\p{M}])|\bvaman\b/iu],
    ['Stomach', 'eructations sour', /अम्ल[-\s]*उद्गार|अम्लोद्गार|खट्ट[ेी]\s*[- ]?\s*डकार|\b(?:amlodgar|khatt[ei] daka?ar)\b/iu],
    ['Stomach', 'heartburn', /हृद्दाह|हृद्[-\s]*दाह|\b(?:hriddah|hrid dah)\b/iu],
    ['Stomach', 'hiccough', /हिक्का|हिचकी|\bhikka\b/iu],
    ['Abdomen', 'distension', /आध्मान|अफारा|अफ़ारा|पेट\s*(?:का\s*फुलाव|फूल(?:ना|ता|ती|ने)|फूला)|\b(?:afara|afaara|aadhman|pet phool\w*)\b/iu],
    ['Abdomen', 'flatulence', /उदर[-\s]*वायु|पेट\s+में\s+(?:गैस|वायु)\s+(?:बन|भर|हो|है)|\b(?:udar vayu|pet (?:mein|me) gas)\b/iu],
    ['Rectum', 'constipation', /मलावरोध|शौचावरोध|विबन्?ध|विबंध|कब्जियत|\b(?:malavarodh|malavrodh|vibandh|kabjiyat)\b/iu],
    ['Rectum', 'hemorrhoids bleeding', /खूनी\s+बवासीर|रक्तस्रावी\s+अर्श|\b(?:khooni bawasir|khuni bavasir)\b/iu],
    ['Rectum', 'hemorrhoids', /बवासीर|(?<![\p{L}\p{M}])अर्श(?![\p{L}\p{M}])|\b(?:bawaseer|bawasir|bavasir)\b/iu],
    ['Bladder', 'retention', /मूत्र[-\s]*(?:अवरोध|रुक)|मूत्रावरोध|पेशाब\s+रुक(?:ता|ना|ने|ती|\s+(?:गय|जात))|\b(?:mutravarodh|mutra avrodh|peshab ruk)\b/iu],
    ['Bladder', 'urination involuntary night', /(?:रात\s+को|सोते\s+समय|सोते\s+हुए)\s+बिस्तर\s+(?:में|पर)\s+(?:पेशाब|मूत्र)|\b(?:raat ko|sote samay) bistar (?:mein|me|par) peshab\b/iu],
    ['Urethra', 'burning', /मूत्र(?:त्याग| करते)\s*(?:के\s*समय|में|वक्त)\s*(?:दाह|जलन)|\bmutra tyag (?:mein|ke samay) jalan\b/iu],
    ['Larynx and Trachea', 'voice lost', /स्वर[-\s]*लोप|आवा[ज़ज]\u093c?\s*(?:पूरी तरह\s*)?(?:चली\s*गई|गायब\s*हो)|\b(?:swar lop|aawaz chali gayi)\b/iu],
    ['Larynx and Trachea', 'hoarseness', /स्वर[-\s]*भंग|\b(?:swar bhang|swarbhang)\b/iu],
    ['Respiration', 'difficult', /श्वास[-\s]*कष्ट|श्वास\s+लेने\s+में\s*(?:कष्ट|कठिनाई)|\b(?:shwas kasht|shwas lene mein kathinai)\b/iu],
    ['Sleep', 'dreams frightful', /भयावह\s*(?:स्वप्न|सपने)|भयानक\s*(?:स्वप्न|सपने)|डरावने\s*(?:स्वप्न|सपने)|\b(?:darawne sapne|bhayanak sapne)\b/iu],
    ['Chill', 'shaking', /शीत[-\s]*कम्प|शीत[-\s]*कंप|\b(?:sheet kamp|shit kamp)\b/iu],
    ['Perspiration', 'scanty sweat', /(?:कम|अल्प)\s*(?:प्रस्वेद|स्वेद)|\b(?:alp swed|kam prasved)\b/iu],
    ['Skin', 'itching', /(?:त्वचा|बदन|शरीर)\s*(?:पर|में|पे)\s*(?:ते[जज़]\s*)?खाज|^(?:मुझे\s+)?खाज(?:\s|$)|\b(?:badan (?:mein|me) kha?aj|twacha par khaj)\b/iu],
    ['Skin', 'eruptions prickly heat', /घमौरि(?:याँ|यां|यों)|घमोरी|\b(?:ghamori|ghamoriya[n]?)\b/iu],
    ['Generalities', 'faintness', /मूर्च्छा|मूर्छा|गशी\s*(?:आ|छा)|\b(?:murchha|murccha|gashi aa\w*)\b/iu],
    ['Generalities', 'weakness', /सर्वांगिक\s*दौर्बल्य|शारीरिक\s*दौर्बल्य|\b(?:sarvangik|sharirik) daurbalya\b/iu]
  ];
  const hindiSpeechHints = ['कर्णनाद', 'नकसीर', 'मिचली', 'उबकाई', 'खट्टी डकार', 'अम्लोद्गार', 'अफारा',
    'क्षुधाहीनता', 'मलावरोध', 'कब्जियत', 'मूत्रावरोध', 'स्वरभंग', 'श्वास कष्ट', 'मूर्छा', 'घमौरियाँ',
    'निद्राचार', 'चेतनाहीनता', 'दौर्बल्य', 'स्वर लोप'];
  function matchesRubricTerm(text, term, chapter) {
    if (chapter === 'Stomach' && term === 'thirst') return /\bthirst\b/u.test(text);
    return text.includes(term);
  }
  const spokenFillers = new Set('i have has had am feel feeling got get getting feels there is are was were be been it its my me a an the to of in on at for from with very really some much little also too and or please patient reports says said chief complaint duration this that just one two three four five six seven eight nine ten day days week weeks month months'.split(' '));
  function spokenEnglishTerms(text) {
    if (!/^[a-z\d\s,'’()-]+$/iu.test(text)) return '';
    const words = (normalize(text).match(/[a-z]+/g) || []).filter(word => !spokenFillers.has(word));
    return words.length > 0 && words.length < 7 ? [...new Set(words)].join(' ') : '';
  }
  const mindQualifiers = [
    ['dark', /अ[ंँ]धेर[ेा](?:\s|$)|\b(?:andher[ae]|dark(?:ness)?)\b/iu, ['fear','anxiety','weeping']],
    ['alone', /अकेल[ेी](?:\s|$)|\b(?:akel[ei]|alone)\b/iu, ['fear','anxiety','sadness','weeping','irritability']],
    ['crowd', /भी[ड़ड]|\b(?:bheed|bhid|crowd\w*)\b/iu, ['fear','anxiety']],
    ['future', /भविष्य|आने\s*वाले\s*(?:समय|कल)|\b(?:bhavishya|future)\b/iu, ['anxiety']],
    ['night', /रात|\b(?:raat|night)\b/iu, ['fear','anxiety','weeping']],
    ['morning', /सुबह|\b(?:subah|morning)\b/iu, ['fear','anxiety','sadness','weeping','irritability']],
    ['evening', /शाम|\b(?:shaam|sham|evening)\b/iu, ['fear','anxiety','sadness','weeping','irritability']]
  ];
  function chapterHits(text) {
    const absence = absenceVocabulary.filter(([, , pattern]) => pattern.test(text));
    const remaining = absence.reduce((value, [, , pattern]) => value.replace(pattern, ' '), text);
    const localized = hindiRepertoryVocabulary.filter(([chapter, , pattern]) => chapter !== 'Mind' && pattern.test(remaining));
    const hits = [...absence, ...chapterVocabulary.filter(([, , pattern]) => pattern.test(remaining) &&
      (pattern !== constipationWording || !absence.some(([, term]) => term === 'constipation'))), ...localized];
    const unique = new Map(hits.map(hit => [hit.slice(0, 2).join('\n'), hit]));
    const specific = [...unique.values()].filter(([chapter, term]) =>
      !localized.some(([localChapter, localTerm]) => localChapter === chapter && localTerm.startsWith(term + ' ')));
    // “Nausea” and “feel like vomiting” can describe the same sensation.
    if (specific.some(([, term]) => term === 'nausea') &&
        /\bfeel like vomiting\b|उल्?टी\s*(?:जैसा|की इच्छा|आने जैसा)/iu.test(remaining)) {
      return specific.filter(([, term]) => term !== 'vomiting');
    }
    return specific;
  }
  const extremityLocations = [
    [/घुटन[ाेों]|\b(?:ghutn[ae]|ghutan[ae]|knees?)\b/iu, 'knee'],
    [/टखन[ाेों]|\b(?:takhn[ae]|ankles?)\b/iu, 'ankle'],
    [/कोहन[ीि]|\b(?:kohni|elbows?)\b/iu, 'elbow'],
    [/कलाई|कलाइ|\b(?:kalai|wrists?)\b/iu, 'wrist'],
    [/कंध[ाेों]|कन्ध[ाेों]|\b(?:kandh[ae]|shoulders?)\b/iu, 'shoulder'],
    [/जांघ|जाँघ|\b(?:jaangh|jangh|thighs?)\b/iu, 'thigh'],
    [/पिंडल[ीि]|\b(?:pindli|calves|calf)\b/iu, 'calf'],
    [/एड़[ीि]|एड[ीि]|\b(?:edi|aedi|heels?)\b/iu, 'heel'],
    [/तलव[ाेों]|\b(?:talw[ae]|soles?)\b/iu, 'sole'],
    [/उंगली|उँगली|अंगुली|उंगलि|उँगलि|\b(?:ungli|ungliyan|fingers?)\b/iu, 'fingers'],
    [/हाथ|\b(?:haath|hath|hands?)\b/iu, 'hand'],
    [/बांह|बाँह|बाजू|\b(?:baazu|bazu|arms?)\b/iu, 'arm'],
    [/\b(?:foot|feet)\b/iu, 'foot'],
    [/पैर|पाँव|पांव|टांग|टाँग|\b(?:pair|paon|paanv|taang|tang|legs?)\b/iu, 'leg']
  ];
  const regionalSymptoms = [
    [/दर्द|पीड़ा|\b(?:dard|pain(?:ful)?|ache[sd]?|aching|hurts?)\b/iu, 'pain'],
    [/सूजन|सुजन|\b(?:sujan|soojan|swelling|swollen)\b/iu, 'swelling'],
    [/सुन्न|\b(?:sunn|numb(?:ness)?)\b/iu, 'numbness'],
    [/झनझन|झुनझुन|सनसनाहट|सुइ[यँं]+\s*(?:सी\s*)?चुभ|\b(?:jhanjhan\w*|jhunjhun\w*|tingl\w*|pins and needles)\b/iu, 'tingling'],
    [/अक[ड़ड]|जक[ड़ड]|\b(?:akad\w*|jakad\w*|stiff(?:ness)?)\b/iu, 'stiffness'],
    [/ऐंठन|मरोड़|\b(?:ainthan|cramp(?:s|ing)?)\b/iu, 'cramping'],
    [/कमज़ोरी|कमजोरी|\b(?:kamzori|kamjori|weak(?:ness)?)\b/iu, 'weakness']
  ];
  const headLocations = [
    [/माथ[ाे]|\b(?:math[ae]|maath[ae]|forehead)\b/iu, 'forehead'],
    [/कनपट[ीि]|कान\s*के\s*आगे|\b(?:kanpa[rt]i|temples?)\b/iu, 'temples'],
    [/स[िे]र\s+के\s+पीछे|\b(?:back of (?:the )?head|(?:sir|sar) ke (?:peechhe|piche)|occiput)\b/iu, 'occiput'],
  ];
  const coughQualifiers = [
    [/सूख[ीि]|\b(?:dry|sookhi|sukhi)\b/iu, 'dry'],
    [/बलगम|कफ|\b(?:balgam|phlegm|wet|productive)\b/iu, 'loose'],
    [/रात|\b(?:raat|rat|night)\b/iu, 'night'],
    [/सुबह|\b(?:subah|morning)\b/iu, 'morning'],
    [/शाम|\b(?:shaam|sham|evening)\b/iu, 'evening'],
  ];
  const coughWhenLying = /लेट(?:ने\s*(?:पर|से|के बाद)|ते\s*ही)|\b(?:letne (?:par|se)|lette hi|(?:when|while|on|after) (?:i )?(?:lie|lying) down|(?:better|worse|worsens?|starts?) (?:when )?lying down)\b/iu;
  const coughRelief = /कम\s*(?:हो|होती|होता|पड़)|घट|राहत|आराम|\b(?:kam ho\w*|rahat|aara?m|better|relieved?|improv\w*|eases?)\b/iu;
  const hasHead = /स[िे]र|\b(?:head|sir|seer|sar)\b/iu;
  const findTerms = (rules, text) => rules.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
  const negation = /(?:नहीं|नही|बिना)|\b(?:no|not|never|without|den(?:y|ies|ied)|nahi|nahin|nhi)\b|\b\w+n['’]t\b/iu;
  const uncertain = /\?|शायद|संभवतः|\b(?:maybe|possibly|whether|perhaps|shayad)\b/iu;
  const mindDifficultyPhrases = new Set(['concentration difficult', 'forgetful', 'confidence want self', 'company aversion', 'impatience']);
  function unresolvedNegation(text) {
    // In a phrase like “ध्यान नहीं लगता”, the negative is part of the reported difficulty.
    if (!negation.test(text)) return false;
    const bowelContext = constipationWording.test(text) ? text.replace(unsuccessfulFresh, ' ') : text;
    const afterKnownDifficulties = mindVocabulary.reduce((rest, [term, pattern]) =>
      mindDifficultyPhrases.has(term) ? rest.replace(pattern, ' ') : rest, bowelContext);
    return negation.test(absenceVocabulary.reduce((rest, [, , pattern]) => rest.replace(pattern, ' '), afterKnownDifficulties));
  }
  // Transcripts can restart a complaint without punctuation or a conjunction.
  const clauseBoundary = /\s*(?:[,，]|(?<![\p{L}\p{M}])(?:and also|साथ ही|(?<!इसके )साथ में|and|aur|और|तथा|or(?=\s+[^,]+\bbhi\b))(?![\p{L}\p{M}]))\s*|\s+(?=(?:कई\s+बा?र|कभी\s+कभी|मेरे\s+को|मुझे|इसकी\s+वजह\s+से|इसके\s+कारण|sometimes|occasionally|as a result|because of this)(?![\p{L}\p{M}]))/iu;
  const timeBeforePatient = /^(?:कई\s+बा?र|कभी\s+कभी)\s+(?=(?:मुझे|मेरे\s+को)\s)/u;
  const contrastBoundary = /\s*,?\s+(?:लेकिन|मगर|परंतु|lekin|magar|but)\s+/iu;
  const ambiguousCold = /^(?:(?:मुझे|mujhe|i have)\s+)?(?:सर्दी|ठंड|sardi|sardee|thand|cold)(?:\s+(?:है|hai|hoti hai|होती है))?[.!।]?$/iu;
  const normalizePhrase = text => text.normalize('NFC').replace(/[\u200c\u200d]/gu, '').replace(/[^\S\n]+/gu, ' ');
  const symptomTerms = new Set(['head pain', 'cough', 'nausea', 'vomiting', 'diarrh', 'constipation', 'vertigo', 'thirst', 'fever']);
  function detectedTerms(text) {
    return symptomVocabulary.filter(([pattern]) => text.search(pattern) !== -1);
  }

  function hasSymptom(text) {
    text = normalizePhrase(text);
    if (mindVocabulary.some(([, pattern]) => pattern.test(text)) ||
        hindiRepertoryVocabulary.some(([chapter, , pattern]) => chapter === 'Mind' && pattern.test(text)) ||
        chapterHits(text).length || detectedTerms(text).some(([, term]) => symptomTerms.has(term))) return true;
    return findTerms(regionalSymptoms, text).length > 0 &&
      (hasHead.test(text) || findTerms(headLocations, text).length > 0 ||
        findTerms(extremityLocations, text).length > 0);
  }
  const relativeClause = /^(?:when|while|during|with)\b|^(?:जब|जैसे ही|भले)\s/iu;
  const complaintAssertion = /(?<![\p{L}\p{M}])(?:है|हैं|हूँ|हूं|था|थी|थे|रहता|रहती|राहटा|लगता|लगती|लगते|आता|आती|होता|होती|पड़ता|पदता|पड़ती)(?![\p{L}\p{M}])|\b(?:i (?:have|feel|get)|it (?:is|hurts)|hai|rehta|hota|lagta)\b/iu;
  function needsColdClarification(text) {
    return ambiguousCold.test(text.trim()) ||
      /(?:मुझे|मेरे\s+को)\s+(?:अक्सर\s+)?(?:सर्दी|ठंड|ठण्ड)(?![\p{L}\p{M}])/u.test(text);
  }

  function transcriptExcerpts(text) {
    const excerpts = [];
    const sentences = text.match(/[^.!?।॥;\n]+[?]?/gu) || [];
    const clauses = sentences.flatMap(sentence => {
      const parts = sentence.split(contrastBoundary);
      return !uncertain.test(sentence) && !emotionQuestion.test(sentence.trim()) && parts.every(hasSymptom) ? parts : [sentence];
    });
    for (const sentence of clauses.map(part => part.trim()).filter(Boolean)) {
      // Questions stay intact. Within a patient statement, split explicit complaints before applying negation.
      if (sentence.endsWith('?') || emotionQuestion.test(sentence)) {
        excerpts.push(sentence);
        continue;
      }
      let cursor = 0;
      for (const boundary of sentence.matchAll(new RegExp(clauseBoundary, 'giu'))) {
        const before = sentence.slice(cursor, boundary.index).trim();
        const end = boundary.index + boundary[0].length;
        const next = sentence.slice(end);
        // Keep a time marker with the patient phrase that follows it.
        const timePrefix = next.match(timeBeforePatient)?.[0] || '';
        const after = (timePrefix + next.slice(timePrefix.length).split(clauseBoundary)[0]).trim();
        if (!after || relativeClause.test(after) ||
            !(hasSymptom(before) || needsColdClarification(before)) ||
            !(hasSymptom(after) || needsColdClarification(after))) continue;
        const beforeContext = normalizePhrase(before);
        const afterContext = normalizePhrase(after);
        if ((unresolvedNegation(beforeContext) || unresolvedNegation(afterContext) ||
            uncertain.test(before) || uncertain.test(after)) &&
            !(complaintAssertion.test(before) && complaintAssertion.test(after))) continue;
        excerpts.push(before);
        cursor = end;
      }
      excerpts.push(sentence.slice(cursor).trim());
    }
    return [...new Set(excerpts)];
  }

  function rubricSearchContext(text) {
    text = normalizePhrase(text);
    if (unresolvedNegation(text) || uncertain.test(text) || emotionQuestion.test(text.trim())) return {terms: '', chapter: ''};
    const matches = detectedTerms(text);
    const location = findTerms(extremityLocations, text)[0];
    const regional = findTerms(regionalSymptoms, text);
    const headParts = findTerms(headLocations, text);
    const head = matches.some(([, , chapter]) => chapter === 'Head') ||
      regional.includes('pain') && (hasHead.test(text) || headParts.length > 0);
    const cough = matches.some(([, , chapter]) => chapter === 'Cough');
    const limbs = Boolean(location && regional.length);
    const linked = /(?:ख[ााँ]+सी|खाँसने|खांसने)\s*(?:के समय|के दौरान|पर|से)|\b(?:khansi|khasi|cough)\s+(?:ke samay|ke dauran|par|se)\b|\b(?:when|while|on|during|with)\s+coughing\b|\b(?:when|while)\s+(?:i\s+)?cough\b/iu.test(text);
    const localizedMind = hindiRepertoryVocabulary.filter(([chapter, , pattern]) => chapter === 'Mind' && pattern.test(text))
      .map(([, term]) => term);
    const mind = [...new Set([...mindVocabulary.filter(([, pattern]) => pattern.test(text)).map(([term]) => term), ...localizedMind])];
    if (mind.length > 1) return {terms: '', chapter: ''};
    const regionalHits = chapterHits(text).filter(([chapter]) => chapter !== 'Generalities' || !limbs);
    const axilla = regionalHits.some(([chapter, query]) => chapter === 'Chest' && query === 'swelling axillary glands');
    if (axilla && (head || cough || limbs || mind.length || regionalHits.length > 1)) return {terms: '', chapter: ''};
    if (mind.length === 1) {
      if (regionalHits.length || head || cough || limbs) return {terms: '', chapter: ''};
      const [query] = mind;
      const qualifiers = mindQualifiers.filter(([, pattern, appliesTo]) =>
        appliesTo.includes(query) && pattern.test(text)).map(([term]) => term);
      if (query === 'fear' && /अकेल[ेी]\s*रहने\s*से|\b(?:akel[ei] rehne se|fear (?:of )?being alone|afraid of being alone)\b/iu.test(text)) {
        const details = qualifiers.filter(term => term !== 'alone');
        return {terms: ['fear of being alone', ...details].join(' '), chapter: 'Mind', broaderTerms: 'fear'};
      }
      return qualifiers.length
        ? {terms: [query, ...qualifiers].join(' '), chapter: 'Mind', broaderTerms: query}
        : {terms: query, chapter: 'Mind'};
    }
    const otherChapters = new Set(regionalHits.map(([chapter]) => chapter));
    if (otherChapters.size > 1 || (otherChapters.size > 0 && (head || cough || limbs))) return {terms: '', chapter: ''};
    // Ambiguous mentions need review before they become a combined search.
    if ((head && cough && !linked) || (limbs && (head || cough))) return {terms: '', chapter: ''};
    if (limbs) {
      const root = [regional[0], location];
      const side = findTerms([
        [/दाहिन[ेीा]|दाएँ|दाएं|दाय[ेीं]|\b(?:right|dahin[aei]|daay[aein]+)\b/iu, 'right'],
        [/बाएँ|बाएं|बाय[ेीं]|\b(?:left|baay[aein]+|bain)\b/iu, 'left']
      ], text);
      return {terms: [...root, ...side].join(' '), chapter: 'Extremities',
        ...(side.length ? {broaderTerms: root.join(' ')} : {})};
    }
    const terms = matches.map(([, words]) => words);
    if (head) {
      return {terms: [...new Set(['head pain', ...terms.filter(term => term !== 'cough' || linked), ...headParts])].join(' '),
        chapter: 'Head'};
    }
    if (cough) {
      const qualifiers = findTerms(coughQualifiers, text);
      const lying = coughWhenLying.test(text) && !coughRelief.test(text);
      const terms = ['cough', ...qualifiers, ...(lying ? ['lying'] : [])].join(' ');
      const broaderTerms = lying ? ['cough', ...qualifiers.slice(0,1)].join(' ')
        : qualifiers.length > 1 ? ['cough', qualifiers[0]].join(' ') : undefined;
      return {terms, chapter:'Cough', ...(broaderTerms ? {broaderTerms} : {})};
    }
    if (regionalHits.length === 1) {
      const [[chapter, query]] = regionalHits;
      if (query === 'cracks bloody') return {terms: query, chapter, relatedOnly: true};
      if (query === 'swelling axillary glands') return {terms: query, chapter, relatedOnly: true};
      if (['hiccough', 'eructations'].includes(query) && /रात|\b(?:raat|night)\b/iu.test(text)) {
        return {terms: query + ' night', chapter, broaderTerms: query};
      }
      if (query === 'nausea' && /(?:भोजन|खान[ेा])\s*की\s*(?:ग[ंँ]ध|महक|खुशबू)|\b(?:khane|bhojan) ki (?:gandh|mahak|khushboo)\b/iu.test(text)) {
        return {terms: 'nausea smell food', chapter, broaderTerms: query};
      }
      return {terms: query, chapter};
    }
    if (regionalHits.length > 1) return {terms: '', chapter: ''};
    if (ambiguousCold.test(text.trim())) return {terms: '', chapter: ''};
    return {terms: terms.join(' ') || spokenEnglishTerms(text), chapter: ''};
  }

  function englishSearchTerms(text) {
    return rubricSearchContext(text).terms;
  }

  const speakerPrefix = /^\s*(patient|pt\.?|मरीज|मरीज़|रोगी|doctor|dr\.?|clinician|डॉक्टर|attendant|caregiver|parent|अभिभावक|(?:रोगी|मरी[जज़]) की माँ|माँ|मां|speaker\s+\d+)\s*[:：-]\s*/iu;
  const stoolContext = /(?:मल\s*त्याग|शौच|पाखाना|लैट्रिन|लेट्रिन|\bstool\b|\bbowel movement\b)/iu;
  const explicitTiming = /दिन\s*(?:में\s*)?(?:भी\s*)?(?:और|व|and)\s*रात|दिन\s+(?:में\s*)?भी.{0,24}रात|\b(?:day and night|daytime and night|din (?:aur|and) raat)\b/iu;
  const stoolBefore = /(?:मल\s*त्याग|शौच|पाखाना|लेट्रिन|लैट्रिन)\s*(?:से|के)?\s*पहले|\b(?:before (?:passing )?(?:a )?(?:stool|bowel movements?)|stool se pehle)\b/iu;
  const stoolRelief = /उसके\s*बाद\s*(?:शांत|आराम|राहत)|(?:मल\s*त्याग|शौच|पाखाना|लैट्रिन|लेट्रिन)\s*के?\s*बाद.{0,22}(?:शांत|आराम|राहत|कम)|\b(?:better|calm|relief|improves?)\b.{0,26}\bafter (?:passing )?(?:a )?(?:stool|bowel movement)\b/iu;
  const carried = /(?:गोद\s*में\s*(?:लेने|उठाने)\s*पर).{0,28}(?:शांत|चुप)|\b(?:calm|quiet)\w* (?:only )?when (?:held|carried)\b/iu;
  const clinging = /(?:माँ|मां|अभिभावक)\s*से\s*चिपक|\b(?:clings?|clinging) to (?:her |his |their )?(?:mother|father|parent)\b/iu;
  const frightWaking = /डर\s*कर\s*(?:नींद\s*से\s*)?(?:जाग|उठ)|(?:नींद\s*से|सोते\s*में)\s*डर\s*कर\s*(?:जाग|उठ)|\bwak(?:e|es|ing|es up|ing up) (?:with a fright|in fright|frightened|startled)\b/iu;

  const nightFear = /(?:रात.{0,24}(?:डर|भय)|(?:डर|भय).{0,24}रात)|\b(?:fearful at night|afraid at night|fear at night)\b/iu;
  const rattlingCough = /(?:खाँसी|खांसी|खासी).{0,35}(?:घरघर|खड़खड़)|(?:घरघर|खड़खड़).{0,30}(?:खाँसी|खांसी|खासी)|\brattl\w* cough\b|\bcough.{0,24}\brattl\w*/iu;
  const chestMucus = /(?:छाती|सीने).{0,35}(?:बलगम|कफ)|\bchest.{0,24}\b(?:mucus|phlegm)|\b(?:mucus|phlegm) in (?:the )?chest\b/iu;
  const stoolAvoidance = /(?:मल|पाखाना|टट्टी).{0,25}(?:रोक|बैठने से बच)|\b(?:withhold\w*|retain\w*|holds? back) (?:the )?stool\b/iu;

  function caseEvidence(text, translations) {
    let speaker = '';
    const candidates = [];
    const seen = new Set();
    let previousComplaint;
    for (const line of text.split(/\r?\n/u)) {
      const label = line.match(speakerPrefix);
      if (label) {
        if (label[1].toLowerCase() !== speaker.toLowerCase()) previousComplaint = undefined;
        speaker = label[1];
      }
      if (/^(?:doctor|dr\.?|clinician|डॉक्टर)$/iu.test(speaker)) continue;
      const spoken = label ? line.slice(label[0].length) : line;
      const sentences = spoken.match(/[^.!?।॥;]+[?]?/gu) || [];
      const excerpts = sentences.flatMap(raw => {
        const sentence = raw.trim();
        const sharedTiming = stoolBefore.test(sentence) && !chapterHits(sentence).length &&
          !detectedTerms(sentence).some(([,term]) => symptomTerms.has(term));
        return sharedTiming ? [sentence] : transcriptExcerpts(sentence);
      });
      for (const excerpt of excerpts) {
        const phrase = normalizePhrase(excerpt);
        if (uncertain.test(phrase) || emotionQuestion.test(phrase.trim()) || unresolvedNegation(phrase)) {
          previousComplaint = undefined;
          continue;
        }
        if (previousComplaint && previousComplaint.chapter === 'Cough') {
          const nightWorse = /^(?:रात\s*(?:में|को)\s*(?:ज़्यादा\s*)?बढ़ती\s*है|raat\s+(?:me(?:in)?|ko)\s+badh?ti\s+hai|(?:it\s+)?(?:gets\s+)?worse\s+at\s+night)$/iu.test(phrase);
          const lyingRelief = /^(?:लेटने\s+पर\s+(?:आराम|राहत)\s+मिलत[ाी]\s+है|(?:it\s+is\s+)?(?:better|relieved)\s+when\s+lying\s+down)$/iu.test(phrase);
          if ((nightWorse || lyingRelief) && previousComplaint.excerpt.length + excerpt.length + 2 <= 600) {
            previousComplaint.excerpt += ' · ' + excerpt;
            if (nightWorse) {
              previousComplaint.timing = 'Night';
              previousComplaint.aggravation = 'At night';
              previousComplaint.broaderTerms ||= previousComplaint.terms;
              if (!previousComplaint.terms.split(' ').includes('night')) previousComplaint.terms += ' night';
            } else {
              previousComplaint.relief = 'When lying down';
            }
            continue;
          }
        }
        if (/^(?:मैंने\s+(?:पूछा|बताया|लिखा|दिया)|I (?:asked|prescribed))(?=\s|$)/iu.test(phrase)) continue;
        const context = rubricSearchContext(phrase);
        const details = {};
        const matches = [];
        if (stoolContext.test(phrase) && stoolBefore.test(phrase)) {
          details.timing = 'Before stool';
          if (stoolRelief.test(phrase)) details.relief = 'After stool';
          for (const [term, pattern] of mindVocabulary) {
            if (['weeping','irritability'].includes(term) && pattern.test(phrase)) {
              matches.push({chapter:'Mind',terms:term + ' stool before',broaderTerms:term});
            }
          }
        }
        if (carried.test(phrase)) {
          matches.push({chapter:'Mind',terms:'quiet carried',broaderTerms:''});
          details.relief = 'When held or carried';
        }
        if (clinging.test(phrase)) matches.push({chapter:'Mind',terms:'clinging'});
        if (frightWaking.test(phrase)) matches.push({chapter:'Sleep',terms:'waking fright'});
        if (nightFear.test(phrase)) matches.push({chapter:'Mind',terms:'fear night'});
        if (rattlingCough.test(phrase)) matches.push({chapter:'Cough',terms:'rattling'});
        if (chestMucus.test(phrase)) matches.push({chapter:'Chest',terms:'catarrh'});
        if (stoolAvoidance.test(phrase)) matches.push({chapter:'Rectum',terms:'retention stool'});
        if (context.chapter === 'Cough') {
          if (coughWhenLying.test(phrase)) {
            if (coughRelief.test(phrase)) details.relief = 'When lying down';
            else details.aggravation = 'When lying down';
          }
          if (explicitTiming.test(phrase)) {
            matches.push({...context,terms:context.terms.replace(/\bnight\b/u,'daytime night'),broaderTerms:'cough'});
            details.timing = 'Day and night';
          }
        }
        previousComplaint = undefined;
        const firstCandidate = candidates.length;
        const english = translations?.get(excerpt);
        const translated = !context.chapter && english ? transcriptExcerpts(english).map(rubricSearchContext)
          .filter(item => item.chapter) : [];
        for (const item of matches.length ? matches : translated.length ? translated : [context]) {
          if (excerpt.length > 3000) continue;
          const key = JSON.stringify([excerpt,speaker,item.chapter,item.terms]);
          if (seen.has(key)) continue;
          seen.add(key);
          const group = item.chapter === 'Mind' ? 'Mind' :
            ['Generals','Generalities','Sleep','Perspiration','Chill','Fever'].includes(item.chapter) ? 'Generals' :
              item.chapter ? 'Particulars' : 'Needs review';
          candidates.push({excerpt,speaker,group,...details,...item});
        }
        if (candidates.length === firstCandidate + 1 && candidates[firstCandidate].chapter) {
          previousComplaint = candidates[firstCandidate];
        }
      }
    }
    return candidates;
  }

  function translationParts(text) {
    const parts = [];
    for (const sentence of text.match(/[^.!?।॥;\n]+[.!?।॥;]*|[.!?।॥;]+/gu) || []) {
      let remainder = sentence.trim();
      while (remainder.length > 320) {
        const space = remainder.lastIndexOf(' ', 320);
        const cut = space > 0 ? space : 320;
        parts.push(remainder.slice(0, cut));
        remainder = remainder.slice(cut).trimStart();
      }
      if (remainder) parts.push(remainder);
    }
    return parts;
  }

  function repertorySearchQuery(input, chapter = '', broaderTerms) {
    if (unresolvedNegation(normalizePhrase(input)) || uncertain.test(input) || emotionQuestion.test(input.trim())) {
      return {query: '', chapter, needsReview: true};
    }
    if (chapter) return {query: input, chapter, broaderTerms};
    const phrase = rubricSearchContext(input);
    if (phrase.chapter) return {query: phrase.terms, chapter: phrase.chapter, broaderTerms: phrase.broaderTerms};
    const needsReview = !phrase.terms && (/\p{Script=Devanagari}/u.test(input) || ambiguousCold.test(input));
    return {query: needsReview ? '' : input, chapter, needsReview};
  }

  function kentPathQuery(input) {
    if (!input.includes('→')) return null;
    const [chapter, ...path] = input.split('→').map(part => part.trim());
    return chapter && path.every(Boolean) ? {chapter, path} : null;
  }

  function medicineSections(text) {
    const sections = [];
    let current = {heading: 'Overview', text: ''};
    for (const line of text.split(/\r?\n/u)) {
      const marker = line.match(/^\s*([\p{L}][\p{L} &/’'-]{0,48})\.\s*(?:[–—]{1,2}|--+)\s*(.*)$/u);
      if (marker) {
        if (current.text.trim()) sections.push(current);
        current = {heading: marker[1].trim(), text: marker[2]};
      } else {
        current.text += (current.text ? '\n' : '') + line;
      }
    }
    if (current.text.trim()) sections.push(current);
    return sections;
  }

  function sourceMedicineGrades(rubric) {
    const medicines = new Map();
    for (const {name, grade} of rubric.medicines || []) {
      const key = normalize(name).trim();
      if (!medicines.has(key)) medicines.set(key, {name, grades: new Set()});
      medicines.get(key).grades.add(grade);
    }
    return medicines;
  }

  function historicalGradeTotals(rubrics, weighted = false) {
    const documents = new Map();
    for (const rubric of rubrics) {
      const key = rubric.edition;
      if (!documents.has(key)) documents.set(key, {source: rubric.source, edition: key, rubrics: new Set(), rows: new Map()});
      const group = documents.get(key);
      if (group.rubrics.has(rubric.id)) continue;
      group.rubrics.add(rubric.id);
      for (const [medicine, {name, grades}] of sourceMedicineGrades(rubric)) {
        if (!group.rows.has(medicine)) group.rows.set(medicine, {name, matched: 0, graded: 0, total: 0});
        const row = group.rows.get(medicine);
        row.matched++;
        const [grade] = grades;
        if (grades.size === 1 && [1, 2, 3, 4, 5].includes(grade)) {
          row.graded++;
          row.total += grade * (weighted ? rubric.weight || 1 : 1);
        }
      }
    }
    return [...documents.values()].map(({source, edition, rubrics, rows}) => ({
      source, edition, selected: rubrics.size,
      rows: [...rows.values()].sort((a, b) => b.matched - a.matched || b.total - a.total || a.name.localeCompare(b.name))
    }));
  }

  function rankedMedicines(rubrics) {
    const rows = new Map();
    for (const {rows: editionRows} of historicalGradeTotals(rubrics,true)) {
      for (const entry of editionRows) {
        const key = normalize(entry.name).trim();
        const row = rows.get(key) || {name: entry.name, matched: 0, graded: 0, total: 0};
        row.matched += entry.matched;
        row.graded += entry.graded;
        row.total += entry.total;
        rows.set(key, row);
      }
    }
    return [...rows.values()].sort((a, b) => b.matched - a.matched || b.total - a.total || a.name.localeCompare(b.name));
  }

  const speechSampleRate = 16000;
  function saarasChunkEnd(samples, offset) {
    const maximum = offset + 25 * speechSampleRate;
    if (samples.length <= maximum) return samples.length;
    const window = speechSampleRate / 10;
    // Look for a short, quiet pause near the limit before falling back to a fixed split.
    for (let end = maximum; end >= maximum - 15 * window; end -= window) {
      let peak = 0;
      for (let i = end - window; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
      if (peak <= .015) return end - window / 2;
    }
    return maximum;
  }

  function scanTextMatches(pages, query, limit = 10) {
    const words = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const stopWords = ['a', 'an', 'the', 'of', 'to', 'in', 'is', 'with'];
    const terms = [...new Set(words.filter(word => !stopWords.includes(word)))];
    if (!terms.length || terms.length > 10) return [];
    const pattern = new RegExp('(?<![\\p{L}\\p{N}])' + terms.reduce((a, b) => a.length >= b.length ? a : b) +
      '(?![\\p{L}\\p{N}])', 'giu');
    const checks = terms.map(term => new RegExp('(?<![\\p{L}\\p{N}])' + term +
      '(?![\\p{L}\\p{N}])', 'iu'));
    const exact = new RegExp('(?<![\\p{L}\\p{N}])' + words.join(' +') + '(?![\\p{L}\\p{N}])', 'iu');
    const matches = [];
    for (const [leaf, printedPage, content] of pages) {
      for (const match of content.matchAll(pattern)) {
        const offset = match.index;
        const nearby = content.slice(Math.max(0, offset - 90), offset + 130);
        if (!checks.every(check => check.test(nearby))) continue;
        const score = exact.test(nearby) ? 1 : 0;
        const duplicate = matches.findIndex(item => item.content === content && Math.abs(item.offset - offset) < 180);
        if (duplicate !== -1) {
          if (matches[duplicate].score >= score) continue;
          matches.splice(duplicate, 1);
        }
        if (matches.length >= limit && score <= matches.at(-1).score) continue;
        matches.push({leaf, printedPage, content, offset, score});
        matches.sort((a, b) => b.score - a.score);
        if (matches.length > limit) matches.pop();
      }
    }
    return matches;
  }

  function indexedBranch(entries, source, branch, offset) {
    const label = branch ? normalize([branch.chapter, ...branch.path].join(' → ')) : '';
    const matches = entries.filter(entry => entry.source === source && (!label ||
      normalize(entry.label) === label || normalize(entry.label).startsWith(label + ' → ')));
    return {matches: matches.slice(offset, offset + 40), total: matches.length};
  }

  function scanRubricRecord(book, volume, reference, link, pathText, pageText, medicineText) {
    const parts = pathText.split('→').map(part => part.trim());
    if (parts.length < 2 || parts.length > 12 || parts.some(part => !part)) {
      throw Error('Enter a chapter and at least one rubric heading separated by →.');
    }
    const providedPage = pageText.trim();
    if (providedPage && !/^(?:[1-9]\d{0,3}|[ivxlcdm]{1,12})(?:[–-](?:[1-9]\d{0,3}|[ivxlcdm]{1,12}))?$/iu.test(providedPage)) {
      throw Error('Enter the page number or page range shown on the scan.');
    }
    const medicines = [];
    const seen = new Set();
    for (const line of medicineText.split(/\r?\n/u).filter(line => line.trim())) {
      const [name, mark = '', ...extra] = line.split('|').map(part => part.trim());
      if (!name || name.length > 120 || extra.length || mark && !/^[1-5]$/u.test(mark)) {
        throw Error('Enter each medicine name with an optional source grade from 1 to 5.');
      }
      const key = normalize(name).trim();
      if (seen.has(key)) throw Error('List each historical medicine once for this rubric.');
      seen.add(key);
      medicines.push({name, grade: mark ? Number(mark) : null, type: 'Scan reviewed'});
    }
    if (!medicines.length || medicines.length > 150) throw Error('Enter between 1 and 150 source-listed medicines.');
    const [chapter, ...path] = parts;
    const label = parts.join(' → ');
    const pageLabel = providedPage ? volume.title + ' · Printed page ' + providedPage : reference;
    return {
      id: 'scan:' + JSON.stringify([volume.id, providedPage || reference, normalize(label)]),
      chapter, path, label, source: book.name,
      edition: volume.studyEdition || book.studyEdition || book.title + ' · ' + book.edition + ' · ' + volume.title,
      pageLabel, pageUrl: link, medicines
    };
  }

  const rubricWording = [
    ['head pain','headache','cephalalgia'],
    ['ringing','tinnitus'],
    ['breathlessness','shortness of breath','dyspnoea','dyspnea'],
    ['nosebleed','epistaxis'],
    ['sleeplessness','insomnia'],
    ['phlegm','sputum','expectoration'],
    ['palpitations','palpitation'],
    ['worse','aggravated','aggravation'],
    ['better','ameliorated','amelioration']
  ];

  function rubricQueryVariants(query) {
    if (!query || unresolvedNegation(query) || uncertain.test(query) ||
        /\b(?:no|denies|without)\b/iu.test(query)) return [];
    const original = normalize(query);
    const variants = new Set();
    for (const words of rubricWording) {
      const pattern = new RegExp('\\b(?:' + words.join('|') + ')\\b', 'gu');
      for (const alias of words) {
        const variant = original.replace(pattern, alias);
        if (variant !== original) variants.add(variant);
      }
    }
    return [...variants].slice(0,6);
  }

  if (typeof module !== 'undefined') {
    module.exports = {draftChart, transcriptDraft, englishSearchTerms, transcriptExcerpts, rubricSearchContext, caseEvidence,
      medicineSections, historicalGradeTotals, caseRecordSections, saarasChunkEnd, repertorySearchQuery,
      translationParts, kentPathQuery, reportedHistoryDraft, mergeReportedHistory, historyWithHeadings,
      historyWithoutEmptyHeadings, scanTextMatches, scanRubricRecord, indexedBranch, rankedMedicines};
    return;
  }

  let stopDictation = () => {};
  let disposeRecording = () => {};
  let consultationRequest = 0;
  const node = (tag, text) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };
  const action = (text, click) => {
    const element = node('button', text);
    element.type = 'button';
    element.className = 'secondary';
    element.addEventListener('click', click);
    return element;
  };
  let kentAccount, kentWorker, kentReady;
  let kentCount = 0;
  let kentMessage = 0;
  const kentPending = new Map();
  const kentDetails = new Map();
  function closeKent() {
    kentWorker?.terminate();
    kentWorker = kentReady = undefined;
    kentCount = 0;
    kentDetails.clear();
    for (const {reject} of kentPending.values()) reject(Error('The Kent index was closed.'));
    kentPending.clear();
  }
  function kentRequest(action, data = {}) {
    return new Promise((resolve, reject) => {
      const id = ++kentMessage;
      kentPending.set(id, {resolve, reject});
      try {
        kentWorker.postMessage({...data, id, action});
      } catch (error) {
        kentPending.delete(id);
        reject(error);
      }
    });
  }
  function openKent() {
    if (!kentAccount || !window.DecompressionStream || !window.indexedDB || !window.Worker) return Promise.resolve();
    if (kentReady) return kentReady;
    const worker = new Worker('/assets/kent-index-worker.js?v=9');
    kentWorker = worker;
    worker.onmessage = ({data}) => {
      const pending = kentPending.get(data.id);
      if (!pending) return;
      kentPending.delete(data.id);
      if (data.error) pending.reject(Error(data.error));
      else pending.resolve(data.result);
    };
    worker.onerror = () => {
      if (worker === kentWorker) closeKent();
    };
    kentReady = kentRequest('open', {account: kentAccount}).then(({count}) => {
      if (worker === kentWorker) {
        kentCount = count;
      }
    }).catch(error => {
      if (worker === kentWorker) closeKent();
      throw error;
    });
    return kentReady;
  }

  const sourceNames = {
    Kent: 'J. T. Kent', Boericke: 'O. E. Boericke', 'Bönninghausen': 'Bönninghausen',
    Boger: 'C. M. Boger', Gentry: 'W. D. Gentry', Knerr: 'C. B. Knerr'
  };
  const allRepertories = Object.keys(sourceNames);
  const orderedRepertories = (preferred = []) => [...new Set([...preferred.filter(Boolean), ...allRepertories])];
  let repertorySources = ['Kent', 'Boericke'];

  const kentRubric = rubric => ({
    ...rubric, source: 'Kent', edition: 'Private Kent reference',
    pageLabel: 'PDF page ' + rubric.page, privateKent: true
  });

  async function historicalMatches(entries, queries, limit, preferredSources = allRepertories, prepareDraft = false) {
    await openKent().catch(() => {});
    const usePrivateKent = kentCount > 0 && preferredSources.includes('Kent');
    const usable = entries.filter(entry => preferredSources.includes(entry.source) &&
      (!usePrivateKent || entry.source !== 'Kent'));
    const lookup = usePrivateKent ? queries.flatMap(({query, chapter, broaderTerms}) =>
      [{query, chapter, limit, draft: prepareDraft}, {query: broaderTerms || '', chapter, limit}]) : [];
    const privateMatches = lookup.length ? await kentRequest('search', {queries: lookup}) : [];
    return queries.map(({query, chapter, broaderTerms}, index) => {
      const scope = chapter ? normalize(chapter) : '';
      const withinChapter = scope ? usable.filter(entry =>
        [entry.chapter, entry.lookupChapter].some(name => name && normalize(name) === scope)) : usable;
      function builtInMatches(phrase) {
        const terms = normalize(phrase || '').match(/[\p{L}\p{M}\d]+/gu);
        if (!terms) return [];
        return withinChapter.filter(entry => terms.every(term => matchesRubricTerm(entry.words,term,chapter)));
      }
      const direct = builtInMatches(query);
      const exact = privateMatches[index * 2];
      const canBroaden = !exact?.total && !direct.length && Boolean(broaderTerms);
      const broaderBuiltIn = canBroaden ? builtInMatches(broaderTerms) : [];
      const broader = canBroaden && Boolean(privateMatches[index * 2 + 1]?.total || broaderBuiltIn.length);
      const local = broader ? privateMatches[index * 2 + 1] : exact;
      const fallback = broader ? broaderBuiltIn : direct;
      const matches = (local?.matches || []).map(kentRubric);
      let draftRubric;
      if (prepareDraft && chapter && !broader) {
        const queryWords = new Set(normalize(query).match(/[\p{L}\p{M}\d]+/gu) || []);
        const exactPaths = [...(exact?.exactPaths || []).map(kentRubric), ...fallback.filter(entry => {
          const words = new Set(normalize(entry.path.join(' ').replace(/\([^)]*\)/gu, '')).match(/[\p{L}\p{M}\d]+/gu) || []);
          return words.size === queryWords.size && [...words].every(word => queryWords.has(word));
        })];
        const source = preferredSources.find(name => exactPaths.some(rubric => rubric.source === name));
        const top = exactPaths.filter(rubric => rubric.source === source);
        if (top.length === 1) draftRubric = top[0];
      }
      const bySource = new Map(preferredSources.map(source => [source, []]));
      for (const entry of [...matches, ...fallback]) bySource.get(entry.source)?.push(entry);
      const groups = [...bySource.values()].filter(group => group.length);
      const ordered = [...groups.map(group => group[0]), ...groups.flatMap(group => group.slice(1))];
      return {total: (local?.total || 0) + fallback.length, broader, fullKent: usePrivateKent,
        matches: draftRubric ? [draftRubric, ...ordered.filter(entry => entry.id !== draftRubric.id)].slice(0, limit)
          : ordered.slice(0, limit), draftRubric};
    });
  }

  async function chapterFirstMatches(entries, queries, sources) {
    await openKent().catch(() => {});
    const useKent = kentCount > 0 && sources.includes('Kent');
    const unscoped = queries.map(({query, chapter}) => chapter ? '' : query.trim());
    const candidates = useKent && unscoped.some(Boolean)
      ? await kentRequest('search-chapters', {queries:unscoped}).catch(() => []) : [];
    const builtIn = entries.filter(entry => sources.includes(entry.source) && (!useKent || entry.source !== 'Kent'));
    const chapterLists = queries.map(({chapter}, index) => {
      if (chapter) return [chapter];
      if (!unscoped[index]) return [];
      const terms = normalize(unscoped[index]).match(/[\p{L}\p{M}\d]+/gu) || [];
      if (!terms.length) return [];
      const counts = new Map();
      function count(name, amount) {
        const key = normalize(name);
        const row = counts.get(key) || {name, count:0};
        row.count += amount;
        counts.set(key,row);
      }
      for (const {chapter: name, count: amount} of candidates[index] || []) count(name,amount);
      for (const entry of builtIn) {
        if (terms.every(term => matchesRubricTerm(entry.words,term,entry.chapter))) count(entry.lookupChapter || entry.chapter,1);
      }
      return [...counts.values()].sort((a,b) => b.count - a.count || a.name.localeCompare(b.name))
        .slice(0,3).map(row => row.name);
    });
    const scoped = queries.flatMap((query, index) => (query.query.trim() ? chapterLists[index] : [])
      .map(chapter => ({...query, chapter, index})));
    const found = await historicalMatches(entries,scoped,5,sources,true);
    const alternate = queries.flatMap(({query,chapter}, index) =>
      rubricQueryVariants(query).map(variant => ({query:variant,chapter,index})));
    const alternatives = alternate.length ? await historicalMatches(entries,alternate,5,sources) : [];
    const results = chapterLists.map(chapters => ({chapters,matches:[],broader:false}));
    found.forEach((lookup, position) => {
      const result = results[scoped[position].index];
      result.matches.push(...lookup.matches);
      result.broader ||= lookup.broader;
    });
    alternatives.forEach(({matches}, position) => {
      const result = results[alternate[position].index];
      const seen = new Set(result.matches.map(rubricKey));
      for (const entry of matches) {
        const key = rubricKey(entry);
        if (seen.has(key) || result.matches.length >= 5) continue;
        seen.add(key);
        result.matches.push({...entry, matchedByAlias:true});
        if (!result.chapters.includes(entry.chapter)) result.chapters.push(entry.chapter);
      }
    });
    return results;
  }

  function studyEntries({repertory, boericke, sourceRubrics = []}) {
    const editions = [{...repertory, source: 'Kent'}, {...boericke, source: 'Boericke'}, ...sourceRubrics];
    return editions.flatMap(index => index.rubrics.map(rubric => {
      const label = [rubric.chapter, ...rubric.path].join(' → ');
      const {source} = index;
      const equivalent = rubric.chapter === 'Head' && /^headache\b/i.test(rubric.path[0]) ? ' head pain' : '';
      return {...rubric, label, source, edition: index.edition, pageLabel: 'Page ' + rubric.page,
        words: normalize(label + ' ' + source + ' ' + (rubric.aliases || '') + equivalent),
        medicines: rubric.historicalMedicines, pageUrl: rubric.pageUrl || index.pages?.[rubric.page]};
    }));
  }

  async function loadRubric(entry) {
    if (!entry.privateKent) return entry;
    if (!kentDetails.has(entry.id)) {
      if (kentDetails.size >= 25) kentDetails.delete(kentDetails.keys().next().value);
      kentDetails.set(entry.id, kentRequest('details', {rubricId: entry.id}).catch(error => {
        kentDetails.delete(entry.id);
        throw error;
      }));
    }
    return {...entry, ...await kentDetails.get(entry.id)};
  }

  function microphoneSetup() {
    const panel = node('div');
    panel.className = 'phc-microphone-setup';
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return panel;
    const status = node('p', 'Allow microphone access for this browser or installed app.');
    status.className = 'help';
    status.setAttribute('role', 'status');
    const setup = action('Set up microphone', async () => {
      setup.disabled = true;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({audio: true});
        for (const track of stream.getTracks()) track.stop();
        setup.hidden = true;
        status.textContent = 'Microphone is ready.';
      } catch (error) {
        status.textContent = error.name === 'NotAllowedError'
          ? 'Allow the microphone in your browser’s site settings, then try again.'
          : 'Could not open the microphone. Check that it is connected, then try again.';
      } finally {
        setup.disabled = false;
      }
    });
    panel.append(setup, status);
    if (navigator.permissions?.query) {
      void navigator.permissions.query({name: 'microphone'}).then(permission => {
        if (permission.state !== 'granted' || setup.disabled) return;
        setup.hidden = true;
        status.textContent = 'Microphone is ready.';
      }).catch(() => {});
    }
    return panel;
  }

  function consultationConsent() {
    const box = node('fieldset');
    box.className = 'phc-consultation-consent';
    box.append(node('legend', 'Patient consent for this consultation'));
    const checkbox = node('input');
    checkbox.type = 'checkbox';
    const label = node('label');
    label.append(checkbox, node('span', 'Case notes + recording or audio upload + on-device transcription + private visit storage'));
    box.append(label);
    const granted = () => checkbox.checked;
    return {box, checkbox, granted};
  }

  const prescriptionCategories = new Map([
    ['medicine', 'Medicine'], ['biochemical-salts', 'Biochemical Salts'],
    ['cosmetics', 'Cosmetics'], ['herbal-products', 'Herbal Products'], ['mother-tincture', 'Mother Tincture']
  ]);
  const requiresPotency = category => category === undefined || category === 'medicine' || category === 'biochemical-salts';
  const tinctureQuantities = [10, 15, 30, 50, 100];
  const quantityUnits = [
    ['count', 'Number only'], ['dram', 'dram'], ['mL', 'mL'], ['g', 'g'],
    ['tablets', 'tablets'], ['capsules', 'capsules'], ['packs', 'packs']
  ];
  const prescriptionQuantity = item => item.quantity || (item.quantity_ml ? {amount:item.quantity_ml,unit:'mL'} : null);

  function quantityText(quantity) {
    if (!quantity) return '';
    return quantity.unit === 'count' ? String(quantity.amount) : quantity.amount + ' ' + quantity.unit;
  }

  function prescriptionQuantityEditor(entry, isTincture, ui) {
    const box = node('div');
    box.className = 'phc-prescription-quantity';
    const existing = prescriptionQuantity(entry);
    const presets = [...[1,2,4].map(amount => ({amount,unit:'dram'})),
      ...tinctureQuantities.map(amount => ({amount,unit:'mL'}))];
    const byValue = new Map(presets.map(preset => [preset.amount + ':' + preset.unit, preset]));
    const existingKey = existing && existing.amount + ':' + existing.unit;
    const initial = existing ? (byValue.has(existingKey) ? existingKey : 'custom') : '';
    const picker = ui.field('', 'Quantity', 'select', initial, [
      ['', isTincture ? 'Select quantity' : 'Select quantity (optional)'],
      ...Array.from(byValue, ([key, preset]) => [key, quantityText(preset)]),
      ['custom', 'Other quantity']
    ]);
    const custom = node('div');
    custom.className = 'phc-prescription-custom-quantity';
    const amount = ui.field('', 'Quantity amount', 'number', existing?.amount);
    const unit = ui.field('', 'Quantity unit', 'select', existing?.unit || 'count', quantityUnits);
    const select = picker.querySelector('select');
    const number = amount.querySelector('input');
    const unitSelect = unit.querySelector('select');
    for (const control of [select, number, unitSelect]) control.removeAttribute('name');
    select.setAttribute('aria-label', 'Quantity');
    unitSelect.setAttribute('aria-label', 'Quantity unit');
    select.required = isTincture;
    number.min = '0.01';
    number.max = '999999';
    number.step = '0.01';
    function showCustom() {
      const editing = select.value === 'custom';
      custom.hidden = number.disabled = unitSelect.disabled = !editing;
      number.required = editing;
    }
    select.addEventListener('change', showCustom);
    showCustom();
    custom.append(amount, unit);
    box.append(picker, custom);
    return {box, values: () => {
      const quantity = select.value === 'custom'
        ? {amount:number.valueAsNumber,unit:unitSelect.value}
        : byValue.get(select.value);
      if (!quantity) return {};
      return isTincture && quantity.unit === 'mL' && tinctureQuantities.includes(quantity.amount)
        ? {quantity_ml:quantity.amount} : {quantity};
    }};
  }
  const tissueSalts = [
    ['Calcarea Fluorica', 'CF'], ['Calcarea Phosphorica', 'CP'], ['Calcarea Sulphurica', 'CS'],
    ['Ferrum Phosphoricum', 'FP'], ['Kali Muriaticum', 'KM'], ['Kali Phosphoricum', 'KP'],
    ['Kali Sulphuricum', 'KS'], ['Magnesia Phosphorica', 'MP'], ['Natrum Muriaticum', 'NM'],
    ['Natrum Phosphoricum', 'NP'], ['Natrum Sulphuricum', 'NS'], ['Silicea', 'Sil']
  ];
  const directionTimes = ['Morning', 'Afternoon', 'Evening', 'Night'];

  function prescriptionTimings(directions) {
    const box = node('fieldset');
    box.className = 'phc-prescription-timings';
    box.append(node('legend', 'Directions · timing (optional)'));
    const [schedule, ...notes] = directions.value.split(' — ');
    const stored = schedule.split(', ');
    const recognized = stored.every(time => directionTimes.includes(time));
    if (recognized) directions.value = notes.join(' — ');
    const inputs = directionTimes.map(time => {
      const input = node('input');
      input.type = 'checkbox';
      input.value = time;
      input.checked = recognized && stored.includes(time);
      const label = node('label');
      label.append(input, node('span', time));
      box.append(label);
      return input;
    });
    const value = () => [inputs.filter(input => input.checked).map(input => input.value).join(', '),
      directions.value.trim()].filter(Boolean).join(' — ');
    function validate() {
      directions.setCustomValidity(value().length > directions.maxLength ?
        'Shorten the directions to fit within 180 characters including timing.' : '');
    }
    box.addEventListener('change', validate);
    directions.addEventListener('input', validate);
    validate();
    return {box, value};
  }

  function prescriptionEditor(saved, visit, ui) {
    const panel = node('details');
    panel.className = 'phc-prescription';
    panel.open = true;
    const rows = node('div');
    const controls = new Map();
    const date = ui.field('follow_up_on', 'Follow-up date', 'date', saved?.follow_up_on);
    date.querySelector('input').min = '2000-01-01';
    date.querySelector('input').max = '2100-12-31';
    const categoryField = ui.field('', 'Product category', 'select', 'medicine', [...prescriptionCategories]);
    const categoryPicker = categoryField.querySelector('select');
    categoryPicker.removeAttribute('name');
    categoryPicker.setAttribute('aria-label', 'Product category');
    const choices = node('select');
    choices.setAttribute('aria-label', 'Select medicine');
    const otherMedicine = '__other__';
    const medicineCatalogue = node('div');
    const catalogueFilter = node('input');
    catalogueFilter.type = 'search';
    catalogueFilter.maxLength = 150;
    catalogueFilter.setAttribute('aria-label', 'Search other medicines');
    const catalogueLabel = node('label', 'Search other medicines');
    catalogueLabel.append(catalogueFilter);
    const cataloguePicker = node('select');
    cataloguePicker.setAttribute('aria-label', 'Other medicine list');
    const catalogueStatus = node('p');
    catalogueStatus.setAttribute('role', 'status');
    const manualMedicine = action('Enter medicine name manually', () => addRow({category:'medicine'})?.focus());
    medicineCatalogue.append(catalogueLabel, cataloguePicker, catalogueStatus, manualMedicine);
    let catalogueNames, catalogueRequest;
    function renderCatalogue() {
      const previous = cataloguePicker.value;
      const query = normalize(catalogueFilter.value.trim());
      const matches = (catalogueNames || []).filter(name => normalize(name).includes(query));
      const shown = matches.slice(0, 60);
      cataloguePicker.replaceChildren(new Option('Select another medicine', ''),
        ...shown.map(name => new Option(name, name)));
      cataloguePicker.value = shown.includes(previous) ? previous : '';
      cataloguePicker.disabled = !shown.length;
      if (catalogueNames) catalogueStatus.textContent = !matches.length ? 'No matching medicines.'
        : shown.length < matches.length ? 'Showing ' + shown.length + ' of ' + matches.length + '. Type a name to narrow the list.' : '';
      syncButtons();
    }
    async function loadCatalogue() {
      if (catalogueNames || catalogueRequest) return;
      catalogueStatus.textContent = 'Loading medicine catalogue…';
      catalogueRequest = ui.api(endpoint + '?section=medicines&names=1');
      try {
        const {names} = await catalogueRequest;
        if (!Array.isArray(names)) throw Error('Invalid catalogue');
        const unique = new Map();
        for (const raw of names) {
          const name = typeof raw === 'string' ? raw.trim() : '';
          if (name && !unique.has(normalize(name))) unique.set(normalize(name), name);
        }
        catalogueNames = [...unique.values()].sort((a,b) => a.localeCompare(b));
        renderCatalogue();
      } catch {
        catalogueStatus.textContent = 'Could not load the list. Choose Enter medicine name manually to continue.';
      } finally { catalogueRequest = undefined; }
    }
    const browseMedicines = action('Find other medicines', () => {
      choices.value = otherMedicine;
      syncButtons();
      void loadCatalogue();
      catalogueFilter.focus();
    });
    const biochemic = node('select');
    biochemic.setAttribute('aria-label', 'Select biochemical salt or Bio-Combination');
    const salts = node('optgroup');
    salts.label = 'Tissue Salts';
    for (const [name, code] of tissueSalts) salts.append(new Option(name + ' (' + code + ')', name));
    const combinations = node('optgroup');
    combinations.label = 'Bio-Combinations';
    for (let no = 1; no <= 28; no++) combinations.append(new Option('BC ' + no, 'BC ' + no));
    biochemic.append(new Option('Select salt or Bio-Combination', ''), salts, combinations,
      new Option('Other product', otherMedicine));
    const tinctureSearch = ui.field('', 'Search Mother Tinctures', 'search');
    const tinctureFilter = tinctureSearch.querySelector('input');
    tinctureFilter.removeAttribute('name');
    tinctureFilter.maxLength = 150;
    const tinctures = node('select');
    tinctures.setAttribute('aria-label', 'Select Mother Tincture');
    const tinctureStatus = node('p');
    tinctureStatus.setAttribute('role', 'status');
    let tinctureNames;
    let tinctureRequest;
    function renderTinctures() {
      const previous = tinctures.value;
      const query = normalize(tinctureFilter.value.trim());
      const names = (tinctureNames || []).filter(name => normalize(name).includes(query));
      tinctures.replaceChildren(new Option('Choose a Mother Tincture', ''),
        ...names.map(name => new Option(name, name)), new Option('Other product', otherMedicine));
      tinctures.value = names.includes(previous) || previous === otherMedicine ? previous : '';
      if (tinctureNames) tinctureStatus.textContent = names.length ? '' : 'No matching tinctures.';
      syncButtons();
    }
    async function loadTinctures() {
      if (tinctureNames || tinctureRequest) return;
      tinctureStatus.textContent = 'Loading Mother Tinctures…';
      tinctureRequest = fetch('/assets/mother-tinctures.json');
      try {
        const response = await tinctureRequest;
        if (!response.ok) throw Error('Catalogue unavailable');
        const names = await response.json();
        if (!Array.isArray(names) || !names.every(name => typeof name === 'string')) throw Error('Invalid catalogue');
        tinctureNames = names;
        renderTinctures();
      } catch {
        tinctureStatus.textContent = 'Could not load the list. Choose Other product to enter a name.';
      } finally {
        tinctureRequest = null;
      }
    }
    const status = node('p');
    status.setAttribute('role', 'status');
    const pickers = new Map([['medicine', choices], ['biochemical-salts', biochemic], ['mother-tincture', tinctures]]);
    const activePicker = () => pickers.get(categoryPicker.value);
    const pickingCatalogue = () => activePicker() === choices && choices.value === otherMedicine;
    const pick = action('Add selected medicine', () => {
      const category = categoryPicker.value;
      const name = pickingCatalogue() ? cataloguePicker.value : activePicker()?.value;
      addRow({name: name === otherMedicine ? '' : name, category})?.focus();
    });
    const potencies = node('datalist');
    potencies.id = 'phc-potency-options';
    for (const value of ['Q', '6X', '12X', '6C', '30C', '200C', '1M', 'LM1']) {
      potencies.append(new Option(value, value));
    }
    const biochemicPotencies = node('datalist');
    biochemicPotencies.id = 'phc-biochemic-potencies';
    for (const value of ['1X', '3X', '6X', '12X', '24X']) biochemicPotencies.append(new Option(value, value));
    function syncButtons() {
      const active = activePicker();
      choices.hidden = status.hidden = active !== choices;
      browseMedicines.hidden = active !== choices;
      medicineCatalogue.hidden = !pickingCatalogue();
      biochemic.hidden = active !== biochemic;
      tinctures.hidden = tinctureSearch.hidden = tinctureStatus.hidden = active !== tinctures;
      pick.textContent = active === choices ? 'Add selected medicine' : 'Add product';
      manualMedicine.disabled = controls.size >= 12;
      pick.disabled = Boolean(active && !(pickingCatalogue() ? cataloguePicker.value : active.value)) || controls.size >= 12;
    }
    function addRow(entry = {}) {
      if (controls.size >= 12) return;
      const category = entry.category || 'medicine';
      const medicine = category === 'medicine';
      const isTincture = category === 'mother-tincture';
      const row = node('fieldset');
      row.className = 'phc-prescription-row';
      const name = ui.field('', medicine ? 'Medicine name' : 'Product name', 'text', entry.name);
      const strength = ui.field('', requiresPotency(category) ? 'Potency' : 'Strength (optional)', 'text', entry.potency);
      const days = ui.field('', 'Duration (days)', 'number', entry.days);
      const directions = ui.field('', 'Directions (optional)', 'text', entry.directions);
      const inputs = [name, strength, days, directions].map(label => label.querySelector('input'));
      const [nameInput, strengthInput, daysInput, directionsInput] = inputs;
      for (const input of inputs) input.removeAttribute('name');
      nameInput.required = daysInput.required = true;
      nameInput.maxLength = 150;
      strengthInput.maxLength = 32;
      strengthInput.required = requiresPotency(category);
      if (strengthInput.required) strengthInput.setAttribute('list',
        category === 'biochemical-salts' ? biochemicPotencies.id : potencies.id);
      daysInput.min = '1';
      daysInput.max = '3650';
      daysInput.step = '1';
      directionsInput.maxLength = 180;
      const timing = prescriptionTimings(directionsInput);
      const quantity = prescriptionQuantityEditor(entry, isTincture, ui);
      const remove = action(medicine ? 'Remove medicine' : 'Remove product', () => {
        controls.delete(row);
        row.remove();
        syncButtons();
        (activePicker() || categoryPicker).focus();
      });
      row.append(node('legend', prescriptionCategories.get(category)), name);
      if (!isTincture) row.append(strength);
      row.append(days, quantity.box, timing.box, directions, remove);
      controls.set(row, {category, nameInput, strengthInput, daysInput, timing, quantity});
      rows.append(row);
      syncButtons();
      return nameInput;
    }
    function updateChoices(rubrics = []) {
      const previous = choices.value;
      const names = rankedMedicines(rubrics).filter(row => row.graded).map(row => row.name);
      choices.replaceChildren(new Option('Select medicine', ''),
        ...names.map(name => new Option(name, name)), new Option('Other medicine', otherMedicine));
      choices.value = names.includes(previous) || previous === otherMedicine ? previous : '';
      status.textContent = names.length
        ? 'Ranked by rubric matches, then verified grade total.'
        : 'Add rubrics with verified grades to see ranked entries. The medicine catalogue is also available.';
      syncButtons();
    }
    categoryPicker.addEventListener('change', () => {
      syncButtons();
      if (activePicker() === tinctures) void loadTinctures();
      if (pickingCatalogue()) void loadCatalogue();
    });
    choices.addEventListener('change', () => {
      syncButtons();
      if (pickingCatalogue()) void loadCatalogue();
    });
    cataloguePicker.addEventListener('change', syncButtons);
    catalogueFilter.addEventListener('input', renderCatalogue);
    catalogueFilter.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        cataloguePicker.focus();
      }
    });
    biochemic.addEventListener('change', syncButtons);
    tinctures.addEventListener('change', syncButtons);
    tinctureFilter.addEventListener('input', renderTinctures);
    tinctureFilter.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        tinctures.focus();
      }
    });
    renderTinctures();
    renderCatalogue();
    for (const entry of saved?.prescription || []) addRow(entry);
    updateChoices();
    panel.append(node('summary', 'New prescription'), categoryField, choices, browseMedicines, medicineCatalogue, biochemic,
      tinctureSearch, tinctures, tinctureStatus,
      pick, status, potencies, biochemicPotencies, rows, date);

    const printButton = action('Print prescription', () => ui.submitEditor(printButton));
    let savedPrescription = saved;
    const downloadButton = action('Download saved prescription PDF', async () => {
      downloadButton.disabled = true;
      try { await download(savedPrescription); }
      catch { ui.message('Could not download the saved PDF. Try again or use Print prescription.', true, 'editorMessage'); }
      finally { downloadButton.disabled = false; }
    });
    function setSavedPrescription(record) {
      savedPrescription = record;
      downloadButton.hidden = !record?.reviewed_at || !record.prescription?.length;
    }
    setSavedPrescription(saved);
    panel.append(printButton, downloadButton);
    async function download(record) {
      if (!record?.reviewed_at || !record.prescription?.length) throw Error('No saved prescription to download.');
      await downloadClinicalPdf(record,visit,panel);
    }
    async function print(documentRecord) {
      const logo = node('img');
      logo.src = '/assets/phc-logo.webp';
      logo.alt = 'Prajapati Homeopathic Clinic logo';
      await logo.decode().catch(() => {});
      if (!panel.isConnected) return;
      const output = node('article');
      output.id = 'phc-case-print';
      output.className = 'phc-prescription-sheet';
      output.hidden = true;
      const letterhead = node('header');
      letterhead.className = 'phc-prescription-letterhead';
      letterhead.append(logo, node('h2', 'Prajapati Homeopathic Clinic'), node('p', 'Dr. Umesh Prajapati'));
      output.append(letterhead, node('h3', 'Prescription'));
      if (visit.patientName) {
        const patient = node('p');
        patient.append(node('strong', 'Pt. Name: '), node('span', visit.patientName));
        output.append(patient);
      }
      if (visit.patientCode || visit.visit_date) {
        const details = node('p');
        details.className = 'phc-prescription-visit';
        if (visit.patientCode) details.append(node('strong', 'Registration No.: ' + visit.patientCode));
        if (visit.visit_date) {
          const date = node('strong', 'Visit Date: ' + visit.visit_date);
          date.className = 'phc-prescription-visit-date';
          details.append(date);
        }
        output.append(details);
      }
      const table = node('table');
      table.className = 'phc-prescription-print';
      const header = table.createTHead().insertRow();
      const hasQuantity = documentRecord.prescription.some(prescriptionQuantity);
      for (const label of ['Medicine', 'Potency', ...(hasQuantity ? ['Quantity'] : []), 'Days', 'Directions']) {
        const cell = node('th', label);
        cell.scope = 'col';
        header.append(cell);
      }
      const body = table.createTBody();
      for (const entry of documentRecord.prescription) {
        const {name, potency, days, directions, category} = entry;
        const row = body.insertRow();
        const item = row.insertCell();
        item.append(node('span', name));
        if (category && category !== 'medicine') {
          item.append(node('br'), node('small', prescriptionCategories.get(category)));
        }
        row.insertCell().textContent = potency || '—';
        if (hasQuantity) row.insertCell().textContent = quantityText(prescriptionQuantity(entry)) || '—';
        row.insertCell().textContent = days;
        row.insertCell().textContent = directions || '—';
      }
      output.append(table);
      if (documentRecord.follow_up_on) {
        const followUp = node('p');
        followUp.append(node('strong', 'Follow-up Date: ' + documentRecord.follow_up_on));
        output.append(followUp);
      }
      if (documentRecord.follow_up) output.append(node('p', documentRecord.follow_up));
      const signature = node('footer');
      signature.className = 'phc-prescription-signature';
      signature.append(node('span', 'Doctor’s Signature'));
      output.append(signature);
      document.getElementById(output.id)?.remove();
      document.body.append(output);
      const dashboardTitle = document.title;
      document.title = 'PHC Prescription';
      window.addEventListener('afterprint', () => {
        output.remove();
        document.title = dashboardTitle;
      }, {once: true});
      window.print();
    }
    return {panel, print, printButton, download, setSavedPrescription, updateChoices, values: () => Array.from(controls.values(), ({
      category, nameInput, strengthInput, daysInput, timing, quantity
    }) => ({
      name: nameInput.value.trim(), potency: category === 'mother-tincture' ? '' : strengthInput.value.trim(),
      days: daysInput.valueAsNumber, directions: timing.value(),
      ...(category === 'medicine' ? {} : {category}),
      ...quantity.values()
    }))};
  }

  async function downloadClinicalPdf(record, visit, owner, report) {
    const logo = node('img');
    logo.src = '/assets/phc-logo.webp';
    await logo.decode().catch(() => {});
    const items = record.prescription || [];
    const hasQuantity = items.some(prescriptionQuantity);
    const blob = await window.PHCPrescriptionPdf.build({
      patientName:visit.patientName, patientCode:visit.patientCode, date:visit.visit_date,
      followUp:record.follow_up_on, followUpNotes:report ? '' : record.follow_up, logo,
      ...(report ? {title:report.title,sections:report.sections,comparison:report.comparison} : {}),
      labels:['Medicine','Potency',...(hasQuantity ? ['Quantity'] : []),'Days','Directions'],
      rows:items.map(entry => [
        [entry.name, entry.category && entry.category !== 'medicine' ? prescriptionCategories.get(entry.category) : '']
          .filter(Boolean).join('\n'),
        entry.potency || '—', ...(hasQuantity ? [quantityText(prescriptionQuantity(entry)) || '—'] : []),
        entry.days, entry.directions || '—'
      ])
    });
    if (!owner.isConnected) return;
    const link = node('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = ['PHC-' + (report?.file || 'prescription'),visit.patientCode,visit.visit_date].filter(Boolean).join('-') + '.pdf';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  }

  const saarasLanguages = [
    ['unknown','Auto-detect'],['hi-IN','Hindi / Hinglish'],['en-IN','English'],
    ['as-IN','Assamese'],['bn-IN','Bengali'],['brx-IN','Bodo'],['doi-IN','Dogri'],
    ['gu-IN','Gujarati'],['kn-IN','Kannada'],['kok-IN','Konkani'],['ks-IN','Kashmiri'],
    ['mai-IN','Maithili'],['ml-IN','Malayalam'],['mni-IN','Manipuri'],['mr-IN','Marathi'],
    ['ne-IN','Nepali'],['od-IN','Odia'],['pa-IN','Punjabi'],['sa-IN','Sanskrit'],
    ['sat-IN','Santali'],['sd-IN','Sindhi'],['ta-IN','Tamil'],['te-IN','Telugu'],['ur-IN','Urdu']
  ];
  const saarasModes = [['transcribe','Original language'],['codemix','Indian language and English'],['translate','English translation']];

  function speakerReview({saved,id,ui,preview,play,audio}) {
    const box = node('details');
    const consent = node('input');
    consent.type = 'checkbox';
    const consentLabel = node('label');
    consentLabel.className = 'checkbox';
    consentLabel.append(consent,node('span','Patient consents to sending this recording to Saaras for speaker transcription.'));
    const status = node('p');
    status.setAttribute('role','status');
    const output = node('div');
    const language = ui.field('batchLanguage','Spoken language','select','unknown',saarasLanguages);
    const mode = ui.field('batchMode','Transcript output','select','transcribe',saarasModes);
    const storageKey = 'phc-saaras-ticket:' + saved.visit_id + ':' + id;
    let ticket;
    let started = false;
    try { ticket = sessionStorage.getItem(storageKey) || undefined; } catch {}
    function remember(value) {
      ticket = value;
      try {
        if (ticket) sessionStorage.setItem(storageKey,ticket);
        else sessionStorage.removeItem(storageKey);
      } catch {}
    }
    const run = action(ticket ? 'Resume speaker transcription' : 'Generate speaker transcript',async () => {
      if (!consent.checked) { consent.focus(); return; }
      run.disabled = true;
      status.textContent = 'Preparing the speaker transcript…';
      try {
        const request = (action,extra) => ui.api(endpoint + '?section=speaker-transcription',{
          action,visitId:saved.visit_id,recordingId:id,consent:true,ticket,...extra
        });
        if (!ticket) {
          const result = await request('prepare',{language:language.querySelector('select').value,mode:mode.querySelector('select').value});
          remember(result.ticket);
        }
        if (!box.isConnected || !consent.checked) return;
        let result = await request(started ? 'status' : 'start');
        started = true;
        status.textContent = 'Saaras is transcribing the saved recording…';
        for (let attempt = 0; result.state === 'pending' && attempt < 60; attempt++) {
          await new Promise(resolve => setTimeout(resolve,10000));
          if (!box.isConnected || !consent.checked) return;
          result = await request('status');
        }
        if (!box.isConnected || !consent.checked) return;
        if (result.state === 'failed') {
          remember(undefined);
          started = false;
          status.textContent = 'Saaras could not transcribe this recording.';
        } else if (result.state === 'ready') {
          status.textContent = 'Review the speaker assignments and listen to the original audio.';
          revealSegments(result.segments);
        } else status.textContent = 'Saaras is still processing. Resume to check again.';
      } catch (error) {
        if (/session expired/iu.test(error.message)) { remember(undefined); started = false; }
        status.textContent = error.message;
      } finally {
        run.textContent = ticket ? 'Resume speaker transcription' : 'Generate speaker transcript';
        run.disabled = false;
      }
    });
    function revealSegments(segments) {
      const roles = new Map();
      const labels = node('div');
      labels.className = 'phc-panel-fields';
      const list = node('ol');
      for (const {speaker,text,start} of segments) {
        if (!roles.has(speaker)) {
          const name = 'Speaker ' + speaker;
          const field = ui.field('speakerRole',name,'select',name,[
            [name,'Unassigned'],['Patient','Patient'],['Clinician','Clinician'],['Attendant','Attendant']
          ]);
          const role = field.querySelector('select');
          role.setAttribute('aria-label',name);
          roles.set(speaker,role);
          labels.append(field);
        }
        const item = node('li');
        const seconds = Math.floor(start);
        const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
        item.append(action('Play ' + time,async () => {
          if (!audio.src) await play();
          if (!audio.src || !audio.isConnected) return;
          audio.currentTime = start;
          await audio.play().catch(() => {});
        }),node('p','Speaker ' + speaker + ' · ' + text));
        list.append(item);
      }
      function useSpeakerTranscript(replace) {
        if (!consent.checked) { consent.focus(); return; }
        const unassigned = [...roles.values()].find(role => role.value.startsWith('Speaker '));
        if (unassigned) {
          status.textContent = 'Assign each speaker a role before finding rubrics.';
          unassigned.focus();
          return;
        }
        const lines = segments.map(({speaker,text}) => roles.get(speaker).value + ': ' + text);
        const combined = [replace ? '' : preview.value.trim(),lines.join('\n')].filter(Boolean).join('\n');
        if (combined.length > preview.maxLength) {
          status.textContent = 'The new transcript would exceed the visit limit.';
          return;
        }
        preview.value = combined;
        preview.dispatchEvent(new Event('input'));
        preview.dispatchEvent(new Event('phc:transcript-update'));
        remember(undefined);
        started = false;
        run.textContent = 'Generate speaker transcript';
        output.replaceChildren();
        status.textContent = 'Transcript added. Review the visit before saving.';
        preview.dispatchEvent(new Event('phc:speaker-transcript-applied'));
      }
      output.replaceChildren(labels,list,action('Append speaker transcript to visit',() => useSpeakerTranscript(false)));
      if (preview.value.trim()) {
        output.append(action('Replace existing transcript and find rubrics',() => useSpeakerTranscript(true)));
      }
    }
    box.append(node('summary','Speaker transcription'),consentLabel,language,mode,run,status,output);
    return box;
  }

  function savedConsultationSummary(saved, ui, previous = false, preview) {
    const box = node('section');
    if (previous) {
      const {history, observations, follow_up: notes, follow_up_on: next} = saved;
      box.append(node('h4', 'Previous visit · ' + saved.visit_date));
      for (const [label, value] of [['Symptoms and history', history], ['Clinician observations', observations],
        ['Follow-up date', next], ['Follow-up notes', notes]]) {
        if (value) box.append(node('h4', label), node('p', value));
      }
      if (saved.session_details?.transcript) {
        const text = node('details');
        text.append(node('summary', 'Previous transcript'), node('pre', saved.session_details.transcript));
        box.append(text);
      }
    }
    if (saved.session_details?.rubrics?.length) {
      const list = node('ul');
      for (const {label} of saved.session_details.rubrics) {
        list.append(node('li', label));
      }
      box.append(node('h4', previous ? 'Previous confirmed rubrics' : 'Saved confirmed rubrics'), list);
    }
    for (const [i, id] of (saved.recordings || []).entries()) {
      const audio = node('audio');
      audio.controls = true;
      audio.hidden = true;
      audio.preload = 'none';
      const status = node('p');
      status.setAttribute('role', 'status');
      async function playRecording() {
        play.disabled = true;
        status.textContent = '';
        try {
          const {url} = await ui.api(endpoint + '?section=recording&visitId=' + saved.visit_id + '&id=' + id);
          if (!play.isConnected) return;
          audio.src = url;
          audio.hidden = false;
          await audio.play().catch(() => {});
        } catch (error) {
          status.textContent = error.message;
        } finally {
          play.disabled = false;
        }
      }
      const play = action('Play saved recording ' + (i + 1),playRecording);
      box.append(play, audio, status);
      if (preview) box.append(speakerReview({saved,id,ui,preview,play:playRecording,audio}));
    }
    return box;
  }

  function oldPrescriptionSummary(record) {
    if (!record?.prescription?.length) return node('p', 'No prescription was saved for the previous visit.');
    const box = node('div');
    const list = node('ul');
    for (const entry of record.prescription) {
      const {name, potency, days, directions, category} = entry;
      const type = category !== 'medicine' && prescriptionCategories.get(category);
      list.append(node('li', [name, potency, quantityText(prescriptionQuantity(entry)), days + ' days', directions, type]
        .filter(Boolean).join(' · ')));
    }
    box.append(node('p', 'Visit date ' + record.visit_date), list);
    if (record.follow_up_on) box.append(node('p', 'Follow-up date ' + record.follow_up_on));
    return box;
  }

  function consultationAnalysis({transcript, history, notesMode, audioBusy, api, sources, prior, priorSources,
    ragVisitId,
    onSelection, reviewRecording, reviewNotes, reviewTranscript}) {
    const preview = transcript.querySelector('textarea');
    const box = node('section');
    box.className = 'phc-consultation-analysis';
    box.hidden = true;
    const title = node('h3', 'Preview');
    title.tabIndex = -1;
    const notes = node('pre');
    notes.setAttribute('aria-label', 'Notes preview');
    const status = node('p');
    status.setAttribute('role', 'status');
    const symptoms = node('section');
    const symptomTitle = node('h3', 'Select symptoms');
    symptomTitle.tabIndex = -1;
    const symptomList = node('ul');
    symptomList.className = 'phc-symptom-list';
    const more = action('Show more symptoms', () => appendSymptoms());
    const matches = node('section');
    const matchTitle = node('h3', 'Matching rubrics');
    matchTitle.tabIndex = -1;
    const matchList = node('div');
    const matchStatus = node('p');
    matchStatus.setAttribute('role', 'status');
    function sourcePicker(label, selected, optional = false) {
      const input = node('select');
      const field = node('label', label);
      if (optional) input.add(new Option('None',''));
      for (const key of sources) input.add(new Option(sourceNames[key],key));
      input.value = selected || '';
      field.append(input);
      return {field,input};
    }
    const defaults = priorSources?.length ? priorSources : repertorySources;
    const primary = sourcePicker('Primary repertory', defaults[0]);
    const secondary = sourcePicker('Secondary repertory', defaults[1], true);
    const selectedSources = () => [...new Set([primary.input.value,secondary.input.value].filter(Boolean))];
    const sourceFields = node('div');
    sourceFields.className = 'phc-panel-fields';
    sourceFields.append(primary.field,secondary.field);
    const selection = new Map(prior.map(entry => [rubricKey(entry), entry]));
    const selected = rubricSelection(selection, {reviewEvidence: evidence => {
      const fromTranscript = preview.value.indexOf(evidence.excerpt);
      if (fromTranscript >= 0) {
        if (notesMode()) reviewTranscript();
        preview.focus();
        preview.setSelectionRange(fromTranscript,fromTranscript + evidence.excerpt.length);
        return;
      }
      const fromNotes = history.value.indexOf(evidence.excerpt);
      if (fromNotes >= 0) {
        reviewNotes(fromNotes,evidence.excerpt.length);
        return;
      }
      status.textContent = 'The source text was edited. The original excerpt remains in the review details.';
    }, reviewRecording, onChange: () => {
      for (const item of matchList.querySelectorAll('[data-rubric-key]')) {
        const added = selection.has(item.dataset.rubricKey);
        item.disabled = added;
        item.textContent = added ? 'Added' : 'Add';
      }
      finder.sync();
      onSelection(selection.values());
    }});
    const finder = rubricFinder(library, selection, selected.add, sources);
    const original = () => notesMode() ? historyWithoutEmptyHeadings(history.value) : preview.value.trim();
    let entries, translated, found = [], symptomOffset = 0, matchVersion = 0;
    const english = node('dialog');
    english.className = 'phc-english-preview';
    english.setAttribute('aria-label', 'English transcription');
    const englishText = node('textarea');
    englishText.readOnly = true;
    englishText.lang = 'en';
    englishText.setAttribute('aria-label', 'English transcript');
    const englishStatus = node('p');
    englishStatus.setAttribute('role', 'status');
    let translationTask;
    english.append(node('h3', 'English transcription'), action('Close English transcription', () => english.close()),
      englishStatus, englishText);
    english.addEventListener('close', () => { translationTask?.abort(); });
    async function library() {
      entries ||= api(endpoint + '?section=library').then(studyEntries).catch(error => {
        entries = undefined;
        throw error;
      });
      return entries;
    }
    async function translate() {
      const text = original();
      if (!text || audioBusy()) {
        status.textContent = 'Finish transcribing or enter notes to preview the text.';
        return;
      }
      english.showModal();
      if (translated?.text === text) {
        englishText.value = translated.output;
        englishStatus.textContent = translated.status;
        return;
      }
      englishText.value = '';
      const parts = translationParts(text);
      const isHindi = parts.map(part => /\p{Script=Devanagari}/u.test(part));
      if (!isHindi.includes(true)) {
        englishText.value = text;
        englishStatus.textContent = 'Review the original words. For Hindi translated to English, use Devanagari transcript text.';
        return;
      }
      if (!window.Translator?.create) {
        englishStatus.textContent = 'Hindi-to-English translation is unavailable in this browser. The original transcript remains available in Preview.';
        return;
      }
      translationTask?.abort();
      const task = new AbortController();
      translationTask = task;
      const {signal} = task;
      let translator;
      try {
        const options = {sourceLanguage:'hi', targetLanguage:'en'};
        englishStatus.textContent = 'Preparing Hindi-to-English translation…';
        if (await window.Translator.availability(options) === 'unavailable') {
          if (!signal.aborted) englishStatus.textContent = 'The Hindi-to-English language pack is unavailable in this browser.';
          return;
        }
        if (signal.aborted) return;
        translator = await window.Translator.create({...options, signal, monitor(monitor) {
          monitor.addEventListener('downloadprogress', event => {
            if (!signal.aborted) englishStatus.textContent = 'Downloading language pack · ' + Math.round(event.loaded * 100) + '%';
          });
        }});
        const output = [];
        const excerpts = new Map();
        for (const [i, part] of parts.entries()) {
          if (signal.aborted) return;
          englishStatus.textContent = 'Translating part ' + (i + 1) + ' of ' + parts.length + '…';
          const value = isHindi[i] ? (await translator.translate(part, {signal})).trim() : part;
          output.push(value || part);
          const originals = transcriptExcerpts(part);
          if (isHindi[i] && value && originals.length === 1) excerpts.set(originals[0], value);
        }
        if (signal.aborted || text !== original()) return;
        translated = {text, excerpts, output:output.join('\n'), status:'English draft ready. Check the wording against the original.'};
        englishText.value = translated.output;
        englishStatus.textContent = translated.status;
      } catch {
        if (!signal.aborted) englishStatus.textContent = 'Could not complete translation. Close this window and try again.';
      } finally {
        translator?.destroy?.();
        if (translationTask === task) translationTask = undefined;
      }
    }
    const englishButton = action('English transcription', () => void translate());
    const transcriptTools = node('div');
    transcriptTools.className = 'actions';
    const roles = node('select');
    const roleLabel = node('label','Label current transcript line');
    roleLabel.append(roles);
    for (const role of ['Patient','Clinician','Attendant']) roles.add(new Option(role,role));
    transcriptTools.append(roleLabel,action('Apply speaker label', () => {
      const start = preview.selectionStart;
      const lineStart = start === 0 ? 0 : preview.value.lastIndexOf('\n',start - 1) + 1;
      const nextBreak = preview.value.indexOf('\n',start);
      const lineEnd = nextBreak < 0 ? preview.value.length : nextBreak;
      const value = preview.value.slice(lineStart,lineEnd).replace(speakerPrefix,'');
      if (!value.trim()) return;
      preview.setRangeText(roles.value + ': ' + value,lineStart,lineEnd,'end');
      preview.focus();
      preview.dispatchEvent(new Event('input'));
    }),action('Copy transcript', async () => {
      try {
        await navigator.clipboard.writeText(preview.value);
        status.textContent = 'Transcript copied.';
      } catch {
        preview.focus();
        preview.select();
        status.textContent = 'Select Copy in your browser.';
      }
    }));
    function prepareSymptoms({scan = false, focus = true} = {}) {
      const text = original();
      if (!text || audioBusy()) {
        status.textContent = 'Finish transcribing or enter notes before selecting symptoms.';
        return;
      }
      status.textContent = '';
      matchVersion++;
      matches.hidden = true;
      found = caseEvidence(text, translated?.text === text ? translated.excerpts : undefined);
      if (scan) for (const candidate of found.slice(0,20)) candidate.checked = true;
      symptomOffset = 0;
      symptomList.replaceChildren();
      appendSymptoms();
      symptoms.hidden = false;
      if (focus) symptomTitle.focus();
      if (scan && found.some(candidate => candidate.checked)) void findMatches({focus});
    }
    const choose = action('Select symptoms', () => prepareSymptoms());
    const scan = action('Find rubrics from this case', () => prepareSymptoms({scan:true}));
    function appendSymptoms() {
      for (const candidate of found.slice(symptomOffset, symptomOffset + 40)) {
        const item = node('li');
        const label = node('label');
        label.className = 'checkbox';
        const check = node('input');
        check.type = 'checkbox';
        check.checked = Boolean(candidate.checked);
        check.addEventListener('change', () => {
          candidate.checked = check.checked;
          matchVersion++;
          matches.hidden = true;
          find.disabled = !found.some(entry => entry.checked);
        });
        label.append(check, node('span', candidate.excerpt));
        if (candidate.terms && normalizePhrase(candidate.excerpt) !== candidate.terms) {
          const wording = node('small', candidate.terms);
          wording.className = 'phc-symptom-terms';
          label.append(wording);
        }
        const metadata = [candidate.speaker,candidate.group,candidate.timing,candidate.aggravation && 'Worse · ' + candidate.aggravation,
          candidate.relief && 'Relief · ' + candidate.relief];
        const edit = node('details');
        const keywords = node('input');
        keywords.type = 'text';
        keywords.maxLength = 160;
        keywords.value = candidate.terms;
        keywords.setAttribute('aria-label','Search wording for symptom');
        const chapter = node('input');
        chapter.value = candidate.chapter;
        chapter.maxLength = 80;
        chapter.setAttribute('aria-label','Chapter for symptom');
        const keywordField = node('label','Search wording');
        const chapterField = node('label','Chapter');
        keywordField.append(keywords);
        chapterField.append(chapter);
        edit.append(node('summary','Refine search'),keywordField,chapterField);
        function update() {
          candidate.terms = keywords.value.trim();
          candidate.chapter = chapter.value.trim();
          candidate.broaderTerms = undefined;
          if (label.lastChild.classList?.contains('phc-symptom-terms')) label.lastChild.textContent = candidate.terms;
          matchVersion++;
          matches.hidden = true;
        }
        keywords.addEventListener('input',update);
        chapter.addEventListener('input',update);
        item.append(label,node('small',metadata.filter(Boolean).join(' · ')),edit);
        symptomList.append(item);
      }
      symptomOffset += 40;
      more.hidden = symptomOffset >= found.length;
      find.disabled = !found.some(entry => entry.checked);
      if (!found.length) symptomList.append(node('li', 'No symptom excerpts found. Review the wording in Preview.'));
    }
    async function findMatches({focus = true} = {}) {
      if (audioBusy()) return;
      const version = ++matchVersion;
      const checked = found.filter(entry => entry.checked);
      if (!checked.length) return;
      matchList.replaceChildren();
      matchStatus.textContent = 'Finding chapters and rubrics…';
      matches.hidden = false;
      selected.box.hidden = false;
      finder.box.hidden = false;
      if (focus) matchTitle.focus();
      try {
        const entries = await library();
        const caseSources = selectedSources();
        for (let i = 0; i < checked.length; i += 20) {
          if (version !== matchVersion || !box.isConnected) return;
          const group = checked.slice(i, i + 20);
          const hindiQueries = group.map(({excerpt}) => /\p{Script=Devanagari}/u.test(excerpt) ? excerpt : '');
          const [batch, hindiMatches] = await Promise.all([
            chapterFirstMatches(entries, group.map(({terms, chapter, broaderTerms}) => ({
              query:terms, chapter, broaderTerms
            })), caseSources),
            hindiQueries.some(Boolean) ? findHindiOcr(hindiQueries, true).catch(() => []) : []
          ]);
          if (version !== matchVersion || !box.isConnected) return;
          const ocrQueries = hindiMatches.flatMap(({matches}, index) => batch[index].matches.length ? [] :
            [...new Set(matches.map(match => match.english).filter(Boolean))].map(query => ({index, query, chapter:group[index].chapter})));
          const fromOcr = new Set();
          if (ocrQueries.length) {
            const lookedUp = await chapterFirstMatches(entries, ocrQueries, caseSources).catch(() => []);
            if (version !== matchVersion || !box.isConnected) return;
            for (const [position, {index, query}] of ocrQueries.entries()) {
              const terms = normalize(query).match(/[a-z]+/gu) || [];
              for (const entry of lookedUp[position]?.matches || []) {
                const termsInLabel = new Set(normalize(entry.label).match(/[a-z]+/gu));
                if (terms.every(term => termsInLabel.has(term))) {
                  batch[index].matches.push(entry);
                  batch[index].chapters.push(entry.chapter);
                  fromOcr.add(index);
                }
              }
            }
          }
          for (const [index, candidate] of group.entries()) {
            const result = node('section');
            result.append(node('h4', candidate.excerpt));
            if (ragVisitId && candidate.terms) result.append(action('Search this symptom with AI',() => openRag(candidate)));
            const chapters = [...new Set(batch[index].chapters)];
            result.append(node('p', chapters.length ? 'Chapter · ' + chapters.join(' / ') : 'Chapter needs review'));
            const list = node('ul');
            list.className = 'phc-rubric-list';
            const paths = new Set();
            for (const entry of batch[index].matches) {
              const key = rubricKey(entry);
              if (paths.has(key)) continue;
              paths.add(key);
              const add = action(selection.has(key) ? 'Added' : 'Add', async () => {
                add.disabled = true;
                const {excerpt, speaker, group, timing, relief, aggravation, terms} = candidate;
                const evidence = {excerpt:excerpt.slice(0,600),speaker:speaker.slice(0,50),group,terms:terms.slice(0,160),
                  ...(timing ? {timing} : {}),...(aggravation ? {aggravation} : {}),...(relief ? {relief} : {})};
                await selected.add({...entry,evidence}, () => version === matchVersion);
                add.disabled = selection.has(key);
              });
              add.disabled = selection.has(key);
              add.dataset.rubricKey = key;
              add.setAttribute('aria-label', 'Add ' + entry.label);
              const item = node('li');
              item.append(node('span', entry.label), node('small', entry.source + ' · ' + entry.pageLabel +
                (entry.matchedByAlias ? ' · Equivalent wording' : '')), add);
              list.append(item);
            }
            if (!paths.size) list.append(node('li', 'No indexed rubric found. Use Find rubric in repertory to search manually.'));
            if (batch[index].broader) result.append(node('p', 'Review these broader matches against the symptom.'));
            if (fromOcr.has(index)) result.append(node('p', 'Hindi OCR terminology matched an indexed rubric. Review the wording before adding it.'));
            result.append(list);
            if (hindiMatches[index]?.matches.length) result.append(hindiOcrReferences(hindiMatches[index]));
            matchList.append(result);
          }
        }
        matchStatus.textContent = caseSources.includes('Kent') && !kentCount
          ? 'The full private Kent index is unavailable. Kent results use the limited built-in collection.' : '';
      } catch {
        if (version === matchVersion) matchStatus.textContent = 'Could not load matching rubrics. Try again.';
      }
    }
    const ragPanel = node('details');
    ragPanel.append(node('summary','AI repertory search'));
    const ragQuery = node('input');
    ragQuery.maxLength = 160;
    const ragField = node('label','Rubric search terms');
    ragField.append(ragQuery);
    const ragConsent = node('input');
    ragConsent.type = 'checkbox';
    const ragConsentLabel = node('label','Send these search terms to OpenAI for matching and explanation');
    ragConsentLabel.prepend(ragConsent);
    const ragStatus = node('p');
    ragStatus.setAttribute('role','status');
    const ragResult = node('div');
    let ragChapter = '';
    let ragRequest = 0;
    function clearRag() {
      ragRequest++;
      ragResult.replaceChildren();
      ragStatus.textContent = '';
      ragRun.disabled = false;
    }
    const ragRun = action('Search with AI',async () => {
      if (!ragConsent.checked) { ragConsent.focus(); return; }
      const query = ragQuery.value.trim();
      if (query.length < 3) { ragQuery.focus(); return; }
      const version = ++ragRequest;
      ragRun.disabled = true;
      ragResult.replaceChildren();
      ragStatus.textContent = 'Searching repertory sources…';
      try {
        const {summary,references} = await api(endpoint + '?section=repertory-rag',{
          visitId:ragVisitId,query,chapter:ragChapter,sources:selectedSources(),consent:true
        });
        if (version !== ragRequest || !box.isConnected) return;
        if (summary) ragResult.append(node('p',summary));
        const list = node('ol');
        for (const row of references) {
          list.append(node('li',row.path + ' · ' + row.source + ' · Page ' + (row.page ?? 'unavailable')));
        }
        if (references.length) ragResult.append(list);
        ragStatus.textContent = references.length ? 'Review the retrieved paths against the symptom.' : 'No related source entries found.';
      } catch (error) {
        if (version === ragRequest) ragStatus.textContent = error.message;
      } finally {
        if (version === ragRequest) ragRun.disabled = false;
      }
    });
    ragQuery.addEventListener('input',clearRag);
    ragConsent.addEventListener('change',clearRag);
    sourceFields.addEventListener('change',clearRag);
    ragPanel.append(node('p','Searches the built-in repertory sources. Enter only symptom terms without patient identifiers.'),
      ragField,ragConsentLabel,ragRun,ragStatus,ragResult);
    function openRag(candidate) {
      clearRag();
      ragQuery.value = candidate.terms || '';
      ragChapter = candidate.chapter || '';
      ragPanel.open = true;
      ragQuery.focus();
    }
    const find = action('Find matching rubrics',findMatches);
    sourceFields.addEventListener('change', () => {
      matchVersion++;
      matches.hidden = true;
      if (found.some(candidate => candidate.checked)) void findMatches();
    });
    symptoms.hidden = matches.hidden = true;
    selected.box.hidden = finder.box.hidden = !selection.size;
    symptoms.append(symptomTitle, symptomList, more, find);
    matches.append(matchTitle, matchStatus, matchList);
    const actions = node('div');
    actions.className = 'actions';
    actions.append(scan, choose, englishButton);
    box.append(title, transcript, transcriptTools, notes, sourceFields, actions, status, symptoms, matches, selected.box, finder.box, english);
    if (ragVisitId) box.append(ragPanel);
    function invalidate() {
      matchVersion++;
      clearRag();
      translationTask?.abort();
      status.textContent = '';
      symptoms.hidden = matches.hidden = true;
      updatePreview();
    }
    function updatePreview() {
      const text = original();
      transcript.hidden = notesMode();
      transcriptTools.hidden = notesMode() || !text;
      notes.hidden = !notesMode();
      if (notesMode()) notes.textContent = text || 'Enter notes to preview the case.';
      englishButton.disabled = choose.disabled = scan.disabled = !text;
    }
    preview.addEventListener('input', invalidate);
    history.addEventListener('input', () => { if (notesMode()) invalidate(); });
    let restoring;
    function restore() {
      if (!prior.length || restoring) return;
      restoring = restoreRubrics(selection, library).then(() => {
        if (box.isConnected) {
          selected.render();
          onSelection(selection.values());
        }
      }).catch(() => {
        restoring = undefined;
        if (box.isConnected) status.textContent = 'Saved rubrics are available. Some grades could not be loaded.';
      });
    }
    let lastScannedText;
    function suggestFromTranscript() {
      const text = original();
      if (!box.hidden && text && !notesMode() && !audioBusy() && text !== lastScannedText) {
        lastScannedText = text;
        prepareSymptoms({scan:true,focus:false});
      }
    }
    preview.addEventListener('phc:transcription-settled', suggestFromTranscript);
    function open() {
      box.hidden = false;
      updatePreview();
      title.focus();
      restore();
      suggestFromTranscript();
    }
    return {box, open, restore, invalidate, selection, selectedSources, library, close: () => {
      matchVersion++;
      translationTask?.abort();
      if (english.open) english.close();
    }};
  }

  async function consultation(visit, ui, mode) {
    const sources = orderedRepertories(repertorySources);
    const request = ++consultationRequest;
    try {
      let {document: saved} = await ui.api(endpoint + '?section=consultation&visitId=' + visit.id);
      if (request !== consultationRequest) return;
      const consent = consultationConsent();
      const prescription = prescriptionEditor(saved, visit, ui);
      const historyField = ui.field('history', 'Patient-reported history', 'textarea', historyWithHeadings(saved?.history));
      const observationsField = ui.field('observations', 'Clinical observations', 'textarea', saved?.observations);
      const observations = observationsField.querySelector('textarea');
      observations.maxLength = 3000;
      const history = historyField.querySelector('textarea');
      history.maxLength = 3000 + historyWithHeadings('').length;
      history.rows = 12;
      let historyBase = history.value;
      let lastHistoryDraft = history.value;
      let keepHistoryEdits = false;
      const seenHistory = new Set();
      const historyStatus = node('p');
      historyStatus.setAttribute('role', 'status');
      const transcript = ui.field('transcriptPreview', 'Editable transcript preview', 'textarea', saved?.session_details?.transcript || '');
      const preview = transcript.querySelector('textarea');
      preview.removeAttribute('name');
      preview.maxLength = 75000;
      function applyReportedHistory() {
        const sections = reportedHistoryDraft(preview.value);
        if (!sections.length) return false;
        if (history.value !== lastHistoryDraft && seenHistory.size) keepHistoryEdits = true;
        if (!seenHistory.size || keepHistoryEdits) historyBase = historyWithHeadings(history.value);
        const additions = keepHistoryEdits ? sections.map(({heading,values}) => ({
          heading, values: values.filter(value => !seenHistory.has(JSON.stringify([heading,value])))
        })).filter(section => section.values.length) : sections;
        const result = mergeReportedHistory(historyBase, additions, history.maxLength);
        for (const {heading,values} of sections) for (const value of values) seenHistory.add(JSON.stringify([heading,value]));
        history.value = lastHistoryDraft = result.text;
        historyStatus.textContent = result.truncated
          ? 'History field is full. Remaining details are available in the transcript.'
          : 'History draft updated from the transcript. Check the speaker and wording before saving.';
        return true;
      }
      preview.addEventListener('phc:transcript-update', applyReportedHistory);
      const record = node('details');
      const recordBody = node('div');
      function renderRecord() {
        const notes = historyWithoutEmptyHeadings(history.value);
        const transcriptText = preview.value.trim();
        const sections = caseRecordSections(notes, observations.value, saved?.follow_up || '');
        const list = node('dl');
        for (const {label, value} of sections) {
          if (label !== 'Clinician follow-up plan' || value) list.append(node('dt', label), node('dd', value || 'Not recorded'));
        }
        if (transcriptText && transcriptText !== notes) {
          list.append(node('dt', 'Transcript · original wording'), node('dd', transcriptText));
        }
        const rubricList = node('ul');
        for (const rubric of selection.values()) {
          rubricList.append(node('li', rubric.label));
        }
        if (!selection.size) rubricList.append(node('li', 'No rubrics selected.'));
        recordBody.replaceChildren(node('h2', 'PHC consultation record'),
          node('p', 'Draft from this workspace. Verify the wording before sharing.'), list,
          node('h3', 'Selected rubrics'), rubricList);
      }
      record.addEventListener('toggle', () => { if (record.open) renderRecord(); });
      const print = action('Print or save PDF', () => {
        if (!consent.granted()) {
          ui.message('Confirm patient consent for case notes before exporting the record.', true, 'editorMessage');
          consent.checkbox.focus();
          return;
        }
        renderRecord();
        const output = node('article');
        output.id = 'phc-case-print';
        output.hidden = true;
        output.append(...Array.from(recordBody.children, child => child.cloneNode(true)));
        document.body.append(output);
        window.addEventListener('afterprint', () => output.remove(), {once: true});
        window.print();
      });
      const reportButton = action('Download full case PDF', () => void exportReviewedReport(reportButton,false));
      const gradesButton = action('Download repertory comparison PDF', () => void exportReviewedReport(gradesButton,true));
      async function exportReviewedReport(button, gradesOnly) {
        const reviewed = saved;
        if (!reviewed?.reviewed_at) return;
        button.disabled = true;
        try {
          const snapshot = new Map((reviewed.session_details?.rubrics || []).map(rubric => [rubricKey(rubric),rubric]));
          if (snapshot.size) await restoreRubrics(snapshot,analysis.library);
          const medicines = rankedMedicines(snapshot.values()).slice(0,6);
          const comparison = comparisonGrades(snapshot.values(),medicines.map(item => item.name));
          const gradeSections = [{heading:'Repertorisation results', body:medicines.map(item =>
            item.name + ' · ' + item.matched + ' rubric matches · score ' + (item.graded ? item.total : '—')).join('\n') ||
            'No indexed grades available for the saved selection.'}];
          const rubricNotes = comparison.map(({rubric}) => [
            rubric.label,rubric.source + ' · ' + rubric.pageLabel,rubric.weight > 1 && 'Weight ×' + rubric.weight,
            rubric.evidence && 'Source wording: ' + rubric.evidence.excerpt
          ].filter(Boolean).join('\n')).join('\n\n');
          if (rubricNotes) gradeSections.push({heading:'Reviewed rubrics and source wording',body:rubricNotes});
          const matrix = medicines.length ? {labels:['Rubric and source',...medicines.map(item => item.name)],
            rows:comparison.map(({rubric,grades}) => [[rubric.label,rubric.source + ' · ' + rubric.pageLabel,
              rubric.weight > 1 && 'Weight ×' + rubric.weight].filter(Boolean).join('\n'),...grades])} : undefined;
          const sections = gradesOnly ? gradeSections : [
            ...caseRecordSections(reviewed.history || '',reviewed.observations || '',reviewed.follow_up || '')
              .map(({label,value}) => ({heading:label,body:value})),
            {heading:'Original transcript',body:reviewed.session_details?.transcript},
            ...gradeSections
          ];
          if (!gradesOnly && !reviewed.prescription?.length) sections.push({heading:'Clinician-entered prescription',body:'Not recorded'});
          await downloadClinicalPdf(gradesOnly ? {...reviewed,prescription:[]} : reviewed, visit, record, {
            title:gradesOnly ? 'Repertory comparison' : 'Reviewed consultation report',
            file:gradesOnly ? 'repertory-comparison' : 'case-report',sections,comparison:matrix
          });
        } catch {
          ui.message('Could not export the saved report. Try opening the visit again.',true,'editorMessage');
        } finally {
          button.disabled = false;
        }
      }
      function reportAvailability() {
        reportButton.hidden = !saved?.reviewed_at;
        gradesButton.hidden = !saved?.reviewed_at || !saved.session_details?.rubrics?.length;
      }
      reportAvailability();
      record.append(node('summary','Case record and PDF'), action('Refresh case record',renderRecord),
        print,reportButton,gradesButton,recordBody);
      const recorder = consultationRecorder(preview, ui, consent);
      const upload = consultationUpload(preview, ui, consent);
      const transcriptionInProgress = () => recorder.isTranscribing() || upload.isTranscribing();
      const notesInput = node('section');
      notesInput.append(historyField, historyStatus);
      let activeMode = mode || (preview.value ? 'record' : 'manual');
      const prior = saved?.session_details?.rubrics || [];
      const analysis = consultationAnalysis({transcript, history, notesMode: () => activeMode === 'manual',
        audioBusy: () => recorder.isCapturing() || transcriptionInProgress(),
        api:ui.api, sources, prior, priorSources:saved?.session_details?.sources,onSelection:prescription.updateChoices,ragVisitId:visit.readOnly ? undefined : visit.id,
        reviewTranscript:() => selectInput('record'),
        reviewNotes:(start,length) => {
          selectInput('manual');
          history.focus();
          history.setSelectionRange(start,start + length);
        },
        reviewRecording:() => {
          const play = savedAudio.querySelector('button');
          if (play) { play.focus(); play.click(); return; }
          if (recorder.currentAudio()) {
            selectInput('record');
            const audio = recorder.querySelector('audio');
            audio.scrollIntoView({block:'nearest'});
            audio.play().catch(() => {});
          } else ui.message('Save or record the audio for this visit to review it here.',false,'editorMessage');
        }});
      const {selection} = analysis;
      const originalSources = JSON.stringify(analysis.selectedSources());
      const inputModes = node('div');
      inputModes.className = 'phc-input-modes';
      inputModes.setAttribute('role', 'group');
      inputModes.setAttribute('aria-label', 'Audio transcription input');
      const inputs = [['record', 'Record audio', recorder], ['upload', 'Upload audio', upload], ['manual', 'Notes', notesInput]];
      function selectInput(key) {
        activeMode = key;
        for (const [index, [mode, , input]] of inputs.entries()) {
          input.hidden = key !== mode;
          inputModes.children[index].setAttribute('aria-pressed', String(key === mode));
        }
        analysis.invalidate();
      }
      for (const [mode, label] of inputs) inputModes.append(action(label, () => selectInput(mode)));
      selectInput(activeMode);
      const savedAudio = saved ? savedConsultationSummary(saved,ui,false,visit.readOnly ? undefined : preview) : node('div');
      preview.addEventListener('phc:speaker-transcript-applied', () => {
        selectInput('record');
        analysis.open();
        analysis.box.scrollIntoView({block:'nearest'});
      });
      let previousRequest;
      const previousVisit = () => previousRequest ||= ui.api(endpoint + '?section=previous-consultation&visitId=' + visit.id)
        .then(result => result.previous).catch(error => {
          previousRequest = undefined;
          throw error;
        });
      function previousSection(label, render) {
        const section = node('details');
        const body = node('div');
        section.append(node('summary', label), body);
        let loaded = false;
        section.addEventListener('toggle', async () => {
          if (!section.open || loaded) return;
          loaded = true;
          body.textContent = 'Loading previous visit…';
          try {
            body.replaceChildren(render(await previousVisit()));
          } catch (error) {
            loaded = false;
            body.textContent = error.message;
          }
        });
        return section;
      }
      const previous = previousSection('Previous consultation for comparison', visit => visit
        ? savedConsultationSummary(visit, ui, true) : node('p', 'No earlier saved consultation for this patient.'));
      const oldPrescription = previousSection('Old prescription', oldPrescriptionSummary);
      const shortcuts = node('div');
      shortcuts.className = 'phc-consultation-shortcuts';
      shortcuts.append(record, previous);
      const reviewNotice = node('p', 'By saving as reviewed or printing an updated prescription, you confirm you are a qualified clinician and have reviewed this version.');
      const audioPanel = node('section');
      audioPanel.className = 'phc-consultation-panel';
      const previewButton = action('Preview', analysis.open);
      audioPanel.append(ui.el('h3', 'Audio transcription'), inputModes, recorder, upload, notesInput,
        previewButton, analysis.box, savedAudio);
      const casePanel = node('section');
      casePanel.className = 'phc-consultation-panel';
      casePanel.append(ui.el('h3', 'Case notes'), observationsField, reviewNotice, oldPrescription, prescription.panel);
      const panels = [audioPanel, casePanel];
      let pendingAudio, committedAudio;
      const getAudio = () => recorder.currentAudio?.() || (consent.granted() && upload.currentAudio());
      const unsavedAudio = () => {
        const file = getAudio();
        return file === committedAudio ? undefined : file;
      };
      const hasUnsavedAudio = () => Boolean(recorder.isCapturing?.() || unsavedAudio());
      let initialPrescription = JSON.stringify(prescription.values());
      const followUpDate = prescription.panel.querySelector('input[name="follow_up_on"]');
      ui.modal(visit.kind === 'followup' ? 'Follow-up case' : 'Consultation document', [consent.box, shortcuts, ...panels], async (values, submitter) => {
        const printing = submitter === prescription.printButton;
        const items = prescription.values();
        if (printing) {
          if (!items.length) throw Error('Add a product before printing a prescription.');
          if (saved?.reviewed_at && JSON.stringify(items) === initialPrescription &&
              values.follow_up_on === (saved.follow_up_on || '')) {
            ui.message('', false, 'editorMessage');
            await prescription.print(saved);
            return false;
          }
        }
        if (!consent.granted()) {
          consent.checkbox.focus();
          throw Error('Confirm the patient’s consent at the top before saving this consultation.');
        }
        if (recorder.isCapturing?.()) throw Error('Stop the recording before saving this visit.');
        if (transcriptionInProgress()) throw Error('Wait for transcription to finish before saving this visit.');
        const historyText = historyWithoutEmptyHeadings(values.history);
        if (historyText.length > 3000) throw Error('Keep patient history within 3,000 characters before saving.');
        const file = unsavedAudio();
        if (items.some(item => !item.name || requiresPotency(item.category) && !item.potency)) {
          throw Error('Enter a name for each item and a potency for medicine or biochemical salts.');
        }
        if (file && (pendingAudio?.file !== file || !pendingAudio.uploaded)) {
          const mime = file.type.split(';')[0];
          if (pendingAudio?.file !== file) {
            ui.message('Preparing to save recording…', false, 'editorMessage');
            pendingAudio = {file, ...await ui.api(endpoint + '?section=recording',
              {visitId: visit.id, storageConsent: true, mime, size: file.size})};
          }
          try {
            if (pendingAudio.resumable) {
              await window.PHCRecordingUpload.upload(file,pendingAudio,(sent,total) => {
                ui.message('Saving recording · ' + Math.round(sent * 100 / total) + '%',false,'editorMessage');
              });
            } else {
              const payload = new FormData();
              payload.append('cacheControl','0');
              payload.append('',file.slice(0,file.size,mime));
              ui.message('Saving recording… Keep this window open.',false,'editorMessage');
              const response = await fetch(pendingAudio.url,{method:'PUT',headers:{'x-upsert':'false'},
                body:payload,signal:AbortSignal.timeout(180000)});
              if (!response.ok) {
                pendingAudio = undefined;
                throw Error('Recording upload failed.');
              }
            }
          } catch {
            throw Error('Recording upload interrupted. Your audio is still here. Try saving again.');
          }
          pendingAudio.uploaded = true;
        }
        ui.message('Saving consultation…', false, 'editorMessage');
        const result = await ui.api(endpoint, {
          action: 'consultation', visitId: visit.id, version: saved?.version || 0,
          history: historyText, observations: values.observations, follow_up: saved?.follow_up || '',
          prescription: items, follow_up_on: values.follow_up_on || null,
          session: {transcript:preview.value,sources:analysis.selectedSources(),rubrics:savedRubrics(selection.values())},
          recordingId: file ? pendingAudio.id : null,
          storageConsent: true,
          consent: true,
          reviewed: true
        });
        const record = Array.isArray(result.document) ? result.document[0] : result.document;
        if (record?.version) {
          saved = record;
          initialPrescription = JSON.stringify(items);
          if (file) committedAudio = file;
          prescription.setSavedPrescription(record);
          reportAvailability();
        }
        if (printing) {
          if (!record?.reviewed_at || !record.prescription?.length) {
            throw Error('Consultation saved. Reopen the reviewed consultation to print its prescription.');
          }
          await prescription.print(record);
        } else if (items.length) {
          try { await prescription.download(record); }
          catch {
            ui.message('Consultation saved. Use Download saved prescription PDF or Print prescription to get a copy.', true, 'editorMessage');
            return false;
          }
        }
      }, {workspace: true, readOnly:visit.readOnly, beforeClose: () => {
        const edited = historyWithoutEmptyHeadings(history.value) !== historyWithoutEmptyHeadings(saved?.history || '') ||
          observations.value !== (saved?.observations || '') ||
          preview.value !== (saved?.session_details?.transcript || '') ||
          JSON.stringify(savedRubrics(selection.values())) !== JSON.stringify(saved?.session_details?.rubrics || []) ||
          JSON.stringify(analysis.selectedSources()) !== (saved?.session_details?.sources ? JSON.stringify(saved.session_details.sources) : originalSources) ||
          JSON.stringify(prescription.values()) !== initialPrescription ||
          followUpDate.value !== (saved?.follow_up_on || '');
        if (!hasUnsavedAudio() && !edited) return true;
        return window.confirm('Close this visit and discard the unsaved consultation changes?');
      }});
      analysis.restore();
      if (mode === 'manual') history.focus();
      document.getElementById('editor').addEventListener('close', () => {
        analysis.close();
        stopDictation();
        disposeRecording();
      }, {once: true});
    } catch (error) {
      if (request === consultationRequest) ui.message(error.message, true);
    }
  }

  function consultationRecorder(preview, ui, consent) {
    const box = node('section');
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      box.append(node('p', 'Local recording is unavailable in this browser.'));
      return box;
    }
    const voice = recordingTranscription(preview, ui, consent.granted);
    const audio = node('audio');
    audio.controls = true;
    audio.hidden = true;
    const status = node('p');
    status.setAttribute('role', 'status');
    let recorder, stream, url, recording, timer, clock, startedAt, capturedMs = 0;
    box.currentAudio = () => recording;
    box.isCapturing = () => start.disabled || !stop.disabled;
    box.isTranscribing = () => voice.isTranscribing;
    const duration = node('p', 'Recorded time 00:00');
    function updateDuration() {
      const seconds = Math.floor((capturedMs + (startedAt === undefined ? 0 : performance.now() - startedAt)) / 1000);
      duration.textContent = 'Recorded time ' + String(Math.floor(seconds / 60)).padStart(2, '0')
        + ':' + String(seconds % 60).padStart(2, '0');
    }
    function freezeDuration() {
      if (startedAt !== undefined) capturedMs += performance.now() - startedAt;
      startedAt = undefined;
      clearInterval(clock);
      updateDuration();
    }
    let generation = 0;
    function release() {
      generation++;
      voice.abort();
      clearTimeout(timer);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stream?.getTracks().forEach(track => track.stop());
      if (url) URL.revokeObjectURL(url);
      url = null;
      recording = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.hidden = true;
      freezeDuration();
      capturedMs = 0;
      updateDuration();
      pause.disabled = resume.disabled = discard.disabled = stop.disabled = true;
      cancelSaaras.hidden = true;
    }
    disposeRecording = release;
    const stop = action('Stop recording', () => {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    });
    stop.disabled = true;
    const pause = action('Pause recording', () => {
      if (recorder?.state !== 'recording') return;
      voice.stop();
      recorder.pause();
      clearTimeout(timer);
      freezeDuration();
      pause.disabled = true;
      resume.disabled = false;
      status.textContent = 'Recording paused.';
    });
    const resume = action('Resume recording', () => {
      if (recorder?.state !== 'paused') return;
      recorder.resume();
      timer = setTimeout(() => stop.click(), Math.max(0, voice.limit - capturedMs));
      void voice.start(stream.getAudioTracks()[0]);
      startedAt = performance.now();
      clock = setInterval(updateDuration, 1000);
      pause.disabled = false;
      resume.disabled = true;
      status.textContent = 'Recording on this device.';
    });
    const discard = action('Delete recording', () => {
      release();
      status.textContent = 'Recording deleted.';
    });
    pause.disabled = resume.disabled = discard.disabled = true;
    const start = action('Start recording', () => startRecording(false));
    const saaras = action('Start Saaras test recording', () => startRecording(true));
    const saarasNote = node('p', 'Synthetic test audio only. When you stop, PHC sends the clip to Sarvam and shows the transcript here.');
    saarasNote.id = 'phc-saaras-test-info';
    saarasNote.className = 'help';
    saaras.setAttribute('aria-describedby', saarasNote.id);
    const cancelSaaras = action('Cancel Saaras transcription', () => {
      voice.cancelSaaras();
      cancelSaaras.hidden = true;
    });
    voice.setSaarasPending = pending => { cancelSaaras.hidden = !pending; };
    cancelSaaras.hidden = true;
    function lockStart(locked) {
      start.disabled = saaras.disabled = locked;
    }
    async function startRecording(useSaaras) {
      if (!consent.granted()) {
        status.textContent = 'Confirm patient consent before recording.';
        consent.checkbox.focus();
        return;
      }
      if (url) {
        status.textContent = 'A recording is already available. Delete it before starting another. Your transcript will stay in the preview.';
        return;
      }
      release();
      const token = generation;
      lockStart(true);
      try {
        if (useSaaras) {
          status.textContent = 'Checking Saaras setup…';
          const connection = await ui.api(endpoint + '?section=saaras-status').catch(error => ({error: error.message}));
          if (token !== generation) return;
          if (!connection.configured) {
            lockStart(false);
            status.textContent = connection.error || 'Saaras v4 is missing its server API key on this preview.';
            return;
          }
        }
        if (!await voice.prepare({useSaaras}) || token !== generation) {
          if (token === generation) lockStart(false);
          return;
        }
        voice.setSaarasPending(useSaaras);
        const captured = await navigator.mediaDevices.getUserMedia({audio: true});
        if (token !== generation) {
          captured.getTracks().forEach(track => track.stop());
          return;
        }
        stream = captured;
        recorder = new MediaRecorder(stream, {audioBitsPerSecond: 48000});
        const chunks = [];
        recorder.ondataavailable = event => {
          if (token === generation && event.data.size) chunks.push(event.data);
        };
        recorder.onstop = () => {
          if (token !== generation) return;
          voice.stop({finalize: true});
          clearTimeout(timer);
          captured.getTracks().forEach(track => track.stop());
          lockStart(false);
          stop.disabled = pause.disabled = resume.disabled = true;
          freezeDuration();
          if (!chunks.length) {
            cancelSaaras.hidden = true;
            status.textContent = 'No audio was captured.';
            return;
          }
          recording = new Blob(chunks, {type: recorder.mimeType});
          url = URL.createObjectURL(recording);
          void voice.transcribeRecording(recording, {durationMs: capturedMs});
          audio.src = url;
          audio.hidden = false;
          discard.disabled = false;
          status.textContent = 'Recording stopped. Save the consultation to keep the audio.';
        };
        recorder.onerror = () => {
          if (token !== generation) return;
          release();
          lockStart(false);
          stop.disabled = true;
          status.textContent = 'Recording stopped because the microphone became unavailable.';
        };
        recorder.start(1000);
        void voice.start(captured.getAudioTracks()[0]);
        stop.disabled = pause.disabled = false;
        startedAt = performance.now();
        clock = setInterval(updateDuration, 1000);
        timer = setTimeout(() => stop.click(), voice.limit);
        status.textContent = (useSaaras ? 'Recording for Saaras v4. Stop recording to send it. ' : 'Recording on this device. ') +
          'Maximum ' + (voice.limit / 60000) + ' minutes per recording.';
      } catch {
        if (token !== generation) return;
        release();
        lockStart(false);
        status.textContent = 'Could not start recording. Check browser microphone permission.';
      }
    }
    consent.box.addEventListener('change', () => {
      if (consent.granted()) return;
      const hadAudio = start.disabled || Boolean(url);
      release();
      lockStart(false);
      stop.disabled = true;
      if (hadAudio) status.textContent = 'Recording cleared.';
    });
    const controls = node('div');
    controls.className = 'actions';
    controls.append(start, pause, resume, stop, discard);
    const cloud = node('details');
    cloud.append(node('summary', 'Saaras v4 test'), saarasNote, voice.saarasControls, saaras, cancelSaaras);
    box.append(controls, duration, status, audio, voice.box, cloud);
    return box;
  }

  function consultationUpload(preview, ui, consent) {
    const box = node('section');
    const picker = node('input');
    box.currentAudio = () => picker.files[0];
    picker.type = 'file';
    picker.accept = 'audio/*,.m4a,.wav,.webm,.mp3,.ogg,.aac';
    const label = node('label', 'Choose consultation audio');
    label.append(picker);
    const voice = recordingTranscription(preview, ui, consent.granted, true);
    const stopRecorder = stopDictation;
    stopDictation = () => {
      stopRecorder();
      voice.abort();
    };
    let active = false;
    box.isTranscribing = () => active;
    const transcribe = action('Transcribe uploaded audio', async () => {
      const file = picker.files[0];
      if (active) return;
      if (!file) return voice.setStatus('Choose an audio file.');
      if (file.size > 64 * 1024 * 1024) return voice.setStatus('Choose an audio file under 64 MB.');
      if (!consent.granted()) {
        consent.checkbox.focus();
        return voice.setStatus('Confirm patient consent before transcribing uploaded audio.');
      }
      active = transcribe.disabled = true;
      try {
        voice.prepareUpload();
        await voice.transcribeRecording(file, {uploaded: true});
      } finally {
        active = transcribe.disabled = false;
      }
    });
    consent.box.addEventListener('change', () => {
      if (active && !consent.granted()) {
        voice.abort();
        voice.setStatus('Uploaded audio transcription stopped.');
      }
    });
    box.append(label, voice.box, transcribe);
    return box;
  }

  function recordingTranscription(target, ui, allowsTranscription, uploadOnly = false) {
    const box = node('div');
    const status = node('p');
    status.setAttribute('role', 'status');
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    const supported = typeof Speech?.available === 'function' && 'processLocally' in Speech.prototype;
    const language = ui.field('voiceLanguage', uploadOnly ? 'Uploaded audio language' : 'On-device transcription language', 'select', 'hi-IN',
      [['hi-IN', 'Hindi (देवनागरी)'], ['hinglish', 'Hinglish (Roman letters)'], ['en-IN', 'English (India)']]);
    const saarasLanguage = ui.field('saarasLanguage','Saaras spoken language','select','hi-IN',saarasLanguages);
    const saarasOutput = ui.field('saarasOutput','Saaras transcript output','select','transcribe',saarasModes);
    let retryPart, activeTranscriptions = 0;
    async function whileTranscribing(task) {
      activeTranscriptions++;
      try { return await task(); }
      finally {
        activeTranscriptions--;
        if (!activeTranscriptions) target.dispatchEvent(new Event('phc:transcription-settled'));
      }
    }
    const retry = action('Retry Saaras transcription', () => {
      if (retryPart) void whileTranscribing(retryPart);
    });
    retry.hidden = true;
    let useSarvam = false, localApproved = false;
    let saarasSettings;
    const select = language.querySelector('select');
    const localLanguages = {'hi-IN': 'hindi', hinglish: 'hinglish', 'en-IN': 'english'};
    let recognition, worker, fallbackLanguage, finishWorker, generation = 0;
    let approvedLanguage, liveTextReceived = false;
    function appendTranscript(text) {
      target.value = [target.value.trimEnd(), text].filter(Boolean).join('\n');
      target.dispatchEvent(new Event('phc:transcript-update'));
      target.dispatchEvent(new Event('input'));
    }
    const stop = ({finalize = false} = {}) => {
      if (finalize && localApproved && !liveTextReceived) {
        // Chrome can end recognition without an error or any final result.
        fallbackLanguage = localLanguages[approvedLanguage];
        generation++;
        recognition?.abort();
        recognition = null;
        return;
      }
      if (recognition) recognition.stop();
      else generation++;
    };
    const abort = () => {
      generation++;
      retryPart = undefined;
      retry.hidden = true;
      worker?.terminate();
      worker = null;
      finishWorker?.();
      finishWorker = undefined;
      recognition?.abort();
      recognition = null;
    };
    async function prepare({installOnly = false, useSaaras = false} = {}) {
      if (!installOnly) {
        fallbackLanguage = undefined;
        approvedLanguage = select.value;
        liveTextReceived = false;
        useSarvam = useSaaras;
        localApproved = !useSarvam && allowsTranscription();
        if (useSarvam) {
          saarasSettings = {language: saarasLanguage.querySelector('select').value, mode: saarasOutput.querySelector('select').value};
          return true;
        }
      }
      if (!installOnly && !localApproved) return true;
      const useFallback = () => {
        if (!installOnly && localApproved) fallbackLanguage = localLanguages[approvedLanguage];
        status.textContent = 'PHC transcription will run on this device after you stop recording. The first run downloads model files.';
        return true;
      };
      if (!supported || select.value === 'hinglish') return useFallback();
      const options = {langs: [select.value], processLocally: true};
      try {
        let availability = await Speech.available(options);
        if (installOnly && availability === 'downloadable' && typeof Speech.install === 'function') {
          status.textContent = 'Installing the language pack. Recording will start when it is ready.';
          await Speech.install(options);
          availability = await Speech.available(options);
        }
        if (!installOnly && !localApproved) return true;
        const languageName = options.langs[0] === 'hi-IN' ? 'Hindi' : 'English (India)';
        if (availability === 'available') {
          status.textContent = languageName + ' is ready for on-device transcription.';
          return true;
        }
        const messages = {
          downloading: 'The language pack is downloading. Wait and check again.',
          downloadable: 'Chrome offers this language pack, but the download did not finish. Check your connection and try again.',
          unavailable: languageName + ' on-device transcription is unavailable in this Chrome installation.'
        };
        if (!installOnly) return useFallback();
        status.textContent = messages[availability] || 'Chrome returned an unknown language pack status.';
      } catch {
        if (!installOnly) return useFallback();
        status.textContent = 'Could not prepare on-device transcription. Check the language pack and try again.';
      }
      return false;
    }
    async function start(track) {
      if (!localApproved || fallbackLanguage || !supported || recognition || track?.readyState !== 'live') return;
      const token = ++generation;
      const lang = approvedLanguage;
      const recover = () => {
        if (token !== generation) return;
        if (!liveTextReceived) fallbackLanguage = localLanguages[lang];
        status.textContent = liveTextReceived ? 'Live transcription interrupted. Check the recording and captured text.'
          : 'Live transcription is unavailable. PHC will transcribe on this device after recording stops.';
      };
      try {
        const availability = await Speech.available({langs: [lang], processLocally: true});
        if (token !== generation || track.readyState !== 'live') return;
        if (availability !== 'available') {
          recover();
          return;
        }
        recognition = new Speech();
        recognition.processLocally = true;
        recognition.continuous = true;
        recognition.lang = lang;
        if (lang === 'hi-IN' && 'phrases' in recognition && typeof window.SpeechRecognitionPhrase === 'function') {
          try { recognition.phrases = hindiSpeechHints.map(phrase => new window.SpeechRecognitionPhrase(phrase, 2)); }
          catch { /* This browser can still transcribe without phrase hints. */ }
        }
        recognition.onresult = event => {
          if (token !== generation) return;
          const additions = [];
          for (let i = event.resultIndex; i < event.results.length; i++) {
            if (event.results[i].isFinal) additions.push(event.results[i][0].transcript.trim());
          }
          if (additions.length) {
            liveTextReceived = true;
            appendTranscript(additions.join('\n'));
          }
        };
        recognition.onerror = recover;
        recognition.onend = () => {
          if (token === generation) recognition = null;
        };
        recognition.start(track);
        status.textContent = 'Transcribing on this device and filling the history draft as text arrives.';
      } catch {
        if (token !== generation) return;
        recover();
        abort();
      }
    }
    async function transcribeRecording(recording, {uploaded = false, durationMs = 0} = {}) {
      if (useSarvam) {
        const token = generation;
        const settings = saarasSettings;
        status.textContent = 'Preparing audio for Saaras v4…';
        try {
          const bytes = await recording.arrayBuffer();
          const samples = await saarasSamples(bytes).catch(() => null);
          if (token !== generation) return;
          const mime = recording.type.split(';')[0];
          const nativeClip = !samples && durationMs > 0 && durationMs <= 25000 && bytes.byteLength <= 1200000 &&
            ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav'].includes(mime);
          if (!samples && !nativeClip) {
            status.textContent = 'This browser could not prepare the recording. Try a Saaras test clip under 25 seconds.';
            return;
          }
          const ends = [];
          for (let offset = 0; samples && offset < samples.length;) {
            offset = saarasChunkEnd(samples, offset);
            ends.push(offset);
          }
          const count = nativeClip ? 1 : ends.length;
          let receivedText = false, index = 0;
          retryPart = async () => {
            if (token !== generation) return;
            retry.hidden = true;
            try {
              for (; index < count; index++) {
                if (token !== generation) return;
                status.textContent = 'Sending part ' + (index + 1) + ' of ' + count + ' to Sarvam for transcription…';
                const audio = nativeClip ? audioBase64(bytes) : saarasWav(samples.subarray(ends[index - 1] || 0, ends[index]));
                const {text} = await ui.api(endpoint + '?section=transcription', {
                  consent: true, mime: nativeClip ? mime : 'audio/wav', audio, ...settings
                });
                if (token !== generation) return;
                if (text.trim()) {
                  receivedText = true;
                  appendTranscript(text.trim());
                }
              }
              retryPart = undefined;
              controls.setSaarasPending(false);
              status.textContent = receivedText ? 'Saaras transcript ready for review.'
                : 'Saaras found no speech in this recording. Play it back to check the microphone and volume.';
            } catch (error) {
              if (token !== generation) return;
              status.textContent = 'Part ' + (index + 1) + ' of ' + count + ': ' + error.message +
                (receivedText ? ' Earlier text is still in the transcript.' : '');
              retry.hidden = false;
            }
          };
          await retryPart();
        } catch {
          if (token === generation) status.textContent =
            'Could not decode the recording for Saaras. Check playback and try a fresh test clip.';
        } finally {
          if (token === generation) {
            useSarvam = false;
            if (!retryPart) controls.setSaarasPending(false);
          }
        }
        return;
      }
      if (!fallbackLanguage || !localApproved) return;
      const token = generation;
      let context;
      status.textContent = 'Preparing the recording and loading the on-device model…';
      try {
        context = new AudioContext();
        const buffer = await context.decodeAudioData(await recording.arrayBuffer());
        if (uploaded && buffer.duration > 900) {
          status.textContent = 'For on-device transcription, choose audio up to 15 minutes.';
          return;
        }
        const offline = new OfflineAudioContext(1, Math.ceil(buffer.duration * 16000), 16000);
        const source = offline.createBufferSource();
        source.buffer = buffer;
        source.connect(offline.destination);
        source.start();
        const samples = (await offline.startRendering()).getChannelData(0);
        if (token !== generation || !localApproved) return;
        worker = new Worker('/assets/phc-transcription-worker-local.js?v=2', {type: 'module'});
        const fail = reason => {
          if (token !== generation) return;
          worker?.terminate();
          worker = null;
          status.textContent = reason + (uploaded ? ' You can choose another audio file.' : ' The recording is still available for playback.');
          finishWorker?.();
          finishWorker = undefined;
        };
        await new Promise(resolve => {
          finishWorker = resolve;
          worker.onerror = () => fail('Could not start the local transcription engine.');
          worker.onmessage = ({data}) => {
            if (token !== generation) return;
            if (data.processing) {
              status.textContent = 'Transcribing locally…';
              return;
            }
            if (data.failed) return fail(data.failed === 'download' ? 'Could not download or initialize the Hindi speech model.' : 'The local speech model could not process this recording.');
            worker.terminate();
            worker = null;
            if (data.text) {
              appendTranscript(data.text.trim());
            }
            status.textContent = !data.text ? 'No speech recognized.'
              : fallbackLanguage === 'hindi' && !/\p{Script=Devanagari}/u.test(data.text)
                ? 'The Hindi model returned text without Devanagari. Listen to the recording and correct the transcript before saving.'
                : 'Transcript ready. Review it before saving.';
            finishWorker?.();
            finishWorker = undefined;
          };
          worker.postMessage({samples, language: fallbackLanguage}, [samples.buffer]);
        });
      } catch {
        if (token === generation) status.textContent = 'Could not decode or process the recorded audio.';
      } finally {
        if (context) await context.close().catch(() => {});
      }
    }
    if (!uploadOnly) stopDictation = abort;
    box.append(language);
    const saarasControls = node('details');
    saarasControls.append(node('summary', 'Saaras test settings'), saarasLanguage, saarasOutput);
    if (!uploadOnly && supported) {
      if (typeof Speech.install === 'function') {
        const install = action('Install selected language pack for live transcription', async () => {
          install.disabled = true;
          try {
            await prepare({installOnly: true});
          } finally {
            install.disabled = false;
          }
        });
        install.hidden = select.value === 'hinglish';
        select.addEventListener('change', () => { install.hidden = select.value === 'hinglish'; });
        box.append(install);
      }
    } else {
      status.textContent = 'PHC can transcribe the audio on this device after recording stops.';
    }
    box.append(retry, status);
    const controls = {box, saarasControls, prepare, start, stop, abort,
      transcribeRecording: (...args) => whileTranscribing(() => transcribeRecording(...args)),
      setSaarasPending() {},
      setStatus(text) { status.textContent = text; },
      cancelSaaras() {
        useSarvam = false;
        abort();
        status.textContent = 'Saaras transcription cancelled.';
      },
      prepareUpload() {
        abort();
        localApproved = true;
        fallbackLanguage = localLanguages[select.value];
      },
      get isTranscribing() { return activeTranscriptions > 0; }, get limit() { return useSarvam ? 40 * 60 * 1000 : 900000; }};
    return controls;
  }

  async function saarasSamples(bytes) {
    const context = new AudioContext();
    let decoded;
    try {
      decoded = await context.decodeAudioData(bytes.slice(0));
    } finally {
      await context.close().catch(() => {});
    }
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * speechSampleRate), speechSampleRate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return (await offline.startRendering()).getChannelData(0);
  }

  function saarasWav(part) {
    const buffer = new ArrayBuffer(44 + part.length * 2);
    const view = new DataView(buffer);
    for (const [position, tag] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) {
      for (let i = 0; i < tag.length; i++) view.setUint8(position + i, tag.charCodeAt(i));
    }
    for (const [position, value] of [[4, buffer.byteLength - 8], [16, 16], [24, speechSampleRate], [28, speechSampleRate * 2], [40, part.length * 2]]) {
      view.setUint32(position, value, true);
    }
    for (const [position, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(position, value, true);
    part.forEach((value, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, value)) * 32767, true));
    return audioBase64(buffer);
  }

  function audioBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const blocks = [];
    for (let i = 0; i < bytes.length; i += 8192) blocks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    return btoa(blocks.join(''));
  }

  const rubricKey = ({label, source, pageLabel}) => JSON.stringify([label, source, pageLabel]);
  const rubricReviewFields = ({evidence, weight, pinned}) => ({
    ...(evidence ? {evidence} : {}), ...(weight > 1 ? {weight} : {}), ...(pinned ? {pinned:true} : {})
  });
  const savedRubrics = rubrics => Array.from(rubrics, rubric => {
    const {label, source, pageLabel} = rubric;
    return {label, source, pageLabel, ...rubricReviewFields(rubric)};
  });

  function comparisonGrades(rubrics, names) {
    return Array.from(rubrics, rubric => {
      const medicines = sourceMedicineGrades(rubric);
      const grades = names.map(name => {
        const entry = medicines.get(normalize(name).trim());
        if (!entry) return rubric.medicines ? '—' : '?';
        const [value] = entry.grades;
        return entry.grades.size === 1 && [1,2,3,4,5].includes(value) ? String(value) : '?';
      });
      return {rubric, grades};
    });
  }

  function comparisonTable(rubrics, names) {
    const wrapper = node('div');
    wrapper.className = 'phc-medicine-result';
    wrapper.tabIndex = 0;
    wrapper.setAttribute('aria-label','Scrollable repertory comparison');
    const table = node('table');
    table.setAttribute('aria-label','Repertory grade comparison');
    const header = table.createTHead().insertRow();
    for (const label of ['Rubric and source', ...names]) header.append(node('th',label));
    const body = table.createTBody();
    for (const {rubric, grades} of comparisonGrades(rubrics,names)) {
      const row = body.insertRow();
      const heading = node('th');
      heading.scope = 'row';
      heading.append(node('span',rubric.label),node('small',rubric.source + ' · ' + rubric.pageLabel +
        (rubric.weight > 1 ? ' · Weight ×' + rubric.weight : '')));
      row.append(heading,...grades.map(grade => node('td',grade)));
    }
    wrapper.append(table);
    return wrapper;
  }

  function medicineResult(rubrics, compareState) {
    const rows = rankedMedicines(rubrics.values());
    if (!rows.length) return node('p', 'No medicine entries for the selected rubrics.');
    const wrapper = node('div');
    wrapper.className = 'phc-medicine-result';
    const table = node('table');
    table.setAttribute('aria-label', 'Medicine results');
    const heading = table.createTHead().insertRow();
    for (const label of ['Medicine', 'Rubric matches', 'Grade total']) heading.append(node('th', label));
    const body = table.createTBody();
    for (const {name, matched, graded, total} of rows) {
      const row = body.insertRow();
      row.append(node('th', name), node('td', String(matched)), node('td', graded ? String(total) : '—'));
      row.firstChild.scope = 'row';
    }
    wrapper.append(table, node('p', 'Totals use verified grades and your chosen rubric weights. Review the results before using them in a consultation.'));
    const comparison = node('details');
    comparison.open = compareState.open;
    comparison.addEventListener('toggle', () => { compareState.open = comparison.open; });
    comparison.append(node('summary','Compare rubric grades'));
    const products = node('label','Medicines to compare');
    const picker = node('select');
    picker.multiple = true;
    picker.size = Math.min(5,rows.length);
    picker.addEventListener('change',updateComparison);
    const savedNames = compareState.names?.filter(name => rows.some(row => row.name === name));
    for (const [index,{name}] of rows.entries()) {
      const checked = savedNames?.length ? savedNames.includes(name) : index < 6;
      picker.add(new Option(name,name,checked,checked));
    }
    products.append(picker);
    const frame = node('div');
    function updateComparison() {
      const names = [...picker.selectedOptions].map(option => option.value);
      compareState.names = names;
      frame.replaceChildren(names.length ? comparisonTable(rubrics.values(),names.slice(0,12)) :
        node('p','Select medicines to compare.'));
      if (names.length > 12) frame.prepend(node('p','Showing the first 12 selected medicines.'));
    }
    updateComparison();
    comparison.append(products,frame,node('p','Grades in the grid come from the source edition. ? = unverified or unavailable. — = absent.'));
    wrapper.append(comparison);
    return wrapper;
  }

  function rubricSelection(selection, {onChange,reviewEvidence,reviewRecording} = {}) {
    const box = node('section');
    box.className = 'phc-rubric-selection';
    const output = node('div');
    output.hidden = true;
    const list = node('ul');
    list.className = 'phc-rubric-list';
    const status = node('p');
    status.setAttribute('role', 'status');
    const pending = new Set();
    const compareState = {open:false};
    const show = action('Show result', () => {
      output.hidden = false;
      render();
      output.firstChild.focus();
    });
    box.append(show, output, node('h3', 'Selected rubrics'), list, status);
    function render() {
      list.replaceChildren();
      show.disabled = !selection.size;
      show.hidden = !output.hidden;
      if (!selection.size) list.append(node('li', 'No rubrics selected.'));
      for (const [key, rubric] of [...selection].sort((a,b) => Number(Boolean(b[1].pinned)) - Number(Boolean(a[1].pinned)))) {
        const item = node('li');
        item.className = 'phc-review-rubric';
        const remove = action('Remove', () => {
          selection.delete(key);
          render();
          onChange?.();
        });
        remove.setAttribute('aria-label', 'Remove ' + rubric.label);
        const controls = node('div');
        controls.className = 'actions';
        const pin = action(rubric.pinned ? 'Unpin' : 'Pin', () => {
          rubric.pinned = !rubric.pinned;
          render();
          onChange?.();
        });
        pin.setAttribute('aria-label',(rubric.pinned ? 'Unpin ' : 'Pin ') + rubric.label);
        const weight = node('select');
        weight.setAttribute('aria-label','Weight for ' + rubric.label);
        for (const value of [1,2,3]) weight.add(new Option('Weight ×' + value,String(value)));
        weight.value = String(rubric.weight || 1);
        weight.addEventListener('change', () => {
          rubric.weight = Number(weight.value);
          render();
          onChange?.();
        });
        controls.append(pin,weight,remove);
        item.append(node('span', rubric.label), node('small',rubric.source + ' · ' + rubric.pageLabel),controls);
        if (rubric.evidence) {
          const trace = node('details');
          const {excerpt,speaker,group,terms,timing,relief,aggravation} = rubric.evidence;
          trace.append(node('summary','Why this rubric was suggested'),node('blockquote',excerpt));
          trace.append(node('p',[speaker,group,terms,timing,aggravation && 'Worse · ' + aggravation,
            relief && 'Relief · ' + relief].filter(Boolean).join(' · ')));
          if (reviewEvidence) trace.append(action('Open source wording',() => reviewEvidence(rubric.evidence)));
          if (reviewRecording) trace.append(action('Play visit audio',reviewRecording));
          item.append(trace);
        }
        list.append(item);
      }
      if (!output.hidden) {
        const title = node('h3', 'Result');
        title.tabIndex = -1;
        output.replaceChildren(title, medicineResult(selection,compareState));
      }
    }
    async function add(entry, current = () => true) {
      const key = rubricKey(entry);
      if (pending.has(key) || selection.has(key)) return false;
      if (selection.size >= 100) {
        status.textContent = 'Select up to 100 rubrics per case.';
        return false;
      }
      pending.add(key);
      try {
        const rubric = await loadRubric(entry);
        if (!current() || !box.isConnected || selection.size >= 100) return false;
        selection.set(key, {...rubric,...rubricReviewFields(entry)});
        status.textContent = 'Rubric added.';
        render();
        onChange?.();
        return true;
      } catch {
        status.textContent = 'Could not add this rubric. Try again.';
        return false;
      } finally {
        pending.delete(key);
      }
    }
    render();
    return {box, add, render};
  }

  function rubricFinder(library, selection, addRubric, sources) {
    const box = node('details');
    box.className = 'phc-rubric-finder';
    const source = node('select');
    source.setAttribute('aria-label', 'Repertory');
    source.add(new Option('Choose a repertory', ''));
    for (const key of sources) source.add(new Option(sourceNames[key], key));
    const sourceLabel = node('label', 'Repertory');
    sourceLabel.append(source);
    const chapter = node('select');
    chapter.setAttribute('aria-label', 'Chapter');
    const chapterLabel = node('label', 'Chapter');
    chapterLabel.append(chapter);
    const query = node('input');
    query.type = 'search';
    query.setAttribute('aria-label', 'Search rubrics');
    const queryLabel = node('label', 'Search rubrics');
    queryLabel.append(query);
    const status = node('p');
    status.setAttribute('role', 'status');
    const list = node('ul');
    list.className = 'phc-rubric-list';
    let offset = 0, request = 0, timer;
    const previous = action('Previous rubrics', () => { offset -= 40; void search(); });
    const next = action('Next rubrics', () => { offset += 40; void search(); });
    const pager = node('div');
    pager.className = 'actions';
    pager.append(previous, next);
    pager.hidden = true;
    chapter.disabled = query.disabled = true;
    chapter.add(new Option('Choose a chapter', ''));
    async function chapters() {
      const version = ++request;
      const name = source.value;
      clearTimeout(timer);
      offset = 0;
      chapter.disabled = query.disabled = true;
      query.value = '';
      chapter.replaceChildren(new Option('Choose a chapter', ''));
      list.replaceChildren();
      pager.hidden = true;
      status.textContent = name ? 'Loading chapters…' : '';
      if (!name) return;
      try {
        const entries = await library();
        if (name === 'Kent') await openKent().catch(() => {});
        const names = name === 'Kent' && kentCount
          ? (await kentRequest('chapters')).map(({chapter}) => chapter)
          : [...new Set(entries.filter(entry => entry.source === name).map(entry => entry.chapter))];
        if (version !== request) return;
        for (const value of names) chapter.add(new Option(value, value));
        chapter.disabled = !names.length;
        status.textContent = names.length ? '' : 'No searchable chapters for this repertory.';
      } catch {
        if (version === request) status.textContent = 'Could not load chapters. Choose the repertory again to retry.';
      }
    }
    async function search() {
      const version = ++request;
      const name = source.value, chosenChapter = chapter.value;
      const terms = query.value.trim();
      const branch = kentPathQuery(terms);
      list.replaceChildren();
      pager.hidden = true;
      query.disabled = !chosenChapter;
      if (!chosenChapter) return;
      if (branch && normalize(branch.chapter) !== normalize(chosenChapter)) {
        status.textContent = 'Choose the chapter at the start of the rubric path.';
        return;
      }
      const browsing = !terms || Boolean(branch);
      status.textContent = 'Searching rubrics…';
      try {
        const entries = await library();
        let lookup;
        if (browsing) {
          const path = branch?.path || [];
          if (name === 'Kent' && kentCount) {
            const batch = await kentRequest('browse', {chapter: chosenChapter, path, offset});
            lookup = {...batch, matches: batch.matches.map(kentRubric)};
          } else {
            lookup = indexedBranch(entries, name, {chapter: chosenChapter, path}, offset);
          }
        } else {
          const context = repertorySearchQuery(terms);
          if (context.needsReview) {
            if (version === request) status.textContent = 'Enter one clear symptom or a rubric heading.';
            return;
          }
          [lookup] = await historicalMatches(entries, [{
            query: context.query, chapter: chosenChapter,
            broaderTerms: context.chapter === chosenChapter ? context.broaderTerms : undefined
          }], 40, [name]);
        }
        if (version !== request || !box.isConnected) return;
        const {matches, total} = lookup;
        status.textContent = !total ? 'No matching rubrics in this chapter.'
          : browsing ? 'Rubrics ' + (offset + 1) + '–' + (offset + matches.length) + ' of ' + total
            : matches.length < total ? 'Showing ' + matches.length + ' of ' + total + ' matches. Refine your search for more.' : '';
        for (const entry of matches) {
          const item = node('li');
          const add = action(selection.has(rubricKey(entry)) ? 'Added' : 'Add', async () => {
            add.disabled = true;
            await addRubric(entry, () => version === request);
            sync();
          });
          add.setAttribute('aria-label', 'Add ' + entry.label);
          add.disabled = selection.has(rubricKey(entry));
          item.dataset.rubricKey = rubricKey(entry);
          item.append(node('span', entry.label), add);
          list.append(item);
        }
        pager.hidden = !browsing || total <= 40;
        previous.disabled = !offset;
        next.disabled = offset + matches.length >= total;
      } catch {
        if (version === request) status.textContent = 'Could not search rubrics. Try again.';
      }
    }
    function sync() {
      for (const item of list.children) {
        const added = selection.has(item.dataset.rubricKey);
        const button = item.querySelector('button');
        button.disabled = added;
        button.textContent = added ? 'Added' : 'Add';
      }
    }
    source.addEventListener('change', chapters);
    chapter.addEventListener('change', () => {
      clearTimeout(timer);
      query.value = '';
      offset = 0;
      void search();
    });
    query.addEventListener('input', () => {
      request++;
      clearTimeout(timer);
      offset = 0;
      list.replaceChildren();
      pager.hidden = true;
      status.textContent = 'Searching rubrics…';
      timer = setTimeout(search, 160);
    });
    box.append(node('summary', 'Find rubric in repertory'), sourceLabel, chapterLabel, queryLabel, status, list, pager);
    return {box, sync};
  }

  async function restoreRubrics(selection, library) {
    const entries = await library();
    await openKent().catch(() => {});
    await Promise.all([...selection].map(async ([key, saved]) => {
      if (saved.id) return;
      let rubric = entries.find(entry => rubricKey(entry) === key);
      if (!rubric && saved.source === 'Kent' && kentCount) {
        const branch = kentPathQuery(saved.label);
        if (branch) {
          const {matches} = await kentRequest('browse', {...branch, offset:0});
          rubric = matches.map(kentRubric).find(entry => rubricKey(entry) === key);
        }
      }
      if (rubric) {
        const loaded = await loadRubric(rubric);
        if (selection.get(key) === saved) selection.set(key, {...loaded,...rubricReviewFields(saved)});
      }
    }));
  }

  let hindiWorker, hindiOpening, hindiSummary;
  let hindiMessage = 0;
  const hindiPending = new Map();
  function closeHindiOcr() {
    hindiWorker?.terminate();
    hindiWorker = hindiOpening = hindiSummary = undefined;
    for (const {reject} of hindiPending.values()) reject(Error('The Hindi OCR reader was closed.'));
    hindiPending.clear();
  }

  function hindiOcrRequest(action, data = {}) {
    return new Promise((resolve, reject) => {
      const id = ++hindiMessage;
      hindiPending.set(id, {resolve, reject});
      try { hindiWorker.postMessage({action, id, ...data}); }
      catch (error) {
        hindiPending.delete(id);
        reject(error);
      }
    });
  }

  async function openHindiOcr() {
    if (!kentAccount || !window.Worker || !window.indexedDB) return null;
    if (!hindiOpening) {
      const worker = new Worker('/assets/hindi-repertory-worker.js?v=2');
      hindiWorker = worker;
      worker.onmessage = ({data}) => {
        const task = hindiPending.get(data.id);
        if (!task) return;
        hindiPending.delete(data.id);
        if (data.error) task.reject(Error(data.error));
        else task.resolve(data.result);
      };
      worker.onerror = () => { if (worker === hindiWorker) closeHindiOcr(); };
      hindiOpening = hindiOcrRequest('open', {account:kentAccount}).then(result => {
        if (worker === hindiWorker) hindiSummary = result;
      }).catch(error => {
        if (worker === hindiWorker) closeHindiOcr();
        throw error;
      });
    }
    await hindiOpening;
    return hindiSummary;
  }

  async function findHindiOcr(queries, symptom = false) {
    if (!await openHindiOcr()) return [];
    return hindiOcrRequest('search', {queries,symptom});
  }

  function hindiOcrReferences(result) {
    const box = node('details');
    box.append(node('summary', 'Hindi OCR matches'),
      node('p', 'Source wording from OCR. Check the scan before using it as a rubric.'));
    const list = node('ul');
    for (const {text, page} of result.matches) {
      list.append(node('li', 'PDF ' + page + ' · ' + text));
    }
    box.append(list);
    return box;
  }

  function hindiOcrPanel() {
    const panel = node('details');
    panel.className = 'phc-rubric-finder phc-hindi-ocr';
    const status = node('p');
    status.setAttribute('role', 'status');
    const picker = node('input');
    picker.type = 'file';
    picker.accept = '.txt,text/plain';
    const pickLabel = node('label', 'Choose complete Hindi OCR TXT');
    pickLabel.append(picker);
    const query = node('input');
    query.type = 'search';
    query.maxLength = 350;
    const label = node('label', 'Search Hindi OCR');
    label.append(query);
    const result = node('div');
    const read = node('pre');
    read.className = 'phc-hindi-ocr-page';
    read.hidden = true;
    read.setAttribute('aria-label', 'Hindi OCR page text');
    const pageStatus = node('p');
    pageStatus.setAttribute('role', 'status');
    let version = 0;
    let pageRequest = 0;
    function display(summary) {
      query.disabled = !summary;
      status.textContent = summary
        ? summary.pages + ' pages indexed on this device · PDF pages ' + summary.first + '–' + summary.last
        : 'Select the complete TXT once to search all of its pages on this device.';
    }
    async function search() {
      const request = ++version;
      pageRequest++;
      read.hidden = true;
      read.textContent = '';
      pageStatus.textContent = '';
      result.replaceChildren();
      const text = query.value.trim();
      if (!text || query.disabled) return;
      try {
        const [match] = await findHindiOcr([text]);
        if (request !== version || !panel.isConnected || !match) return;
        result.append(node('p', match.total ? 'Showing ' + match.matches.length + ' of ' + match.total + ' passages.'
          : 'No matching OCR text. Try a shorter or differently spelled phrase.'));
        const list = node('ul');
        for (const {page, text:passage} of match.matches) {
          const item = node('li');
          const open = action('Read PDF page ' + page, async () => {
            const ticket = ++pageRequest;
            try {
              const content = await hindiOcrRequest('page', {page});
              if (ticket !== pageRequest || !panel.isConnected) return;
              pageStatus.textContent = 'PDF page ' + page;
              read.textContent = content;
              read.hidden = false;
              read.tabIndex = -1;
              read.focus();
            } catch {
              if (ticket === pageRequest) pageStatus.textContent = 'Could not read PDF page ' + page + '.';
            }
          });
          item.append(node('p', passage), open);
          list.append(item);
        }
        result.append(list);
      } catch {
        if (request === version) result.replaceChildren(node('p', 'Could not search the Hindi OCR.'));
      }
    }
    const find = action('Search Hindi OCR', search);
    query.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void search();
      }
    });
    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      if (!file) return;
      picker.disabled = find.disabled = true;
      status.textContent = 'Indexing the complete file…';
      try {
        await openHindiOcr();
        if (!hindiWorker) throw Error('This browser cannot store the OCR file.');
        const worker = hindiWorker;
        const summary = await hindiOcrRequest('import', {file});
        if (worker !== hindiWorker) return;
        hindiSummary = summary;
        if (!panel.isConnected) return;
        display(summary);
        await search();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        picker.disabled = find.disabled = false;
        picker.value = '';
      }
    });
    panel.addEventListener('toggle', async () => {
      if (!panel.open) return;
      try { display(await openHindiOcr()); }
      catch { status.textContent = 'Could not open the Hindi OCR on this device.'; }
    });
    query.disabled = true;
    panel.append(node('summary', 'Hindi repertory OCR'), status, pickLabel, label, find, result, pageStatus, read);
    return panel;
  }

  async function repertorisation(container, api) {
    const data = await api(endpoint + '?section=library');
    const entries = studyEntries(data);
    const library = () => Promise.resolve(entries);
    const saved = new Map(data.progress.map(item => [item.book_id, item]));
    const selection = new Map(entries.filter(entry => saved.get(entry.id)?.bookmarked).map(entry => [rubricKey(entry), entry]));
    const panel = node('section');
    panel.className = 'card phc-repertorisation';
    const selected = rubricSelection(selection, {onChange: () => finder.sync()});
    const finder = rubricFinder(library, selection, selected.add, orderedRepertories(repertorySources));
    finder.box.open = true;
    const status = node('p');
    status.setAttribute('role', 'status');
    const save = action('Save study list', async () => {
      save.disabled = true;
      const keys = new Set(selection.keys());
      try {
        for (const entry of entries) {
          const prior = saved.get(entry.id);
          const bookmarked = keys.has(rubricKey(entry));
          if (Boolean(prior?.bookmarked) === bookmarked) continue;
          const {progress} = await api(endpoint, {action:'progress', bookId:entry.id, bookmarked, note:prior?.note || ''});
          saved.set(entry.id, progress);
        }
        status.textContent = 'Study list saved.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        save.disabled = false;
      }
    });
    panel.append(finder.box, hindiOcrPanel(), selected.box, save, status);
    container.replaceChildren(panel);
  }

  const medicineNames = new Map(Object.entries({
    "ABADILLA": "SABADILLA",
    "ABINA": "SABINA",
    "ANICULA AQUA": "SANICULA AQUA",
    "ARISTOLOCHIA MILHOMEN": "ARISTOLOCHIA MILHOMENS",
    "BERBERIS VULGARI": "BERBERIS VULGARIS",
    "BLATTA ORIENTALI": "BLATTA ORIENTALIS",
    "BOLETUS LARICI": "BOLETUS LARICIS",
    "EDUM ACRE": "SEDUM ACRE",
    "ENEGA": "SENEGA",
    "ENNA": "SENNA",
    "GRAPHITE": "GRAPHITES",
    "HOMARU": "HOMARUS",
    "LOBELIA PURPURASCEN": "LOBELIA PURPURASCENS",
    "MOSCHU": "MOSCHUS",
    "RICINUS COMMUNI": "RICINUS COMMUNIS",
    "TIGMATA MAYDI": "STIGMATA MAYDIS",
    "UCCINUM": "SUCCINUM",
    "ULPHUR": "SULPHUR",
    "YPHILINUM": "SYPHILINUM"
}));

  async function medicines(container, api) {
    const panel = node('section');
    panel.className = 'card';
    const storageKey = 'phc-boericke-materia-medica';
    const url = endpoint + '?section=medicines';
    const notice = node('p', 'Historical reference only. This is not a treatment guide.');
    const picker = node('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    const importLabel = node('label', 'Import Boericke medicine data');
    importLabel.append(picker);
    const status = node('p');
    status.setAttribute('role', 'status');
    const search = node('input');
    search.type = 'search';
    const searchLabel = node('label', 'Find medicine by name');
    searchLabel.append(search);
    const list = node('ul');
    const detail = node('article');
    detail.className = 'card';
    detail.hidden = true;
    let entries = [];
    function load(raw) {
      const data = JSON.parse(raw);
      const records = data?.medicines;
      if (!Array.isArray(records) || records.length === 0 || records.length > 1500 ||
          records.some(record => typeof record?.name !== 'string' || !record.name.trim() ||
            record.name.length > 150 || !Number.isInteger(record.page) ||
            record.page < 1 || record.page > 595 || typeof record.text !== 'string' ||
            record.text.length > 50000)) throw Error('Choose the Boericke_Medicines.json file.');
      entries = records.map(record => ({...record, name: medicineNames.get(record.name.trim().toUpperCase()) || record.name}))
        .sort((a, b) => a.name.localeCompare(b.name, 'en'));
    }
    function render() {
      const query = normalize(search.value).trim();
      const matching = entries.filter(record => normalize(record.name).includes(query));
      list.replaceChildren();
      status.textContent = entries.length ? matching.length + ' historical entries' : 'Import the medicine data file to open the alphabetical list.';
      for (const record of matching) {
        const item = node('li');
        item.append(action(record.name, () => {
          const title = node('h2', record.name);
          title.tabIndex = -1;
          const close = action('Back to medicine list', () => {
            detail.replaceChildren();
            detail.hidden = true;
            searchLabel.hidden = list.hidden = false;
            search.focus();
          });
          detail.replaceChildren(title, node('p', 'Boericke, ninth edition · PDF page ' + record.page), close);
          for (const entry of medicineSections(record.text)) {
            const section = node('section');
            section.append(node('h3', entry.heading));
            for (const paragraph of entry.text.trim().split(/\n\s*\n/u)) {
              section.append(node('p', paragraph.replace(/\n/u, ' ')));
            }
            detail.append(section);
          }
          searchLabel.hidden = list.hidden = true;
          detail.hidden = false;
          title.focus();
        }));
        list.append(item);
      }
    }
    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      if (!file) return;
      try {
        if (file.size > 1900000) throw Error('The file exceeds the 1.9 MB upload limit.');
        const raw = await file.text();
        const data = JSON.parse(raw);
        await api(url, {medicines: data.medicines});
        load(raw);
        try { localStorage.removeItem(storageKey); } catch {}
        detail.replaceChildren();
        detail.hidden = true;
        searchLabel.hidden = list.hidden = false;
        render();
      } catch (error) {
        status.textContent = error.message;
      }
    });
    search.addEventListener('input', render);
    picker.disabled = true;
    panel.append(notice, importLabel, status, searchLabel, list, detail);
    container.replaceChildren(panel);
    status.textContent = 'Loading your saved medicines…';
    try {
      const result = await api(url);
      if (!panel.isConnected) return;
      if (result.medicines.length) {
        load(JSON.stringify(result));
      } else {
        const sync = action('Save this browser’s imported list to my account', async () => {
          sync.disabled = true;
          try {
            const raw = localStorage.getItem(storageKey);
            if (!raw) throw Error('Import the medicine data file first.');
            await api(url, {medicines: JSON.parse(raw).medicines});
            load(raw);
            localStorage.removeItem(storageKey);
            sync.remove();
            render();
          } catch (error) {
            status.textContent = error.message;
            sync.disabled = false;
          }
        });
        if (localStorage.getItem(storageKey)) importLabel.after(sync);
      }
      render();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      picker.disabled = false;
    }
  }

  window.PHCSmartClinic = {
    consultation, repertorisation, medicines, microphoneSetup,
    close() {
      consultationRequest++;
      stopDictation();
      disposeRecording();
      disposeRecording = () => {};
      stopDictation = () => {};
    },
    clearAccount() {
      closeKent();
      closeHindiOcr();
      kentAccount = undefined;
    },
    init(account) {
      if (account !== kentAccount) {
        closeKent();
        closeHindiOcr();
      }
      kentAccount = account;
      repertorySources = ['Kent', 'Boericke'];
      try {
        const saved = JSON.parse(localStorage.getItem('phc-repertory-sources:' + account));
        if (Array.isArray(saved) && saved.length === 2 && Object.hasOwn(sourceNames, saved[0]) &&
            (saved[1] === '' || Object.hasOwn(sourceNames, saved[1])) && saved[0] !== saved[1]) repertorySources = saved;
      } catch {}
      try { document.documentElement.dataset.theme = localStorage.getItem('phc-theme') || 'light'; } catch {}
      navigator.serviceWorker?.register('/admin-sw.js', {scope: '/admin'}).catch(() => {});
    },
    toggleTheme() {
      const root = document.documentElement;
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('phc-theme', root.dataset.theme); } catch {}
    }
  };
  window.addEventListener('pagehide', () => window.PHCSmartClinic.close());
})();

