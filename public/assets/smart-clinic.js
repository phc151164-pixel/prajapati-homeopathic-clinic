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
  const caseRecordHeadings = ['Chief complaint', 'Duration', 'Patient history', ...classicalHeadings.slice(1),
    'Mental symptoms', 'Physical symptoms', 'Investigations or lab results'];
  const caseReviewPrompt = [
    'Prepare a draft consultation record from the clinician’s notes and the editable transcript.',
    'Keep the original Hindi, Hinglish or English excerpt for each reported symptom. Add concise English search terms on a separate line.',
    'Separate distinct symptoms. Keep reported timing, triggers, relief and accompanying details with the correct symptom. Flag unclear or conflicting wording for review.',
    'Organize explicitly labelled facts under case history, complaints, modalities, mental and physical symptoms, sleep and appetite, investigations, and clinician-entered follow-up. Mark missing information as Not recorded. Keep unlabelled material as source notes.',
    'Search only the available historical repertory. Show the chapter, exact rubric path, edition and page for each match. Ask the clinician to confirm each rubric before including it in a historical comparison.',
    'Use source grades as printed and show unknown grades as unverified. Keep published grades separate by edition.',
    'Record clinician observations and follow-up as entered. Do not infer a diagnosis, recommend treatment, select remedies, or generate prescriptions.'
  ].join('\n\n');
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
      let at = lines.findLastIndex(line => line.startsWith(prefix));
      const existing = new Set(at < 0 ? [] : [lines[at].slice(prefix.length).trim()]);
      while (at >= 0 && at + 1 < lines.length && lines[at + 1].startsWith('  ')) existing.add(lines[++at].trim());
      for (const value of values) {
        if (existing.has(value)) continue;
        const next = [...lines];
        let insertAt = at;
        if (at === -1) {
          next.push(prefix + ' ' + value);
          insertAt = next.length - 1;
        } else if (next[at].trim() === prefix) {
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
    ['fear', /डर|भय|खौफ|ख़ौफ़|\b(?:dar|darr|bhay|khauf|fear\w*|afraid|scared)\b/iu],
    ['anger', /गुस्सा|गुस्स[ेा]|क्रोध|\b(?:guss[ae]|gussa|krodh|angry|anger)\b/iu],
    ['irritability', /चि[ड़ड]चि[ड़ड]|झुंझल|झुँझल|\b(?:chidchid\w*|chidhchid\w*|jhunjhla\w*|irritab\w*|annoyed easily|easily annoyed)\b/iu],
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
    ['Stomach', 'thirstless', /प्यास\s*न(?:हीं|ही)\s*(?:लग|है)|\b(?:pyaa?s (?:nahi|nahin|nhi) lag\w*|no thirst|thirstless)\b/iu],
    ['Sleep', 'sleeplessness', /नींद\s*न(?:हीं|ही)\s*(?:आ|लग)|\b(?:neend (?:nahi|nahin|nhi) aa\w*|(?:cannot|can['’]t) sleep)\b/iu],
    ['Nose', 'smell lost', /(?:गंध|महक)\s*न(?:हीं|ही)\s*(?:आ|महसूस)|\b(?:loss of smell|(?:cannot|can['’]t) smell)\b/iu]
  ];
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
    const hits = chapterVocabulary.filter(([, , pattern]) => pattern.test(remaining) &&
      (pattern !== constipationWording || !absence.some(([, term]) => term === 'constipation')));
    // “Nausea” and “feel like vomiting” can describe the same sensation.
    if (hits.some(([, term]) => term === 'nausea') &&
        /\bfeel like vomiting\b|उल्?टी\s*(?:जैसा|की इच्छा|आने जैसा)/iu.test(remaining)) {
      return [...absence, ...hits.filter(([, term]) => term !== 'vomiting')];
    }
    return [...absence, ...hits];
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
    const mind = mindVocabulary.filter(([, pattern]) => pattern.test(text));
    if (mind.length > 1) return {terms: '', chapter: ''};
    const regionalHits = chapterHits(text).filter(([chapter]) => chapter !== 'Generalities' || !limbs);
    const axilla = regionalHits.some(([chapter, query]) => chapter === 'Chest' && query === 'swelling axillary glands');
    if (axilla && (head || cough || limbs || mind.length || regionalHits.length > 1)) return {terms: '', chapter: ''};
    if (mind.length === 1) {
      if (regionalHits.length || head || cough || limbs) return {terms: '', chapter: ''};
      const [[query]] = mind;
      const qualifiers = mindQualifiers.filter(([, pattern, appliesTo]) =>
        appliesTo.includes(query) && pattern.test(text)).map(([term]) => term);
      if (query === 'fear' && /अकेल[ेी]\s*रहने\s*से|\b(?:akel[ei] rehne se|fear of being alone|afraid of being alone)\b/iu.test(text)) {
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
      return {terms: ['cough', ...qualifiers].join(' '), chapter: 'Cough',
        ...(qualifiers.length > 1 ? {broaderTerms: ['cough', qualifiers[0]].join(' ')} : {})};
    }
    if (regionalHits.length === 1) {
      const [[chapter, query]] = regionalHits;
      if (query === 'cracks bloody') return {terms: query, chapter, relatedOnly: true};
      if (query === 'swelling axillary glands') return {terms: query, chapter, relatedOnly: true};
      if (['hiccough', 'eructations'].includes(query) && /रात|\b(?:raat|night)\b/iu.test(text)) {
        return {terms: query + ' night', chapter, broaderTerms: query};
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

  function historicalGradeTotals(rubrics) {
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
          row.total += grade;
        }
      }
    }
    return [...documents.values()].map(({source, edition, rubrics, rows}) => ({
      source, edition, selected: rubrics.size,
      rows: [...rows.values()].sort((a, b) => b.matched - a.matched || b.total - a.total || a.name.localeCompare(b.name))
    }));
  }

  function highestGradeMedicines(rubrics) {
    const leaders = new Map();
    for (const {rows} of historicalGradeTotals(rubrics)) {
      const highest = Math.max(0, ...rows.map(row => row.total));
      if (!highest) continue;
      for (const {name, total} of rows) {
        if (total === highest) leaders.set(normalize(name).trim(), name);
      }
    }
    return [...leaders.values()].sort((a, b) => a.localeCompare(b, 'en'));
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

  if (typeof module !== 'undefined') {
    module.exports = {draftChart, transcriptDraft, englishSearchTerms, transcriptExcerpts, rubricSearchContext,
      medicineSections, historicalGradeTotals, highestGradeMedicines, caseRecordSections, saarasChunkEnd, repertorySearchQuery,
      translationParts, kentPathQuery, reportedHistoryDraft, mergeReportedHistory, scanTextMatches, scanRubricRecord, indexedBranch};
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
  let kentFromAccount = false;
  let kentMessage = 0;
  const kentPending = new Map();
  const kentDetails = new Map();
  function closeKent() {
    kentWorker?.terminate();
    kentWorker = kentReady = undefined;
    kentCount = 0;
    kentFromAccount = false;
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
    const worker = new Worker('/assets/kent-index-worker.js?v=8');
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
    kentReady = kentRequest('open', {account: kentAccount}).then(({count, accountIndex}) => {
      if (worker === kentWorker) {
        kentCount = count;
        kentFromAccount = accountIndex;
      }
    }).catch(error => {
      if (worker === kentWorker) closeKent();
      throw error;
    });
    return kentReady;
  }

  function kentImport(onChange) {
    const box = node('details');
    const picker = node('input');
    picker.type = 'file';
    picker.accept = '.gz,application/gzip';
    const label = node('label', 'Choose reconciled Kent JSONL.GZ');
    label.append(picker);
    const status = node('p');
    status.setAttribute('role', 'status');
    const showCount = () => {
      const source = kentFromAccount ? ' available from your PHC account.' : ' available on this browser.';
      status.textContent = kentCount ? kentCount.toLocaleString('en-IN') + ' Kent rubrics' + source
        : 'Import the reconciled Kent index to search the complete set.';
      label.hidden = kentFromAccount;
    };
    status.textContent = 'Checking your PHC account for the Kent index…';
    void openKent().then(() => {
      if (kentWorker) showCount();
      else {
        picker.disabled = true;
        status.textContent = 'Private Kent import is unavailable in this browser.';
      }
    }).catch(error => { status.textContent = error.message; });
    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      if (!file || kentFromAccount) return;
      picker.disabled = true;
      status.textContent = 'Checking the Kent index…';
      try {
        await openKent().catch(() => {});
        const {count} = await kentRequest('import', {file});
        kentCount = count;
        kentDetails.clear();
        showCount();
        onChange();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        picker.disabled = false;
        picker.value = '';
      }
    });
    box.append(node('summary', 'Private Kent index'), status,
      node('p', 'An index saved to your PHC account loads on each supported browser after sign-in.'), label);
    return box;
  }

  const sourceNames = {
    Kent: 'J. T. Kent', Boericke: 'O. E. Boericke', 'Bönninghausen': 'Bönninghausen',
    Boger: 'C. M. Boger', Gentry: 'W. D. Gentry', Knerr: 'C. B. Knerr'
  };
  const allRepertories = Object.keys(sourceNames);
  const orderedRepertories = (preferred = []) => [...new Set([...preferred.filter(Boolean), ...allRepertories])];
  const fullKentChapters = new Set(['Mind', 'Cough', 'Extremities', 'Abdomen', 'Rectum', 'Stool']);
  function kentIndexHint(chapter, sources) {
    return sources?.includes('Kent') === false
      ? 'Select Kent in Repertory sources on the Overview to search ' + chapter + '.'
      : 'Import the full Private Kent index on this browser to search ' + chapter + '.';
  }
  let repertorySources = ['Kent', 'Boericke'];
  function sourcePreferences() {
    const box = node('section');
    box.className = 'phc-case-sources';
    box.append(node('h3', 'Repertory sources'), node('p', 'The primary and secondary sources appear first when searching all six.'));
    const choices = ['Primary repertory', 'Secondary repertory'].map((text, index) => {
      const label = node('label', text);
      const select = node('select');
      if (index) select.add(new Option('None', ''));
      for (const [key, name] of Object.entries(sourceNames)) select.add(new Option(name, key));
      select.value = repertorySources[index];
      select.addEventListener('change', () => {
        const updated = [...repertorySources];
        updated[index] = select.value;
        if (updated[0] === updated[1]) {
          if (index === 0) updated[1] = '';
          else updated[0] = allRepertories.find(source => source !== select.value);
        }
        repertorySources = updated;
        for (const [i, control] of choices.entries()) control.value = updated[i];
        try { localStorage.setItem('phc-repertory-sources:' + kentAccount, JSON.stringify(updated)); } catch {}
      });
      label.append(select);
      box.append(label);
      return select;
    });
    return box;
  }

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
    return queries.map(({query, chapter}, index) => {
      const terms = normalize(query).trim().split(/\s+/u);
      const fallback = query.trim() ? usable.filter(entry =>
        (!chapter || [entry.chapter, entry.lookupChapter].filter(Boolean).some(name => normalize(name) === normalize(chapter))) &&
          terms.every(term => matchesRubricTerm(entry.words, term, chapter))) : [];
      const exact = privateMatches[index * 2];
      const broader = !exact?.total && !fallback.length && Boolean(privateMatches[index * 2 + 1]?.total);
      const local = broader ? privateMatches[index * 2 + 1] : exact;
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

  function historicalComparison(rubrics) {
    const box = node('details');
    box.className = 'phc-rubric-comparison';
    box.append(node('summary', 'Compare historical grades'));
    const medicines = new Map();
    const entries = Array.from(rubrics, rubric => {
      const grades = sourceMedicineGrades(rubric);
      for (const [key, {name}] of grades) {
        if (!medicines.has(key)) medicines.set(key, name);
      }
      return {rubric, grades};
    });
    if (!medicines.size) {
      box.append(node('p', 'No historical medicine entries for the confirmed rubrics.'));
      return box;
    }
    const choices = Array.from(medicines).sort((a, b) => a[1].localeCompare(b[1]));
    const controls = node('div');
    controls.className = 'form-grid';
    const selectors = ['First medicine', 'Second medicine'].map(text => {
      const label = node('label', text);
      const select = node('select');
      select.setAttribute('aria-label', text);
      select.add(new Option('Choose a medicine', ''));
      for (const [key, name] of choices) select.add(new Option(name, key));
      label.append(select);
      controls.append(label);
      return select;
    });
    const out = node('div');
    function render() {
      out.replaceChildren();
      const chosen = [...new Set(selectors.map(select => select.value).filter(Boolean))];
      if (!chosen.length) return;
      const table = node('table');
      table.className = 'kent-study-table';
      table.setAttribute('aria-label', 'Historical grade comparison');
      const heading = table.createTHead().insertRow();
      for (const label of ['Confirmed rubric and source', ...chosen.map(key => medicines.get(key))]) {
        heading.append(node('th', label));
      }
      const body = table.createTBody();
      for (const {rubric, grades} of entries) {
        const row = body.insertRow();
        row.insertCell().textContent = rubric.label + ' · ' + rubric.edition + ' · ' + rubric.pageLabel;
        for (const key of chosen) {
          const source = grades.get(key)?.grades;
          const grade = source?.values().next().value;
          row.insertCell().textContent = !source ? 'Not listed'
            : source.size === 1 && [1, 2, 3].includes(grade) ? String(grade) : 'Unverified';
        }
      }
      out.append(table);
    }
    for (const select of selectors) select.addEventListener('change', render);
    box.append(controls, out);
    return box;
  }

  function crossSourceMedicineChart(editions) {
    const box = node('details');
    box.open = true;
    box.append(node('summary', 'Compare medicines across repertories'),
      node('p', 'Each column shows the matched rubrics and grade total for that edition.'));
    const table = node('table');
    table.className = 'kent-study-table';
    table.setAttribute('aria-label', 'Historical medicines by repertory');
    const heading = table.createTHead().insertRow();
    heading.append(node('th', 'Historical medicine'));
    const medicines = new Map();
    for (const [i, edition] of editions.entries()) {
      heading.append(node('th', edition.edition));
      for (const row of edition.rows) {
        const key = normalize(row.name).trim();
        if (!medicines.has(key)) medicines.set(key, {name: row.name, columns: new Map()});
        medicines.get(key).columns.set(i, row);
      }
    }
    const body = table.createTBody();
    for (const {name, columns} of [...medicines.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      const row = body.insertRow();
      row.append(node('th', name));
      for (const [i, edition] of editions.entries()) {
        const match = columns.get(i);
        row.insertCell().textContent = match
          ? match.matched + ' / ' + edition.selected + ' · ' + (match.graded ? 'grade total ' + match.total : 'grade unverified')
          : '—';
      }
    }
    if (medicines.size) box.append(table);
    else box.append(node('p', 'The selected rubrics have no transcribed medicine entries.'));
    return box;
  }

  function sourceExcerpt(lines, expanded = false) {
    const box = node('details');
    box.open = expanded;
    box.append(node('summary', 'Show PDF source excerpt'));
    for (const line of lines) {
      const passage = node('p');
      passage.className = 'kent-source-excerpt';
      passage.append(node('small', 'PDF page ' + line.pdfPage), node('br'));
      for (const span of line.spans) {
        const run = node(span.bold ? 'strong' : 'span');
        const color = span.displayColor || span.color;
        if (/^#[a-f0-9]{6}$/i.test(color)) run.style.color = color;
        run.append(span.italic ? node('em', span.text) : document.createTextNode(span.text));
        passage.append(run);
      }
      box.append(passage);
    }
    return box;
  }

  function historicalMedicineReference(medicines, pageUrl) {
    if (!medicines?.length) return node('p', 'Medicine entries have not been verified for this rubric.');
    const details = node('details');
    details.append(node('summary', 'Historical medicine entries'));
    const list = node('ul');
    for (const {name, abbreviation, grade, type} of medicines) {
      list.append(node('li', name + (abbreviation ? ' (' + abbreviation + ')' : '') + ' · ' +
        (grade == null ? 'Grade unverified' : 'Grade ' + grade + ' (' + type + ')')));
    }
    details.append(list);
    if (pageUrl) {
      const link = node('a', 'View source scan');
      link.href = pageUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      details.append(link);
    }
    return details;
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

  function consultationConsent(documentationSaved) {
    const box = node('fieldset');
    box.className = 'phc-consultation-consent';
    box.append(node('legend', 'Patient consent for this consultation'));
    const options = node('div');
    box.append(options);
    for (const [value, label] of [
      ['record-transcribe', 'Case notes + recording or audio upload + on-device transcription + private visit storage'],
      ['record', 'Case notes + recording only'],
      ['upload', 'Case notes + on-device transcription of uploaded audio'],
      ['notes', 'Case notes only']
    ]) {
      const radio = node('input');
      radio.type = 'radio';
      radio.name = 'consent';
      radio.value = value;
      radio.required = true;
      radio.checked = value === 'notes' && documentationSaved;
      const option = node('label');
      option.append(radio, node('span', label));
      options.append(option);
    }
    const scope = () => box.querySelector('input:checked')?.value;
    const fullAudioConsent = () => scope() === 'record-transcribe';
    return {box, allowsRecording: () => ['record', 'record-transcribe'].includes(scope()),
      allowsTranscription: fullAudioConsent, allowsStorage: fullAudioConsent,
      allowsUpload: () => scope() === 'upload' || fullAudioConsent()};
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
    const pick = action('Add selected medicine', () => {
      const category = categoryPicker.value;
      const name = activePicker()?.value;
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
      biochemic.hidden = active !== biochemic;
      tinctures.hidden = tinctureSearch.hidden = tinctureStatus.hidden = active !== tinctures;
      pick.textContent = active === choices ? 'Add selected medicine' : 'Add product';
      pick.disabled = Boolean(active && !active.value) || controls.size >= 12;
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
      const names = highestGradeMedicines(rubrics);
      choices.replaceChildren(new Option('Select medicine', ''),
        ...names.map(name => new Option(name, name)), new Option('Other medicine', otherMedicine));
      choices.value = names.includes(previous) || previous === otherMedicine ? previous : '';
      status.textContent = names.length
        ? 'Highest verified grade totals by repertory edition. For historical reference.'
        : 'Confirm rubrics with verified grades to see chart entries, or choose Other medicine.';
      syncButtons();
    }
    categoryPicker.addEventListener('change', () => {
      syncButtons();
      if (activePicker() === tinctures) void loadTinctures();
    });
    choices.addEventListener('change', syncButtons);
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
    for (const entry of saved?.prescription || []) addRow(entry);
    updateChoices();
    panel.append(node('summary', 'Prescription and follow-up'), categoryField, choices, biochemic,
      tinctureSearch, tinctures, tinctureStatus,
      pick, status, potencies, biochemicPotencies, rows, date);

    const printButton = action('Print prescription', () => ui.submitEditor(printButton));
    panel.append(printButton);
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
        header.append(node('th', label));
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
    return {panel, print, printButton, updateChoices, values: () => Array.from(controls.values(), ({
      category, nameInput, strengthInput, daysInput, timing, quantity
    }) => ({
      name: nameInput.value.trim(), potency: category === 'mother-tincture' ? '' : strengthInput.value.trim(),
      days: daysInput.valueAsNumber, directions: timing.value(),
      ...(category === 'medicine' ? {} : {category}),
      ...quantity.values()
    }))};
  }

  function savedConsultationSummary(saved, ui, previous = false) {
    const box = node('section');
    if (previous) {
      const {history, observations, follow_up: notes, follow_up_on: next, prescription = []} = saved;
      box.append(node('h4', 'Previous visit · ' + saved.visit_date));
      for (const [label, value] of [['Symptoms and history', history], ['Clinician observations', observations],
        ['Follow-up date', next], ['Follow-up notes', notes]]) {
        if (value) box.append(node('h4', label), node('p', value));
      }
      if (prescription.length) {
        const list = node('ul');
        for (const entry of prescription) {
          const {name, potency, days, directions, category} = entry;
          const type = category !== 'medicine' && prescriptionCategories.get(category);
          list.append(node('li', [name, potency, quantityText(prescriptionQuantity(entry)), days + ' days', directions, type]
            .filter(Boolean).join(' · ')));
        }
        box.append(node('h4', 'Previous prescription'), list);
      }
      if (saved.session_details?.transcript) {
        const text = node('details');
        text.append(node('summary', 'Previous transcript'), node('pre', saved.session_details.transcript));
        box.append(text);
      }
    }
    if (saved.session_details?.rubrics?.length) {
      const list = node('ul');
      for (const {label, source, pageLabel} of saved.session_details.rubrics) {
        list.append(node('li', [label, source, pageLabel].join(' · ')));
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
      const play = action('Play saved recording ' + (i + 1), async () => {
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
      });
      box.append(play, audio, status);
    }
    return box;
  }

  async function consultation(visit, ui, mode) {
    const sources = orderedRepertories(repertorySources);
    const request = ++consultationRequest;
    try {
      let {document: saved} = await ui.api(endpoint + '?section=consultation&visitId=' + visit.id);
      if (request !== consultationRequest) return;
      const consent = consultationConsent(Boolean(saved));
      const prescription = prescriptionEditor(saved, visit, ui);
      const fields = [
        ui.field('history', 'Patient-reported history', 'textarea', saved?.history),
        ui.field('observations', 'Clinician observations', 'textarea', saved?.observations),
        ui.field('follow_up', 'Clinician follow-up plan', 'textarea', saved?.follow_up),
        ui.field('reviewed', 'Review status', 'select', 'no', [
          ['no', 'Save as draft'], ['yes', 'I am a qualified clinician and reviewed this version']
        ])
      ];
      for (const label of fields.slice(0, 3)) label.querySelector('textarea').maxLength = 3000;
      const detail = ui.el('p', saved?.reviewed_at ?
        'Last saved version reviewed on ' + new Date(saved.reviewed_at).toLocaleString('en-IN') :
        'Drafts require review by a qualified clinician.');
      const history = fields[0].querySelector('textarea');
      let historyBase = history.value;
      let lastHistoryDraft = history.value;
      let appliedHistory = false, historyEdited = false;
      const historyStatus = node('p');
      historyStatus.setAttribute('role', 'status');
      const transcript = ui.field('transcriptPreview', 'Editable transcript preview', 'textarea', saved?.session_details?.transcript || '');
      const preview = transcript.querySelector('textarea');
      preview.removeAttribute('name');
      preview.maxLength = 75000;
      function applyReportedHistory(manual = false) {
        const sections = reportedHistoryDraft(preview.value);
        if (!sections.length) return false;
        if (!appliedHistory) historyBase = history.value;
        else if (history.value !== lastHistoryDraft) historyEdited = true;
        if (historyEdited && !manual) {
          historyStatus.textContent = 'Your edits are kept. Use Create draft from transcript to add newly captured details.';
          return false;
        }
        if (manual && historyEdited) historyBase = history.value;
        const result = mergeReportedHistory(historyBase, sections, history.maxLength);
        if (history.value !== result.text) fields[3].querySelector('select').value = 'no';
        history.value = lastHistoryDraft = result.text;
        appliedHistory = true;
        historyEdited = false;
        historyStatus.textContent = result.truncated
          ? 'History field is full. Remaining details are available in the transcript.'
          : 'History draft updated from the transcript. Check the speaker and wording before saving.';
        return true;
      }
      preview.addEventListener('phc:transcript-update', () => applyReportedHistory());
      const englishTranscript = ui.field('englishTranscript', 'Full English translation', 'textarea', '');
      const englishPreview = englishTranscript.querySelector('textarea');
      englishPreview.removeAttribute('name');
      englishPreview.readOnly = true;
      englishPreview.lang = 'en';
      const translationStatus = node('p');
      translationStatus.setAttribute('role', 'status');
      const translation = node('details');
      let translationTask, translatedText = '';
      const translatedExcerpts = new Map();
      function resetTranslation() {
        translationTask?.abort();
        translationTask = undefined;
        translatedText = '';
        translatedExcerpts.clear();
        englishPreview.value = '';
        translationStatus.textContent = '';
      }
      async function translateTranscript(interactive = false) {
        const text = reviewText();
        if (!text || text === translatedText || translationTask) return;
        translation.open = true;
        const parts = translationParts(text);
        const hindi = parts.map(part => /\p{Script=Devanagari}/u.test(part));
        if (!hindi.includes(true)) {
          englishPreview.value = text;
          translationStatus.textContent = 'For Hindi written in Roman letters, use the Saaras English translation setting or record in Hindi (देवनागरी).';
          return;
        }
        if (!window.Translator?.create) {
          translationStatus.textContent = 'On-device Hindi translation is unavailable on this browser. Saaras test settings offer English translation for synthetic audio.';
          return;
        }
        const options = {sourceLanguage: 'hi', targetLanguage: 'en'};
        const task = new AbortController();
        translationTask = task;
        const {signal} = task;
        let translator;
        try {
          translationStatus.textContent = 'Checking the Hindi-to-English language pack…';
          const availability = await window.Translator.availability(options);
          if (signal.aborted) return;
          if (availability === 'unavailable') {
            translationStatus.textContent = 'This browser does not support the Hindi-to-English language pack.';
            return;
          }
          if (availability !== 'available' && !interactive) {
            translationStatus.textContent = 'Select Translate full transcript to English once to prepare the language pack.';
            return;
          }
          translator = await window.Translator.create({...options, signal, monitor(monitor) {
            monitor.addEventListener('downloadprogress', event => {
              if (!signal.aborted) translationStatus.textContent = 'Downloading the language pack: ' + Math.round(event.loaded * 100) + '%.';
            });
          }});
          const output = [];
          for (const [i, source] of parts.entries()) {
            if (signal.aborted) return;
            if (hindi[i]) {
              translationStatus.textContent = 'Translating part ' + (i + 1) + ' of ' + parts.length + '…';
            }
            output.push(hindi[i] ? (await translator.translate(source, {signal})).trim() : source);
          }
          if (signal.aborted || text !== reviewText()) return;
          for (const [i, source] of parts.entries()) {
            const excerpts = transcriptExcerpts(source);
            if (hindi[i] && output[i] && excerpts.length === 1) translatedExcerpts.set(excerpts[0], output[i]);
          }
          englishPreview.value = output.map((part, i) => part || '[Translation missing] ' + parts[i]).join('\n');
          translatedText = text;
          translationStatus.textContent = 'English draft ready. Check it against the original wording.';
          refreshLiveChart();
        } catch {
          if (!signal.aborted) translationStatus.textContent = 'Could not complete on-device translation. The original text is available. Try again.';
        } finally {
          translator?.destroy();
          if (translationTask === task) translationTask = undefined;
        }
      }
      translation.append(node('summary', 'English translation'), action('Translate full transcript to English', () => void translateTranscript(true)),
        englishTranscript, translationStatus);
      const liveChart = node('div');
      liveChart.setAttribute('aria-label', 'Live historical study chart');
      const liveStatus = node('p');
      liveStatus.setAttribute('role', 'status');
      const selection = new Map();
      const skippedDrafts = new Set();
      let draftChecks = [];
      let draftVersion = 0;
      let confirmingDrafts = false;
      const confirmDrafts = action('Confirm checked rubrics', async () => {
        const version = draftVersion;
        const entries = draftChecks.filter(({check, rubric}) => check.checked && !selection.has(rubric.id))
          .map(({rubric}) => rubric);
        if (confirmingDrafts || version !== chartVersion || !entries.length) return;
        confirmingDrafts = true;
        syncDraftControls();
        try {
          const panel = await showStudy();
          await panel?.addBatch(entries, () => version === chartVersion && preview.isConnected);
        } catch (error) {
          studyStatus.textContent = error.message;
        } finally {
          confirmingDrafts = false;
          syncDraftControls();
        }
      });
      function syncDraftControls() {
        confirmDrafts.hidden = !draftChecks.length;
        confirmDrafts.disabled = confirmingDrafts || chartVersion !== draftVersion ||
          !draftChecks.some(({check, rubric}) => check.checked && !selection.has(rubric.id));
        for (const {check, rubric} of draftChecks) check.disabled = confirmingDrafts || selection.has(rubric.id);
      }
      confirmDrafts.hidden = true;
      const moreSymptoms = action('Show earlier excerpts', () => {
        excerptLimit += 30;
        refreshLiveChart();
      });
      moreSymptoms.hidden = true;
      let excerptLimit = 30;
      let liveIndex;
      let chartVersion = 0;
      let liveTimer;
      let includeHistory = mode === 'manual';
      const reviewText = () => [preview.value.trim(), includeHistory ? history.value.trim() : '']
        .filter(Boolean).join('\n');
      let studyPanel, studyLoading;
      const study = node('div');
      const studyStatus = node('p');
      studyStatus.setAttribute('role', 'status');
      async function library() {
        liveIndex ||= ui.api(endpoint + '?section=library').catch(error => {
          liveIndex = undefined;
          throw error;
        });
        return liveIndex;
      }
      async function showStudy() {
        if (studyPanel) {
          studyPanel.refreshTranscript();
          return studyPanel;
        }
        studyLoading ||= (async () => {
          const data = await library();
          if (!preview.isConnected) return;
          studyPanel = await repertorisation(study, ui.api, reviewText, {data, selection, sources, onSelection: () => {
            prescription.updateChoices(selection.values());
            for (const control of liveChart.querySelectorAll('button[data-rubric]')) {
              const chosen = selection.has(control.dataset.rubric);
              control.disabled = chosen;
              control.textContent = chosen ? 'Rubric selected' : 'Use rubric';
            }
            syncDraftControls();
          }});
          return studyPanel;
        })().finally(() => { studyLoading = undefined; });
        return studyLoading;
      }
      async function updateLiveChart() {
        const version = ++chartVersion;
        const text = reviewText();
        liveChart.replaceChildren();
        draftChecks = [];
        syncDraftControls();
        liveStatus.textContent = '';
        moreSymptoms.hidden = true;
        if (!text) return;
        const allExcerpts = transcriptExcerpts(text);
        const excerpts = allExcerpts.slice(-excerptLimit).flatMap(excerpt => {
          const original = rubricSearchContext(excerpt);
          const english = translatedExcerpts.get(excerpt);
          if (original.terms || !english || uncertain.test(excerpt) || emotionQuestion.test(excerpt.trim()) ||
              unresolvedNegation(normalizePhrase(excerpt))) {
            return {excerpt, ...original};
          }
          const translated = transcriptExcerpts(english).map(rubricSearchContext).filter(context => context.chapter);
          return translated.length ? translated.map(context => ({excerpt, ...context, relatedOnly: true})) : {excerpt, ...original};
        });
        liveStatus.textContent = 'Finding historical rubric matches…';
        try {
          const entries = studyEntries(await library());
          const matches = [];
          for (let offset = 0; offset < excerpts.length; offset += 30) {
            if (version !== chartVersion || !preview.isConnected) return;
            const batch = excerpts.slice(offset, offset + 30).map(({terms, chapter, broaderTerms}) => ({
              query: terms, chapter, broaderTerms
            }));
            matches.push(...await historicalMatches(entries, batch, 12, sources, true));
          }
          if (version !== chartVersion || !preview.isConnected) return;
          const table = node('table');
          table.className = 'kent-study-table';
          const header = table.createTHead().insertRow();
          for (const heading of ['Spoken excerpt', 'English symptom terms', 'Historical rubric candidates']) {
            header.append(node('th', heading));
          }
          const body = table.createTBody();
          for (const [i, {excerpt, terms, chapter, relatedOnly}] of excerpts.entries()) {
            const row = body.insertRow();
            row.insertCell().textContent = excerpt;
            const symptom = row.insertCell();
            symptom.append(node('span', terms === 'diarrh' ? 'diarrhoea' : terms || 'English terms need review'));
            if (chapter) symptom.append(node('br'), node('small', chapter));
            const candidates = node('ul');
            const {matches: rubrics, total, broader, fullKent, draftRubric} = matches[i];
            if (broader) candidates.append(node('li', 'Broader source rubrics. Check the missing qualifier.'));
            if (relatedOnly && rubrics.length) candidates.append(node('li', 'Related historical wording. Check the original symptom before using a rubric.'));
            for (const rubric of rubrics) {
              const item = node('li');
              item.append(action(rubric.label + ' · ' + rubric.source + ' · ' + rubric.pageLabel, async () => {
                try {
                  const panel = await showStudy();
                  await panel?.review(excerpt, terms, rubric.id);
                } catch (error) {
                  studyStatus.textContent = error.message;
                }
              }));
              const confirm = action('Use rubric', async () => {
                if (version !== chartVersion || selection.has(rubric.id)) return;
                confirm.disabled = true;
                try {
                  const panel = await showStudy();
                  const added = await panel?.add(rubric, () => version === chartVersion && preview.isConnected);
                  if (added) confirm.textContent = 'Rubric selected';
                  else confirm.disabled = false;
                } catch (error) {
                  studyStatus.textContent = error.message;
                  confirm.disabled = false;
                }
              });
              if (selection.has(rubric.id)) {
                confirm.disabled = true;
                confirm.textContent = 'Rubric selected';
              }
              if (!relatedOnly && rubric.id === draftRubric?.id) {
                const key = excerpt + '\n' + rubric.id;
                const draft = node('label');
                draft.className = 'checkbox';
                const check = node('input');
                check.type = 'checkbox';
                check.checked = !skippedDrafts.has(key);
                check.setAttribute('aria-label', 'Draft match: ' + rubric.label);
                check.addEventListener('change', () => {
                  if (check.checked) skippedDrafts.delete(key);
                  else skippedDrafts.add(key);
                  syncDraftControls();
                });
                draft.append(check, node('span', 'Exact source match · draft'));
                item.prepend(draft);
                draftChecks.push({check, rubric});
              }
              confirm.dataset.rubric = rubric.id;
              confirm.setAttribute('aria-label', 'Use rubric: ' + rubric.label + ' (' + rubric.source + ')');
              item.append(confirm);
              candidates.append(item);
            }
            if (!rubrics.length) {
              const note = !terms ? needsColdClarification(excerpt)
                ? 'Clarify whether this means nasal cold symptoms or feeling cold.'
                : 'Review the wording or use the chapter browser to find a rubric.'
                : !fullKent && fullKentChapters.has(chapter)
                  ? kentIndexHint(chapter, sources)
                  : 'No matching source rubric. Review the excerpt or revise the search terms.';
              candidates.append(node('li', note));
            }
            if (total > rubrics.length) candidates.append(node('li', 'Showing ' + rubrics.length + ' of ' + total + ' matches.'));
            if (terms) {
              const original = node('li');
              original.append(action('Search source scans', async () => {
                try {
                  const panel = await showStudy();
                  panel?.searchSources(terms);
                } catch (error) {
                  studyStatus.textContent = error.message;
                }
              }));
              candidates.append(original);
            }
            row.insertCell().append(candidates);
          }
          liveChart.append(table);
          draftVersion = version;
          syncDraftControls();
          const matched = matches.filter(result => result.total > 0).length;
          const reviewedCount = Math.min(allExcerpts.length, excerptLimit);
          liveStatus.textContent = 'Reviewed ' + reviewedCount + ' of ' + allExcerpts.length +
            ' excerpts. ' + matched + ' symptom searches with historical matches.';
          moreSymptoms.hidden = reviewedCount >= allExcerpts.length;
        } catch (error) {
          if (version === chartVersion) liveStatus.textContent = error.message;
        }
      }
      function refreshLiveChart() {
        chartVersion++;
        syncDraftControls();
        clearTimeout(liveTimer);
        liveTimer = setTimeout(updateLiveChart, 180);
        studyPanel?.refreshTranscript();
      }
      preview.addEventListener('input', () => {
        resetTranslation();
        refreshLiveChart();
      });
      history.addEventListener('input', () => {
        if (includeHistory) {
          resetTranslation();
          refreshLiveChart();
        }
      });
      preview.addEventListener('phc:transcript-ready', () => {
        if (/\p{Script=Devanagari}/u.test(reviewText())) void translateTranscript();
        if (reviewText()) void showStudy().catch(error => { studyStatus.textContent = error.message; });
      });
      const importKent = kentImport(() => {
        for (const [id, rubric] of selection) {
          if (rubric.source === 'Kent') selection.delete(id);
        }
        studyPanel?.refreshIndex();
        refreshLiveChart();
      });
      const openStudy = action('Review symptoms and find rubrics', async () => {
        openStudy.disabled = true;
        try {
          await showStudy();
          studyStatus.textContent = '';
        } catch (error) {
          studyStatus.textContent = error.message;
        } finally {
          openStudy.disabled = false;
        }
      });
      const searchRubrics = action('Search repertory', async () => {
        try {
          const panel = await showStudy();
          panel?.focusSearch();
        } catch (error) {
          studyStatus.textContent = error.message;
        }
      });
      const useTranscript = action('Create draft from transcript', () => {
        if (!applyReportedHistory(true)) return ui.message('No patient-reported details were identified in the transcript. Check speaker labels or enter the details directly.', true, 'editorMessage');
        ui.message('', false, 'editorMessage');
        history.focus();
      });
      const formatDraft = action('Format labelled transcript', () => {
        const formatted = draftChart(history.value);
        if (formatted.length <= history.maxLength) history.value = formatted;
        history.focus();
      });
      const chart = action('Insert case-sheet headings', () => {
        const headings = ['Chief complaint', 'Duration', 'Patient history'];
        if (!history.value.trim()) history.value = headings.map(heading => heading + ': ').join('\n');
        history.focus();
      });
      const classical = action('Insert classical case-taking headings', () => {
        const present = new Set(history.value.split('\n').map(line => normalize(line.split(':')[0]).trim()));
        const missing = classicalHeadings.filter(heading => !present.has(normalize(heading)));
        if (!missing.length) return history.focus();
        const updated = [history.value.trimEnd(), missing.map(heading => heading + ': ').join('\n')]
          .filter(Boolean).join('\n');
        if (updated.length <= history.maxLength) history.value = updated;
        else ui.message('There is not enough room to insert every heading.', true, 'editorMessage');
        history.focus();
      });
      const notesToRubrics = action('Analyze case notes and transcript', () => {
        if (!history.value.trim() && !preview.value.trim()) {
          ui.message('Enter case notes or add a transcript first.', true, 'editorMessage');
          return;
        }
        includeHistory = true;
        refreshLiveChart();
        if (/\p{Script=Devanagari}/u.test(reviewText())) void translateTranscript(true);
        reviewTitle.focus();
        void showStudy().catch(error => { studyStatus.textContent = error.message; });
      });
      const record = node('details');
      const recordBody = node('div');
      function renderRecord() {
        const notes = history.value.trim();
        const transcriptText = preview.value.trim();
        const sections = caseRecordSections(notes, fields[1].querySelector('textarea').value,
          fields[2].querySelector('textarea').value);
        const list = node('dl');
        for (const {label, value} of sections) {
          list.append(node('dt', label), node('dd', value || 'Not recorded'));
        }
        if (transcriptText && transcriptText !== notes) {
          list.append(node('dt', 'Transcript · original wording'), node('dd', transcriptText));
        }
        const rubricList = node('ul');
        for (const rubric of selection.values()) {
          rubricList.append(node('li', rubric.label + ' · ' + rubric.edition + ' · ' + rubric.pageLabel));
        }
        if (!selection.size) rubricList.append(node('li', 'No historical rubrics confirmed.'));
        recordBody.replaceChildren(node('h2', 'PHC consultation record'),
          node('p', 'Draft from this workspace. Verify the wording before sharing.'), list,
          node('h3', 'Confirmed historical rubric references'), rubricList);
      }
      record.addEventListener('toggle', () => { if (record.open) renderRecord(); });
      const print = action('Print or save PDF', () => {
        if (!consent.box.querySelector('input:checked')) {
          ui.message('Confirm patient consent for case notes before exporting the record.', true, 'editorMessage');
          consent.box.querySelector('input').focus();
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
      record.append(node('summary', 'Case record and PDF'), action('Refresh case record', renderRecord), print, recordBody);
      const prompt = node('details');
      prompt.append(node('summary', 'PHC case-review prompt'), node('pre', caseReviewPrompt));
      const reviewTitle = node('h3', 'Live symptom and rubric draft');
      reviewTitle.tabIndex = -1;
      const recorder = consultationRecorder(preview, ui, consent);
      const upload = consultationUpload(preview, ui, consent);
      const tools = [recorder, upload, transcript, translation];
      if (saved) tools.push(savedConsultationSummary(saved, ui));
      const previous = node('details');
      previous.append(node('summary', 'Previous consultation for comparison'));
      const previousBody = node('div');
      previous.append(previousBody);
      let previousLoaded = false;
      previous.addEventListener('toggle', async () => {
        if (!previous.open || previousLoaded) return;
        previousLoaded = true;
        previousBody.textContent = 'Loading previous consultation…';
        try {
          const result = await ui.api(endpoint + '?section=previous-consultation&visitId=' + visit.id);
          previousBody.replaceChildren(result.previous ? savedConsultationSummary(result.previous, ui, true) :
            node('p', 'No earlier saved consultation for this patient.'));
        } catch (error) {
          previousLoaded = false;
          previousBody.textContent = error.message;
        }
      });
      const review = [reviewTitle, importKent, liveStatus, confirmDrafts, liveChart, moreSymptoms, useTranscript, openStudy, studyStatus, study];
      const caseFields = [detail, previous, fields[0], historyStatus, fields[1], prescription.panel, ...fields.slice(2),
        notesToRubrics, searchRubrics, record, prompt, chart, classical, formatDraft];
      if (mode === 'record') recorder.open = true;
      if (mode === 'upload') {
        upload.open = true;
        tools[0] = upload;
        tools[1] = recorder;
      }
      const audioPanel = node('section');
      audioPanel.className = 'phc-consultation-panel';
      audioPanel.append(ui.el('h3', 'Audio and transcript'), ...tools);
      const casePanel = node('section');
      casePanel.className = 'phc-consultation-panel';
      casePanel.append(ui.el('h3', 'Case notes'), ...caseFields);
      const reviewPanel = node('section');
      reviewPanel.className = 'phc-consultation-panel phc-consultation-review';
      reviewPanel.append(...review);
      const panels = mode === 'record' || mode === 'upload'
        ? [audioPanel, casePanel, reviewPanel] : [casePanel, audioPanel, reviewPanel];
      let pendingAudio;
      const getAudio = () => recorder.currentAudio?.() || (consent.allowsUpload() && upload.currentAudio());
      const hasUnsavedAudio = () => Boolean(recorder.isCapturing?.() || getAudio());
      let initialPrescription = JSON.stringify(prescription.values());
      const followUpDate = prescription.panel.querySelector('input[name="follow_up_on"]');
      ui.modal('Consultation document', [consent.box, ...panels], async (values, submitter) => {
        const printing = submitter === prescription.printButton;
        const items = prescription.values();
        if (printing) {
          if (!items.length) throw Error('Add a product before printing a prescription.');
          if (saved?.reviewed_at && JSON.stringify(items) === initialPrescription &&
              values.follow_up_on === (saved.follow_up_on || '') && values.follow_up === (saved.follow_up || '')) {
            ui.message('', false, 'editorMessage');
            await prescription.print(saved);
            return false;
          }
          if (values.reviewed !== 'yes') {
            fields[3].querySelector('select').focus();
            throw Error('Select the reviewed option in Review status, then click Print prescription to save and print these changes.');
          }
        }
        if (recorder.isCapturing?.()) throw Error('Stop the recording before saving this visit.');
        const file = getAudio();
        const keepAudio = consent.allowsStorage();
        if (items.some(item => !item.name || requiresPotency(item.category) && !item.potency)) {
          throw Error('Enter a name for each item and a potency for medicine or biochemical salts.');
        }
        if (keepAudio && file && (pendingAudio?.file !== file || !pendingAudio.uploaded)) {
          const mime = file.type.split(';')[0];
          if (pendingAudio?.file !== file) {
            ui.message('Preparing to save recording…', false, 'editorMessage');
            pendingAudio = {file, ...await ui.api(endpoint + '?section=recording',
              {visitId: visit.id, storageConsent: true, mime, size: file.size})};
          }
          const payload = new FormData();
          payload.append('cacheControl', '0');
          payload.append('', file.slice(0, file.size, mime));
          ui.message('Saving recording… Keep this window open.', false, 'editorMessage');
          let response;
          try {
            response = await fetch(pendingAudio.url, {method:'PUT', headers:{'x-upsert':'false'},
              body:payload, signal:AbortSignal.timeout(180000)});
          } catch {
            throw Error('Recording upload interrupted. Your audio is still here. Try saving again.');
          }
          if (!response.ok) {
            pendingAudio = undefined;
            throw Error('Recording upload failed. Your audio is still here. Try saving again.');
          }
          pendingAudio.uploaded = true;
        }
        const rubrics = new Map();
        for (const {label, source, pageLabel} of [...(saved?.session_details?.rubrics || []), ...selection.values()]) {
          rubrics.set([label, source, pageLabel].join('\n'), {label, source, pageLabel});
        }
        if (file && !keepAudio && !window.confirm('Save the consultation without keeping this audio?')) {
          throw Error('Choose the consent option that includes private visit storage to keep the audio.');
        }
        ui.message('Saving consultation…', false, 'editorMessage');
        const result = await ui.api(endpoint, {
          action: 'consultation', visitId: visit.id, version: saved?.version || 0,
          history: draftChart(values.history), observations: values.observations, follow_up: values.follow_up,
          prescription: items, follow_up_on: values.follow_up_on || null,
          session: {transcript: preview.value, rubrics: [...rubrics.values()]},
          recordingId: keepAudio && file ? pendingAudio.id : null,
          storageConsent: keepAudio,
          consent: ['notes', 'record', 'record-transcribe', 'upload'].includes(values.consent),
          reviewed: values.reviewed === 'yes'
        });
        if (printing) {
          const record = Array.isArray(result.document) ? result.document[0] : result.document;
          if (record?.version) saved = record;
          if (!record?.reviewed_at || !record.prescription?.length) {
            throw Error('Consultation saved. Reopen the reviewed consultation to print its prescription.');
          }
          initialPrescription = JSON.stringify(items);
          await prescription.print(record);
        }
      }, {workspace: true, beforeClose: () => {
        const edited = ['history','observations','follow_up'].some((key, index) =>
          fields[index].querySelector('textarea').value !== (saved?.[key] || '')) ||
          preview.value !== (saved?.session_details?.transcript || '') || selection.size ||
          JSON.stringify(prescription.values()) !== initialPrescription ||
          followUpDate.value !== (saved?.follow_up_on || '');
        if (!hasUnsavedAudio() && !edited) return true;
        return window.confirm('Close this visit and discard the unsaved consultation changes?');
      }});
      if (mode === 'manual') history.focus();
      if (mode === 'manual' || preview.value) refreshLiveChart();
      document.getElementById('editor').addEventListener('close', () => {
        resetTranslation();
        clearTimeout(liveTimer);
        chartVersion++;
        stopDictation();
        disposeRecording();
      }, {once: true});
    } catch (error) {
      if (request === consultationRequest) ui.message(error.message, true);
    }
  }

  function consultationRecorder(preview, ui, consent) {
    const box = node('details');
    box.append(node('summary', 'Record audio for this session'));
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      box.append(node('p', 'Local recording is unavailable in this browser.'));
      return box;
    }
    const voice = recordingTranscription(preview, ui, consent.allowsTranscription);
    const audio = node('audio');
    audio.controls = true;
    audio.hidden = true;
    const status = node('p');
    status.setAttribute('role', 'status');
    let recorder, stream, url, recording, timer, clock, startedAt, capturedMs = 0;
    box.currentAudio = () => recording;
    box.isCapturing = () => start.disabled || !stop.disabled;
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
      if (!consent.allowsRecording()) {
        status.textContent = 'Choose a patient consent option that includes recording.';
        consent.box.querySelector('input').focus();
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
          voice.stop();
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
          if (voice.usedLiveRecognition) preview.dispatchEvent(new Event('phc:transcript-ready'));
          audio.src = url;
          audio.hidden = false;
          discard.disabled = false;
          status.textContent = consent.allowsStorage()
            ? 'Recording stopped. Save the consultation to keep the audio.'
            : 'Recording stopped. The combined consent option includes private visit storage.';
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
      if (consent.allowsRecording()) {
        if (!consent.allowsTranscription()) voice.abortLocal();
        return;
      }
      const hadAudio = start.disabled || Boolean(url);
      release();
      lockStart(false);
      stop.disabled = true;
      if (hadAudio) status.textContent = 'Recording cleared.';
    });
    const controls = node('div');
    controls.className = 'actions';
    controls.append(start, pause, resume, stop, discard);
    const cloud = node('section');
    cloud.setAttribute('aria-label', 'Saaras v4');
    cloud.append(node('h4', 'Saaras v4 · Cloud transcription'), saarasNote, voice.saarasControls, saaras, cancelSaaras);
    box.append(cloud, controls, duration, status, audio, voice.box);
    return box;
  }

  function consultationUpload(preview, ui, consent) {
    const box = node('details');
    const picker = node('input');
    box.currentAudio = () => picker.files[0];
    picker.type = 'file';
    picker.accept = 'audio/*,.m4a,.wav,.webm,.mp3,.ogg,.aac';
    const label = node('label', 'Choose consultation audio');
    label.append(picker);
    const voice = recordingTranscription(preview, ui, consent.allowsUpload, true);
    const stopRecorder = stopDictation;
    stopDictation = () => {
      stopRecorder();
      voice.abort();
    };
    let active = false;
    const transcribe = action('Transcribe uploaded audio', async () => {
      const file = picker.files[0];
      if (active) return;
      if (!file) return voice.setStatus('Choose an audio file.');
      if (file.size > 64 * 1024 * 1024) return voice.setStatus('Choose an audio file under 64 MB.');
      if (!consent.allowsUpload()) {
        consent.box.querySelector('input[value="upload"]').focus();
        return voice.setStatus('Choose the patient consent option for uploaded audio.');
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
      if (active && !consent.allowsUpload()) {
        voice.abort();
        voice.setStatus('Uploaded audio transcription stopped.');
      }
    });
    box.append(node('summary', 'Upload audio for this session'), label, voice.box, transcribe);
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
    const saarasLanguage = ui.field('saarasLanguage', 'Saaras spoken language', 'select', 'hi-IN',
      [['hi-IN', 'Hindi / Hinglish'], ['en-IN', 'English'], ['unknown', 'Auto-detect']]);
    const saarasOutput = ui.field('saarasOutput', 'Saaras transcript output', 'select', 'transcribe',
      [['transcribe', 'Original language (Hindi in देवनागरी)'], ['codemix', 'Hindi + English words'], ['translate', 'English translation']]);
    let retryPart;
    const retry = action('Retry Saaras transcription', () => void retryPart?.());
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
    const stop = () => {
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
              if (receivedText) target.dispatchEvent(new Event('phc:transcript-ready'));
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
              target.dispatchEvent(new Event('phc:transcript-ready'));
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
    const controls = {box, saarasControls, prepare, start, stop, abort, transcribeRecording,
      setSaarasPending() {},
      setStatus(text) { status.textContent = text; },
      abortLocal() {
        if (!localApproved) return;
        localApproved = false;
        abort();
        status.textContent = 'On-device transcription stopped for this recording.';
      },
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
      get usedLiveRecognition() { return localApproved && !fallbackLanguage; }, get limit() { return useSarvam ? 40 * 60 * 1000 : 900000; }};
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

  function kentPrivateReader() {
    const box = node('details');
    const picker = node('input');
    picker.type = 'file';
    picker.accept = '.html,text/html';
    const label = node('label', 'Choose Kent_Repertory_Formatted.html');
    label.append(picker);
    const search = node('input');
    search.type = 'search';
    const searchLabel = node('label', 'Search your Kent reference');
    searchLabel.append(search);
    const status = node('p');
    status.setAttribute('role', 'status');
    const results = node('div');
    let lines = [];
    function copy(source, target) {
      for (const child of source.childNodes) {
        if (child.nodeType === 3) {
          target.append(child.textContent);
          continue;
        }
        const tag = child.nodeName.toLowerCase();
        if (!['span', 'strong', 'i', 'br'].includes(tag)) continue;
        const item = node(tag);
        const color = child.getAttribute('style')?.match(/^color:(#[a-f0-9]{6})$/i);
        if (tag === 'span' && color) item.style.color = color[1];
        copy(child, item);
        target.append(item);
      }
    }
    function render() {
      results.replaceChildren();
      const query = normalize(search.value).trim();
      if (!query || !lines.length) return;
      const matches = lines.filter(line => line.text.includes(query));
      status.textContent = matches.length + ' matching passages. Showing up to 30.';
      for (const match of matches.slice(0, 30)) {
        const passage = node('p');
        copy(match.paragraph, passage);
        const result = node('article');
        result.className = 'card';
        result.style.backgroundColor = '#fff';
        result.style.color = '#000';
        result.append(node('h3', match.page), passage);
        results.append(result);
      }
    }
    search.addEventListener('input', render);
    picker.addEventListener('change', async () => {
      lines = [];
      results.replaceChildren();
      const file = picker.files[0];
      if (!file) return;
      status.textContent = 'Reading your local reference…';
      try {
        if (file.size > 25 * 1024 * 1024) throw Error('Choose a formatted Kent file under 25 MB.');
        const template = node('template');
        template.innerHTML = await file.text();
        const pages = template.content.querySelectorAll('section[id^="page-"]');
        if (!pages.length) throw Error('Choose the formatted Kent reference file.');
        for (const page of pages) {
          for (const paragraph of page.querySelectorAll('p')) {
            lines.push({page: 'PDF page ' + page.id.slice(5), paragraph, text: normalize(paragraph.textContent)});
          }
        }
        status.textContent = pages.length + ' pages loaded. Enter a heading or phrase.';
        render();
      } catch (error) {
        status.textContent = error.message;
      }
    });
    box.append(node('summary', 'Kent Repertory · Private formatted reference'),
      node('p', 'Open your formatted copy to search the original text with its colours, bold and italics. The file stays in this tab.'),
      label, searchLabel, status, results);
    return box;
  }

  function boerickeOcrReader() {
    const reader = node('details');
    reader.className = 'phc-repertory-ocr';
    // Visually checked against the uploaded scan, printed pages 553–554.
    const verifiedItalics = new Map([
      ['AWKWARD', ['Apis', 'Bov.', 'Nat. m.']],
      ['CATALEPSY', ['Acon.', 'Can. ind.', 'Crot. casc.', 'morph.', 'Mosch.', 'Op.']],
      ['COMPREHENSION —Easy', ['Coff.']],
      ['Coma Vigil', ['Hyos.']],
      ['Rapid answering', ['Lach.']],
      ['Slow answering, relapses', ['Helleb.', 'Phos. ac.']]
    ]);
    const secondPageItalics = new Map([
      ['Epileptic', ['Be//.', 'Cupr. ac.', 'CEnanibe', 'Sil.']],
      ['Masturbatic', ['Agn.', 'Phos. ac.', 'Staph.']],
      ['Senile', ['Aur. iod.', 'Bar. c.', 'Phos.']],
      ['Syphilitic', ['Kali iod.']],
      ['Jealousy', ['Lach.']],
      ['Joy, excessive', ['Coff.']],
      ['Shame, mortification, reserved displeasure', ['Staph.']],
      ['Downward motion, falling', ['Bor.', 'Sanic.']],
      ['Motion', ['Bry.']],
      ['Music', ['Acon.', 'Ambra.', 'Nat. c.', 'Sab.']]
    ]);
    function formattedLine(line, index) {
      const trimmed = line.trim();
      if (/^[A-Z][A-Z ,&()'’-]{2,65}$/u.test(trimmed)) return node('h3', line);
      const split = line.match(/^(.{2,105}?)([—–]|:\s)(.*)$/u);
      const paragraph = node('p');
      if (split && /\p{L}/u.test(split[1])) {
        paragraph.append(node('strong', split[1]), split[2]);
        const words = (index < 22 ? verifiedItalics : index < 51 ? secondPageItalics : null)?.get(split[1].trim()) || [];
        let offset = 0;
        for (const word of words) {
          const start = split[3].indexOf(word, offset);
          if (start === -1) continue;
          paragraph.append(split[3].slice(offset, start), node('i', word));
          offset = start + word.length;
        }
        paragraph.append(split[3].slice(offset));
      } else {
        paragraph.textContent = line;
      }
      return paragraph;
    }
    const status = node('p');
    status.setAttribute('role', 'status');
    const search = node('input');
    search.type = 'search';
    const label = node('label', 'Search the Boericke repertory OCR');
    label.append(search);
    const results = node('div');
    let lines;
    function render() {
      if (!lines) return;
      const query = normalize(search.value).trim();
      results.replaceChildren();
      if (!query) {
        status.textContent = 'Search a heading or phrase, or open the full OCR below.';
        return;
      }
      const matches = lines.flatMap((line, index) => normalize(line).includes(query) ? [{line, index}] : []);
      status.textContent = matches.length + ' matching lines' + (matches.length > 60 ? '. Showing the first 60.' : '.');
      for (const {line, index} of matches.slice(0, 60)) results.append(formattedLine(line, index));
    }
    search.addEventListener('input', render);
    const full = node('details');
    full.append(node('summary', 'Read full repertory and index'));
    full.addEventListener('toggle', () => {
      if (!full.open || !lines || full.children.length > 1) return;
      const content = document.createDocumentFragment();
      lines.forEach((line, index) => {
        if (line.trim()) content.append(formattedLine(line, index));
      });
      full.append(content);
    });
    const original = node('a', 'Read the original scan with printed italics');
    original.href = 'https://archive.org/details/materiamedicawit0000will/page/553/mode/2up';
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    const source = node('p');
    source.append(original);
    reader.append(node('summary', 'Boericke Repertory · Full OCR'),
      source,
      node('p', 'Oscar E. Boericke · Ninth edition, 1927 · Historical reference. OCR may contain errors. Italics are shown where checked against printed page 553.'),
      label, status, results, full);
    let loading = false;
    reader.addEventListener('toggle', async () => {
      if (!reader.open || lines || loading) return;
      loading = true;
      full.hidden = true;
      status.textContent = 'Loading repertory OCR…';
      try {
        const response = await fetch('/assets/boericke-repertory-1927-ocr.txt');
        if (!response.ok) throw Error('Could not load the repertory OCR.');
        lines = (await response.text()).split('\n');
        full.hidden = false;
        render();
      } catch {
        status.textContent = 'Could not load the repertory OCR. Close and reopen this section to retry.';
      } finally {
        loading = false;
      }
    });
    return reader;
  }

  function studyWorkflow() {
    const guide = node('details');
    guide.className = 'card';
    guide.append(node('summary', 'Study workflow'));
    const steps = [
      ['Case Taking', 'Record the complaints, history and general symptoms described in a study case.'],
      ['Symptom Analysis', 'Classify observations as mental generals, physical generals or particular symptoms.'],
      ['Evaluation of Symptoms', 'Distinguish characteristic observations from common ones.'],
      ['Totality of Symptoms', 'Organise the selected observations into one case summary.'],
      ['Rubric Selection', 'Find and review corresponding historical rubrics and sub-rubrics.'],
      ['Repertorial Analysis', 'Compare how historical sources recorded the selected rubrics and grades.'],
      ['Materia Medica Reference', 'Read the corresponding historical descriptions in the Medicine section.']
    ];
    const list = node('ol');
    for (const [heading, description] of steps) {
      const item = node('li');
      item.append(node('strong', heading), node('p', description));
      list.append(item);
    }
    const methods = node('ul');
    for (const method of ['J. T. Kent · General to Particular',
      'Bönninghausen · Particular to General', 'C. M. Boger · Pathological and General Approach']) {
      methods.append(node('li', method));
    }
    const glossary = node('dl');
    for (const [term, meaning] of [
      ['Mental Generals', 'Observations about mood, emotions or thinking.'],
      ['Physical Generals', 'Whole-person observations such as sleep, appetite or temperature preferences.'],
      ['Particular Symptoms', 'Observations tied to a specific complaint or body area.'],
      ['Modalities', 'Circumstances in which a symptom changes.'],
      ['Concomitant Symptoms', 'Other symptoms that occur alongside the main complaint.'],
      ['LSMC', 'Location, Sensation, Modality and Concomitant.'],
      ['Rubrics and Sub-rubrics', 'Standard repertory headings and their narrower categories.'],
      ['Remedy Gradation', 'The grade recorded by the source for an entry.'],
      ['Totality of Symptoms', 'The selected observations considered together.'],
      ['Susceptibility', 'A historical term describing a person’s responsiveness to influences.']
    ]) {
      glossary.append(node('dt', term), node('dd', meaning));
    }
    const medicine = action('Open Medicine', () => {
      document.querySelector('#nav button[data-section="medicines"]')?.click();
    });
    guide.append(node('p', 'Traditional historical workflow for educational study.'),
      node('h2', 'Seven steps'), list, node('h2', 'Traditional methods'), methods,
      node('h2', 'Terminology'), glossary, medicine);
    return guide;
  }

  function historicalSourceLink(label, url) {
    const link = node('a', label);
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function scanRubricForm(book, volume, reference, link, addRubric, leaf) {
    const details = node('details');
    const controls = node('div');
    const path = node('input');
    path.maxLength = 320;
    const pathLabel = node('label', 'Rubric path using → between chapter, rubric and sub-rubric');
    pathLabel.append(path);
    const page = node('input');
    page.maxLength = 20;
    const pageLabel = node('label', 'Printed page from the scan');
    pageLabel.append(page);
    const remedies = node('textarea');
    remedies.maxLength = 10000;
    const remedyLabel = node('label', 'One historical medicine per line. Use name | grade and leave the grade blank if unclear.');
    remedyLabel.append(remedies);
    const confirmed = node('input');
    confirmed.type = 'checkbox';
    const confirmLabel = node('label');
    confirmLabel.className = 'checkbox';
    confirmLabel.append(confirmed, node('span', 'I checked the rubric, medicines and any grades against this source.'));
    const status = node('p');
    status.setAttribute('role', 'status');
    const submit = action('Add reviewed rubric to chart', async () => {
      if (!confirmed.checked || leaf === null && !page.value.trim()) {
        status.textContent = 'Check the source, provide the printed page and confirm the review.';
        return;
      }
      let rubric;
      try {
        rubric = scanRubricRecord(book, volume, reference, link, path.value, page.value, remedies.value);
      } catch (error) {
        status.textContent = error.message;
        return;
      }
      submit.disabled = true;
      const added = await addRubric(rubric);
      status.textContent = added ? 'Reviewed rubric added to the historical medicine chart.' : 'This rubric is already selected or could not be added.';
      if (added) {
        path.value = page.value = remedies.value = '';
        confirmed.checked = false;
        details.open = false;
      }
      submit.disabled = false;
    });
    controls.addEventListener('keydown', event => {
      if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault();
    });
    controls.append(pathLabel, pageLabel, remedyLabel, confirmLabel, submit);
    details.append(node('summary', 'Add rubric after reviewing scan'), controls, status);
    return details;
  }

  function repertorySourceSearch(addRubric) {
    const panel = node('details');
    panel.className = 'card';
    const controls = node('div');
    const source = node('select');
    const query = node('input');
    query.type = 'search';
    query.maxLength = 120;
    const sourceLabel = node('label', 'Historical repertory');
    const queryLabel = node('label', 'Search repertory source text');
    sourceLabel.append(source);
    queryLabel.append(query);
    const submit = action('Search source text', () => void search());
    const status = node('p');
    status.setAttribute('role', 'status');
    const volumeList = node('ul');
    const results = node('ul');
    let catalog;
    let searchVersion = 0;
    let loading = false;
    const index = new Map();

    let requestedAll = false;
    function showVolumes() {
      searchVersion++;
      results.replaceChildren();
      const book = source.value === 'all' ? null : catalog[Number(source.value)];
      status.textContent = book?.credit || 'Search all twelve volumes across six repertories.';
      volumeList.replaceChildren(...(book?.volumes || []).map(volume => {
        const row = node('li', volume.title + ' · ');
        row.append(historicalSourceLink('Open scan', volume.scan), ' · ',
          historicalSourceLink('PDF', volume.pdf), ' · ', historicalSourceLink('Catalogue', volume.source));
        return row;
      }));
      volumeList.setAttribute('aria-label', book ? book.title + ' volumes' : 'Source volumes');
    }

    function loadVolume(volume) {
      if (!index.has(volume.id)) {
        const url = '/assets/repertory-text/' + volume.id + '.json.gz?v=1';
        index.set(volume.id, (async () => {
          const response = await fetch(url);
          if (!response.ok || !response.body) throw Error('Source text unavailable.');
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes[0] !== 31 || bytes[1] !== 139) return JSON.parse(new TextDecoder().decode(bytes));
          const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
          return new Response(stream).json();
        })().catch(error => {
          index.delete(volume.id);
          throw error;
        }));
      }
      return index.get(volume.id);
    }

    async function search() {
      if (!catalog) return;
      const raw = query.value.trim();
      const english = /[\u0900-\u097f]/u.test(raw) ? englishSearchTerms(raw) : raw;
      results.replaceChildren();
      const version = ++searchVersion;
      if (english.length < 2) {
        status.textContent = raw ? 'Enter an English term or a recognised Hindi symptom.' : 'Enter a search term.';
        return;
      }
      if ((english.match(/[\p{L}\p{N}]+/gu) || []).length > 10) {
        status.textContent = 'Search with up to ten words for one symptom or rubric.';
        return;
      }
      const books = source.value === 'all' ? catalog : [catalog[Number(source.value)]];
      status.textContent = 'Searching ' + (books.length === 1 ? books[0].name : 'all six repertories') + '…';
      const scans = await Promise.allSettled(books.flatMap(book => book.volumes.map(async volume => ({
        book, volume,
        matches: scanTextMatches(await loadVolume(volume), english, books.length === 1 ? 10 : 3)
      }))));
      if (version !== searchVersion || !panel.isConnected) return;
      const failures = scans.filter(result => result.status === 'rejected').length;
      const hits = scans.flatMap(result => {
        if (result.status === 'rejected') return [];
        const {book, volume, matches} = result.value;
        return matches.map((match, order) => ({...match, book, volume, order}));
      });
      hits.sort((a, b) => b.score - a.score || a.order - b.order);
      status.textContent = (english !== raw ? 'English lookup: ' + english + '. ' : '') +
        (hits.length ? 'Showing ' + Math.min(hits.length, 30) + ' OCR matches.' : 'No OCR matches found.') +
        (failures ? ' ' + failures + ' volume(s) could not be searched. Search again to retry.' : '');
      for (const {book, volume, leaf, printedPage, content, offset} of hits.slice(0, 30)) {
        const page = printedPage !== null ? ' · Printed page ' + printedPage
          : leaf !== null ? ' · Scan page ' + (leaf + 1) : '';
        const reference = book.name + ' · ' + volume.title + page;
        const item = node('li');
        const context = node('details');
        const start = Math.max(0, offset - 150);
        const end = Math.min(content.length, offset + 220);
        item.append(node('strong', reference), node('p', (start ? '…' : '') + content.slice(start, end) +
          (end < content.length ? '…' : '')));
        context.append(node('summary', leaf === null ? 'Read surrounding OCR text' : 'Read page OCR'),
          node('p', leaf === null ? content.slice(Math.max(0, offset - 530), offset + 570) : content));
        const link = leaf === null ? volume.scan : volume.scan + '/page/n' + leaf + '/mode/1up';
        item.append(context, historicalSourceLink(leaf === null ? 'Open source volume' : 'Open exact source page', link));
        if (addRubric) item.append(scanRubricForm(book, volume, reference, link, addRubric, leaf));
        results.append(item);
      }
    }
    query.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      void search();
    });
    source.addEventListener('change', showVolumes);
    panel.addEventListener('toggle', async () => {
      if (!panel.open || catalog || loading) return;
      loading = true;
      try {
        const response = await fetch('/assets/repertory-sources.json?v=2');
        if (!response.ok) throw Error('Source catalogue unavailable.');
        catalog = await response.json();
        source.replaceChildren(...catalog.map((book, i) =>
          new Option(book.title + ' (' + book.edition + ')', i)), new Option('All six repertories', 'all'));
        if (requestedAll) source.value = 'all';
        showVolumes();
        submit.disabled = false;
        if (query.value.trim()) void search();
      } catch {
        status.textContent = 'The source catalogue could not be loaded. Close and reopen this panel to retry.';
      } finally {
        loading = false;
      }
    });
    submit.disabled = true;
    controls.append(sourceLabel, queryLabel, submit);
    panel.append(node('summary', 'Search six historical repertories'),
      node('p', 'Find wording in the source and check the scan before adding a rubric to the historical chart.'),
      controls, status, volumeList, results);
    return {
      panel,
      openWith(terms, all = false) {
        requestedAll = all;
        if (all && catalog) source.value = 'all';
        panel.open = true;
        query.value = terms;
        query.focus();
        if (catalog && terms) void search();
      }
    };
  }

  async function repertorisation(container, api, transcript, options = {}) {
    const data = options.data || await api(endpoint + '?section=library');
    const entries = studyEntries(data);
    const sourceSearch = repertorySourceSearch(entry => addRubric(entry));
    const sessionStudy = Boolean(transcript);
    const saved = new Map((sessionStudy ? [] : data.progress).map(item => [item.book_id, item]));
    const selected = options.selection || new Map(entries.filter(entry => saved.get(entry.id)?.bookmarked)
      .map(entry => [entry.id, entry]));
    const panel = node('section');
    panel.className = 'card';
    const input = node('input');
    input.type = 'search';
    const label = node('label', 'Search historical rubrics');
    label.append(input);
    const sourceFilter = node('select');
    sourceFilter.add(new Option('All six repertories', ''));
    for (const name of options.sources || orderedRepertories(repertorySources)) {
      sourceFilter.add(new Option(sourceNames[name], name));
    }
    const sourceFilterLabel = node('label', 'Rubric source');
    sourceFilterLabel.append(sourceFilter);
    const chapterPicker = node('select');
    const chapterLabel = node('label', 'Kent chapter');
    chapterLabel.append(chapterPicker);
    const chapterSummary = node('p');
    chapterSummary.setAttribute('role', 'status');
    let browseOffset = 0;
    let chapterRequest = 0;
    const previous = action('Previous rubrics', () => {
      browseOffset -= 40;
      void renderResults();
    });
    const next = action('Next rubrics', () => {
      browseOffset += 40;
      void renderResults();
    });
    const pager = node('div');
    pager.hidden = true;
    pager.append(previous, next);
    async function refreshChapters() {
      const request = ++chapterRequest;
      const chosen = chapterPicker.value;
      try {
        await openKent();
        if (request !== chapterRequest) return;
        const counts = kentCount ? await kentRequest('chapters') : [];
        if (request !== chapterRequest) return;
        chapterPicker.replaceChildren(new Option('All chapters', ''));
        for (const {chapter, count} of counts) {
          chapterPicker.add(new Option(chapter + ' (' + count.toLocaleString('en-IN') + ')', chapter));
        }
        chapterPicker.value = counts.some(({chapter}) => chapter === chosen) ? chosen : '';
        chapterPicker.disabled = !counts.length;
        chapterSummary.textContent = counts.length
          ? counts.length + ' Kent chapters · ' + kentCount.toLocaleString('en-IN') + ' rubrics'
          : 'The full Kent index is required to browse chapters.';
      } catch {
        if (request === chapterRequest) chapterSummary.textContent = 'Kent chapters could not be loaded.';
      }
    }
    chapterPicker.disabled = true;
    chapterPicker.add(new Option('All chapters', ''));
    chapterPicker.addEventListener('change', () => {
      clearTimeout(searchTimer);
      browseOffset = 0;
      reviewChapter = '';
      reviewBroaderTerms = undefined;
      void renderResults();
    });
    sourceFilter.addEventListener('change', () => {
      if (sourceFilter.value && sourceFilter.value !== 'Kent') {
        chapterPicker.value = '';
        if (kentPathQuery(input.value)) input.value = '';
      }
      browseOffset = 0;
      void renderResults();
    });
    const results = node('ul');
    const review = node('div');
    const excerptList = node('ul');
    let excerptLimit = 30;
    const moreExcerpts = action('Show more transcript excerpts', () => {
      excerptLimit += 30;
      refreshTranscript();
    });
    const symptom = node('input');
    const english = node('input');
    let reviewChapter = '';
    let reviewBroaderTerms;
    const reviewNotice = node('p');
    reviewNotice.setAttribute('role', 'status');
    async function reviewExcerpt(excerpt, terms = englishSearchTerms(excerpt), preferredId) {
      symptom.value = excerpt;
      chapterPicker.value = '';
      sourceFilter.value = '';
      browseOffset = 0;
      ({chapter: reviewChapter, broaderTerms: reviewBroaderTerms} = rubricSearchContext(excerpt));
      reviewNotice.textContent = '';
      english.value = terms;
      input.value = terms;
      await renderResults(preferredId);
    }
    function refreshTranscript() {
      if (!sessionStudy) return;
      const excerpts = transcriptExcerpts(transcript());
      excerptList.replaceChildren();
      moreExcerpts.hidden = excerpts.length <= excerptLimit;
      for (const excerpt of excerpts.slice(0, excerptLimit)) {
        const item = node('li');
        item.append(action(excerpt, () => {
          void reviewExcerpt(excerpt);
          symptom.focus();
        }));
        excerptList.append(item);
      }
    }
    if (sessionStudy) {
      const symptomLabel = node('label', 'Review and edit symptom wording');
      const englishLabel = node('label', 'English rubric search terms');
      englishLabel.append(english);
      symptom.addEventListener('input', () => {
        const {terms, chapter, broaderTerms} = rubricSearchContext(symptom.value);
        english.value = terms;
        reviewChapter = chapter;
        reviewBroaderTerms = broaderTerms;
        reviewNotice.textContent = '';
      });
      symptomLabel.append(symptom);
      review.append(node('h3', 'Review transcript excerpts'),
        node('p', 'Choose an excerpt and confirm what the patient reported before adding a rubric.'),
        excerptList, moreExcerpts, symptomLabel, englishLabel, action('Find matching rubrics', () => {
          if (transcriptExcerpts(symptom.value).length > 1) {
            reviewNotice.textContent = 'Choose one symptom excerpt at a time for rubric search.';
            return;
          }
          if (english.value.trim() !== englishSearchTerms(symptom.value)) reviewBroaderTerms = undefined;
          input.value = english.value.trim() || symptom.value.trim();
          void renderResults();
        }), action('Search historical source text', () => sourceSearch.openWith(english.value.trim())), reviewNotice);
    }
    const selection = node('ul');
    const chart = node('table');
    chart.className = 'kent-study-table';
    const header = chart.createTHead().insertRow();
    for (const label of ['Historical source', 'Chapter', 'Selected entries']) header.append(node('th', label));
    const chartBody = chart.createTBody();
    const gradeChart = node('div');
    const status = node('p');
    status.setAttribute('role', 'status');
    let saving = false;
    const pending = new Set();
    let version = 0;
    let indexVersion = 0;
    let searchTimer;
    const save = action('Save study list', async () => {
      saving = true;
      renderSelection();
      try {
        for (const entry of entries) {
          const prior = saved.get(entry.id);
          if (Boolean(prior?.bookmarked) === selected.has(entry.id)) continue;
          const {progress: updated} = await api(endpoint, {
            action: 'progress', bookId: entry.id,
            bookmarked: selected.has(entry.id), note: prior?.note || ''
          });
          saved.set(entry.id, updated);
        }
        status.textContent = 'Study list saved.';
      } catch (error) {
        status.textContent = error.message;
      } finally {
        saving = false;
        renderSelection();
        void renderResults();
      }
    });
    async function addRubrics(entries, stillCurrent = () => true) {
      if (saving) return false;
      const unique = new Map(entries.map(entry => [entry.id, entry]));
      const additions = [...unique.values()].filter(entry => !pending.has(entry.id) && !selected.has(entry.id));
      if (!additions.length) return false;
      const index = indexVersion;
      for (const entry of additions) pending.add(entry.id);
      status.textContent = 'Loading source rubric…';
      try {
        const rubrics = await Promise.all(additions.map(loadRubric));
        if (index !== indexVersion || !stillCurrent()) return false;
        for (const rubric of rubrics) selected.set(rubric.id, rubric);
        return true;
      } catch (error) {
        if (index === indexVersion) status.textContent = error.message;
        return false;
      } finally {
        for (const entry of additions) pending.delete(entry.id);
        if (status.textContent === 'Loading source rubric…') status.textContent = '';
        renderSelection();
      }
    }
    const addRubric = (entry, stillCurrent) => addRubrics([entry], stillCurrent);
    async function renderResults(preferredId) {
      const request = ++version;
      const raw = input.value.trim();
      const pickedChapter = chapterPicker.value;
      const branch = kentPathQuery(raw);
      const indexedSource = sourceFilter.value && sourceFilter.value !== 'Kent' ? sourceFilter.value : '';
      const browsing = Boolean(branch) || (!raw && Boolean(pickedChapter || indexedSource));
      const lookupQuery = branch ? {query: ''} : repertorySearchQuery(raw, reviewChapter, reviewBroaderTerms);
      const chapter = branch?.chapter || pickedChapter || lookupQuery.chapter;
      const {query, needsReview} = lookupQuery;
      pager.hidden = true;
      results.replaceChildren();
      if (needsReview) {
        results.append(node('li', 'Enter one clear symptom or an English rubric heading to search.'));
        return;
      }
      if (!query && !browsing) {
        results.append(node('li', 'Choose a Kent chapter to read its rubrics, or search by symptom.'));
        return;
      }
      results.append(node('li', 'Searching historical rubrics…'));
      try {
        let lookup;
        if (browsing && indexedSource) {
          lookup = indexedBranch(entries, indexedSource, branch, browseOffset);
        } else if (browsing) {
          await openKent();
          if (!kentCount) {
            results.replaceChildren(node('li', kentIndexHint(chapter)));
            return;
          }
          const batch = await kentRequest('browse', {chapter, path: branch?.path, offset: browseOffset});
          lookup = {...batch, matches: batch.matches.map(kentRubric), fullKent: true};
        } else {
          [lookup] = await historicalMatches(entries, [{query, chapter,
            broaderTerms: !pickedChapter || pickedChapter === lookupQuery.chapter ? lookupQuery.broaderTerms : undefined}], 40,
            pickedChapter ? ['Kent'] : sourceFilter.value ? [sourceFilter.value] : options.sources || orderedRepertories(repertorySources));
        }
        const {matches, total, broader, fullKent} = lookup;
        if (request !== version) return;
        if (preferredId) matches.sort((a, b) => Number(b.id === preferredId) - Number(a.id === preferredId));
        results.replaceChildren();
        if (!browsing && query !== raw) results.append(node('li', 'English lookup: ' + chapter + ' → ' + query));
        for (const entry of matches) {
          const item = node('li');
          const add = action('Add ' + entry.label + ' (' + entry.source + ')', async () => {
            add.disabled = true;
            await addRubric(entry);
            if (request === version) void renderResults(preferredId);
          });
          add.disabled = saving || pending.has(entry.id) || selected.has(entry.id);
          item.append(add, node('p', entry.edition + ' · ' + entry.pageLabel));
          if (entry.pageUrl) item.append(historicalSourceLink('Open source page', entry.pageUrl));
          if (!entry.privateKent && entries.some(candidate =>
            candidate.source === entry.source && candidate.label.startsWith(entry.label + ' → '))) {
            item.append(action('Browse this rubric branch', () => {
              sourceFilter.value = entry.source;
              chapterPicker.value = '';
              input.value = entry.label;
              browseOffset = 0;
              clearTimeout(searchTimer);
              void renderResults();
            }));
          }
          if (entry.privateKent) {
            const read = action('Read rubric', async () => {
              read.disabled = true;
              const reading = node('div', 'Loading rubric…');
              reading.setAttribute('role', 'status');
              item.append(reading);
              try {
                const rubric = await loadRubric(entry);
                reading.replaceChildren(historicalMedicineReference(rubric.medicines),
                  sourceExcerpt(rubric.sourceLines, true));
                reading.removeAttribute('role');
              } catch (error) {
                reading.textContent = error.message;
                read.disabled = false;
              }
            });
            item.append(read);
            if (!branch || normalize(entry.label) !== normalize(raw)) {
              item.append(action('Browse this rubric branch', () => {
                chapterPicker.value = entry.chapter;
                input.value = entry.label;
                browseOffset = 0;
                clearTimeout(searchTimer);
                void renderResults();
              }));
            }
          }
          results.append(item);
        }
        if (broader) results.prepend(node('li', 'Broader source rubrics. Check the missing qualifier.'));
        if (!total) results.append(node('li', !indexedSource && !fullKent && fullKentChapters.has(chapter)
          ? kentIndexHint(chapter, options.sources)
          : 'No matching rubrics in the current index.'));
        if (browsing && total) {
          results.prepend(node('li', (branch ? raw : chapter || indexedSource) + ' · rubrics ' + (browseOffset + 1) + '–' +
            (browseOffset + matches.length) + ' of ' + total));
          pager.hidden = false;
          previous.disabled = browseOffset === 0;
          next.disabled = browseOffset + matches.length >= total;
        } else if (total > matches.length) {
          results.append(node('li', 'Showing ' + matches.length + ' of ' + total + ' matches. Refine your search to see more.'));
        }
      } catch (error) {
        if (request === version) results.replaceChildren(node('li', error.message));
      }
    }
    function renderSelection() {
      selection.replaceChildren();
      chartBody.replaceChildren();
      gradeChart.replaceChildren();
      const groups = new Map();
      for (const entry of selected.values()) {
        const key = entry.source + ' / ' + entry.chapter;
        const group = groups.get(key) || {source: entry.source, chapter: entry.chapter, count: 0};
        group.count++;
        groups.set(key, group);
        const item = node('li');
        const remove = action('Remove ' + entry.label + ' (' + entry.source + ')', () => {
          selected.delete(entry.id);
          renderSelection();
          void renderResults();
        });
        remove.disabled = saving;
        item.append(remove, node('p', entry.edition + ' · ' + entry.pageLabel));
        if (entry.pageUrl) item.append(historicalSourceLink('Open source page', entry.pageUrl));
        item.append(historicalMedicineReference(entry.medicines));
        if (entry.sourceLines) item.append(sourceExcerpt(entry.sourceLines));
        selection.append(item);
      }
      for (const group of groups.values()) {
        const row = chartBody.insertRow();
        for (const value of [group.source, group.chapter, group.count]) row.insertCell().textContent = value;
      }
      chart.hidden = !selected.size;
      if (selected.size) {
        const table = node('table');
        table.className = 'kent-study-table';
        table.setAttribute('aria-label', 'Historical source grade entries');
        const heading = table.createTHead().insertRow();
        for (const label of ['Historical rubric', 'Medicine', 'Source grade']) heading.append(node('th', label));
        const body = table.createTBody();
        for (const entry of selected.values()) {
          const medicines = [...(entry.medicines || [])];
          medicines.sort((a, b) => (b.grade || 0) - (a.grade || 0) || a.name.localeCompare(b.name));
          for (const medicine of medicines.length ? medicines : [null]) {
            const row = body.insertRow();
            row.insertCell().textContent = entry.label + ' · ' + entry.source + ' · ' + entry.pageLabel;
            row.insertCell().textContent = medicine?.name || 'No medicine entry available';
            row.insertCell().textContent = medicine?.grade ?? '—';
          }
        }
        gradeChart.append(node('h3', 'Historical medicine grade chart'),
          node('p', 'For historical study. A dash indicates an unverified source grade.'), table);
        const editions = historicalGradeTotals(selected.values());
        if (editions.length > 1) gradeChart.prepend(crossSourceMedicineChart(editions));
        if (editions.some(edition => edition.rows.length)) {
          const summary = node('details');
          summary.open = true;
          summary.append(node('summary', 'Historical grade totals'));
          summary.append(node('p', 'Historical source coverage. Rows are ordered by the number of confirmed rubrics listing each medicine, then by the sum of verified source grades.'));
          summary.append(node('p', 'Missing or conflicting grades count as a source match when the medicine is listed. Grade totals use verified grades only.'));
          for (const {edition, selected: count, rows} of editions) {
            if (!rows.length) continue;
            const totals = node('table');
            totals.className = 'kent-study-table';
            const caption = totals.createCaption();
            caption.textContent = edition + ' · ' + count + ' selected';
            const labels = totals.createTHead().insertRow();
            for (const label of ['Medicine', 'Rubric matches', 'Verified grade sum']) labels.append(node('th', label));
            const body = totals.createTBody();
            for (const {name, matched, graded, total} of rows) {
              const row = body.insertRow();
              for (const value of [name, matched + ' / ' + count, graded ? total : '—']) {
                row.insertCell().textContent = value;
              }
            }
            summary.append(totals);
          }
          gradeChart.prepend(summary, historicalComparison(selected.values()));
        }
      } else {
        selection.append(node('li', 'No rubrics selected.'));
      }
      options.onSelection?.();
      save.disabled = saving || !entries.some(entry =>
        Boolean(saved.get(entry.id)?.bookmarked) !== selected.has(entry.id));
    }
    input.addEventListener('input', () => {
      reviewChapter = '';
      reviewBroaderTerms = undefined;
      browseOffset = 0;
      version++;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderResults, 180);
    });
    function refreshIndex() {
      indexVersion++;
      renderSelection();
      void refreshChapters();
      void renderResults();
    }
    const searchOutput = [node('h2', 'Search results'), results, pager];
    const selectionOutput = [node('h2', 'Selected rubrics'), selection, chart, gradeChart];
    panel.append(review, sourceFilterLabel, chapterLabel, chapterSummary, label,
      ...(sessionStudy ? [...selectionOutput, ...searchOutput] : [...searchOutput, ...selectionOutput]), status);
    if (!sessionStudy) panel.append(kentImport(() => {
      for (const [id, rubric] of selected) {
        if (rubric.privateKent) selected.delete(id);
      }
      refreshIndex();
    }), node('p', 'Save study list applies to built-in rubrics. Rubrics entered from a scan can be charted in this session.'), save);
    refreshTranscript();
    refreshIndex();
    container.replaceChildren(panel);
    if (!sessionStudy) container.prepend(sourceSearch.panel, kentPrivateReader(), boerickeOcrReader(), studyWorkflow());
    else panel.append(sourceSearch.panel);
    return {refreshTranscript, refreshIndex, review: reviewExcerpt, add: addRubric, addBatch: addRubrics,
      focusSearch: () => input.focus(), searchSources: terms => sourceSearch.openWith(terms, true)};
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
    consultation, repertorisation, medicines, sourcePreferences, microphoneSetup,
    close() {
      consultationRequest++;
      stopDictation();
      disposeRecording();
      disposeRecording = () => {};
      stopDictation = () => {};
    },
    clearAccount() {
      closeKent();
      kentAccount = undefined;
    },
    init(account) {
      if (account !== kentAccount) closeKent();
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

