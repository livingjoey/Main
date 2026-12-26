// The calls. Everything a guard says, hears, checks and is graded on lives here, so a new call is a new entry, not new code.
// Radio wording, limits and medical steps are samples until Beach Patrol replaces them with its own protocols.
// A call can set the time of day with time: 'morning', 'day' (midday, the default), 'golden' (golden hour), 'dusk' or 'night'. The light, the water, the sky and the truck's clock follow it.
// Dispatch is heard while you drive and never answered (Joey, Dec 25): "tone" is the call, "copy" the read back, "ack" the time out, "update" what ECC adds on the way.
const UNITS = {
  ems: { name: 'EMS (Alpha 11)', short: 'Alpha 11', kind: 'ems', eta: 85 }, fire: { name: 'West Manatee Fire', short: 'West Manatee', kind: 'fire', eta: 70 },
  sq: { name: 'Squad 11', short: 'Squad 11', kind: 'sq', eta: 60 }, mso: { name: 'Sheriff (MSO)', short: 'MSO', kind: 'law', eta: 65 }, marine: { name: 'MSO Marine', short: 'MSO Marine', eta: 95 } };
const BAGS = { air: ['Airway Kit', 'Oxygen, BVMs, masks'], aed: ['Trauma/AED Kit', 'AED, BP cuff, aspirin'], board: ['Backboard', 'Collar, straps'], can: ['Rescue tube', 'For the water'], hot: ['Hot water jug', 'For stings'], rack: ['Rescue board', 'From the roof rack, for the water'] };
// Where on scene a step is tapped. A step can say it itself with "at"; else its id decides, else the words in it.
const AT = { ppe: 'you', dive: 'ask', avpu: 'head', resp: 'head', air: 'head', pup: 'head', abc: 'neck', circ: 'neck', brea: 'chest', again: 'chest', lungs: 'chest', bp: 'arm', ox: 'arm', gluc: 'arm', foot: 'legs', cover: 'legs', cut: 'legs', ice: 'legs', hot: 'legs', epi: 'legs', walk: 'legs', home: 'legs', side: 'chest', breaths: 'head', thirty: 'head', support: 'head', ht_head: 'head', ht_neck: 'neck', ht_chest: 'chest', ht_back: 'belly', ht_belly: 'belly', ht_pelvis: 'belly', ht_arms: 'arm', ht_legs: 'legs' };
const WORDS = [['legs', /epipen|thigh|\bleg|foot|feet|ankle|knee|walk|let (him|her) go/i], ['chest', /\bcpr\b|compress|\baed\b|\bpads?\b|shock|12 lead|chest/i], ['arm', /\biv\b|\bio\b|inject|\barm|medrol|\bmag\b|epinephrine|splint/i], ['head', /breath|oxygen|mask|cpap|\bneb|albuterol|airway|suction|\bopa\b|\bnpa\b|aspirin|nitro|drink|bottle|glucose|\bhead\b|collar|mouth|swallow/i]];
const atOf = a => a.at || (a.head ? a.tab === 2 ? 'ask' : null : AT[a.id] || (a.tab === 0 ? 'look' : a.tab === 2 ? 'ask' : WORDS.find(w => w[1].test(a.t))?.[0] || 'chest'));
// What is in the Trauma/AED Kit, by compartment, from Joey's kit check demo. Each item: id, name, how many, where it sits, 1 if it gets used up.
// 2 at the end means it stays on this patient all call and gets replaced after. A plain string in a list is a heading. An id like npa-30 is one size of an npa.
const KIT = [
  { n: 'Red pack', s: 'In the lid', c: '#d3283a', items: [['cuff', 'BP cuff', 1, 'Green pouch'], ['cold', 'Small cold pack', 2, 'Orange pouch', 1], ['steth', 'Orange stethoscope', 1, 'Black pouch'], ['gluc', 'Glucometer', 1, 'Black pouch'], ['ox', 'Pulse oximeter', 1, 'Black pouch'], ['sugar', 'Oral glucose', 1, 'Black pouch', 1], ['pad4', 'Gauze pad 4x4', 1, 'Blue pouch', 1], ['band', 'Band-Aids', 6, 'Yellow pouch', 1], ['rollL', 'Large gauze roll', 2, 'Red pouch', 1], ['rollS', 'Small gauze roll', 1, 'Red pouch', 1], ['rollP', 'Packaged roll gauze', 2, 'Red pouch', 1], ['tape', 'Medical tape', 1, 'Red pouch'], ['ace', 'Elastic bandage', 1, 'Red pouch', 1]] },
  { n: 'AED', s: 'Zoll AED Plus', c: '#a8bf18', items: [['green', 'Green check in the window', 1, 'Look before you use it'], ['pads', 'Adult pads', 1, 'In the AED', 1], ['batt', 'Batteries', 1, 'In the AED'], ['pedi', 'Pediatric pads', 1, 'In the AED', 1], ['razor', 'Razor', 1, 'In the AED', 1]] },
  { n: 'Flip pocket', s: 'Opens to the right', c: '#22262e', items: [['dress', 'Trauma dressing 10x30', 1, 'On the front', 1], ['press', 'Pressure bandage', 2, 'Inside', 1], ['glove', 'Gloves, pairs', 4, 'Inside', 1], ['hemo', 'Hemostatic gauze', 1, 'Inside', 1]] },
  { n: 'Underneath', s: 'Under the AED and pocket', c: '#e8552f', items: [['cuffA', 'Adult BP cuff', 1, ''], ['pkt', 'Clear sealed packet', 1, ''], ['card', 'Patient transfer card', 1, '', 1], ['blank', 'Emergency blanket', 2, '', 1]] },
  { bag: 'air', n: 'Oxygen tank', s: 'Top row', c: '#17794c', items: [['tank', 'Oxygen tank', 1, ''], ['reg', 'Regulator and gauge', 1, 'On the tank'], ['glove2', 'Gloves, pair', 1, 'By the regulator', 1]] },
  { bag: 'air', n: 'BVMs', s: 'Middle row', c: '#2563c9', items: [['bvmA', 'Adult BVM', 1, 'Left', 2], ['bvmP', 'Pedi BVM', 1, 'Middle', 2], ['bvmI', 'Infant BVM', 1, 'Right', 2], ['wrap', 'Emergency blanket', 1, 'Beside the infant BVM', 1]] },
  { bag: 'air', n: 'Masks', s: 'Bottom left', c: '#1fa79c', items: [['nrbA', 'Adult NRB', 1, 'Left slot', 2], ['canA', 'Adult cannula', 1, 'Left slot', 2], ['nrbP', 'Pedi NRB', 1, 'Middle slot', 2], ['canP', 'Pedi cannula', 1, 'Middle slot', 2], ['nrbI', 'Infant NRB', 1, 'Right slot', 2], ['canI', 'Infant cannula', 1, 'Right slot', 2]] },
  { bag: 'air', n: 'NPAs, OPAs', s: 'Bottom right', c: '#c8762a', three: 1, items: ['NPAs, French size', ...[14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36].map(n => ['npa-' + n, 'NPA ' + n, 1, '', 2]), 'OPAs, size on the package', ...[6, 7, 8, 10, 11, 12].map(n => ['opa-' + n, 'OPA ' + n, 1, '', 2]), 'For the NPA', ['lube', 'Lubricant packet', 4, '', 1]] }];
// Items that do a step the call already has. In a call's "kit" list, a fourth value of 1 means the item is used up. Anything a call adds in its own "kit" list wins: a step id, or what you find (first with no pulse, second once it is back).
const KITDO = { glove: 'ppe', glove2: 'ppe', nrbA: 'o2', cuff: 'BP', cuffA: 'BP', ox: 'Oxygen' };
const KIDS = 'That size is for a child. This patient is an adult.', KITSAY = { tank: 'The tank is on and flowing.', reg: 'The gauge shows plenty of oxygen.', bvmA: 'Awake and breathing alone. The BVM stays close.', bvmP: KIDS, bvmI: KIDS, nrbP: KIDS, nrbI: KIDS, canP: KIDS, canI: KIDS, canA: 'This patient needs more oxygen than a cannula gives. Use the NRB.', npa: 'Awake and talking. The airway is open, so no NPA.', opa: 'An awake patient will gag on an OPA.', lube: 'That goes on an NPA. This patient does not need one.', green: 'Green check in the window. The AED is ready.', batt: 'Batteries are in and the check is green.', pads: 'Awake with a pulse. The pads stay sealed and the AED stays close.', pedi: 'Those are for children. This patient is an adult.', card: 'Vitals and times are on the card for EMS.', sugar: s => s.used.gluc ? 'Blood sugar is not low. The glucose goes back.' : 'Check the blood sugar before you give any.' };
// Universal Patient Care, Joey's flowchart of Dec 25: the first blood pressure is taken by hand. Asked once a call: answer, 1 if right, what happens.
const FIRSTBP = [['Manual cuff and stethoscope', 1, 'You hear it start and stop. A reading you can trust.'], ['Manual cuff, just feel for the pulse', 0, 'That only gives you the top number. You do it again with the stethoscope.'], ['Wait for an automatic cuff', 0, 'There is none in the kit. You take it by hand with the stethoscope.']];
// When BLS upgrades to ALS, from Joey's BLS Upgrade Decision Tree of Dec 25. Each call names the ones its patient meets in "als": must be picked, and also fine to pick.
const ALS = { pulse: ['No pulse'], bleed: ['Major bleeding'], air: ['Airway not open, or at risk'], resp: ['Not breathing well enough'], hr: ['Heart rate', 'Stays under 50 or over 130'], rr: ['Breathing rate', '8 or less, or 30 or more'], o2: ['Oxygen level', 'Under 94% while on oxygen'], bp: ['Blood pressure', 'Top under 90 or over 220, bottom over 115'], gcs: ['Less alert than normal for them'], pain: ['Severe pain, over 6', 'With changes like a fast pulse'], chest: ['Chest pain that looks cardiac'], alert: ['Stroke, STEMI, trauma or sepsis alert'] };
// Looking for hazards. On arrival each thing to look at is marked in the scene: [its name, what you see there]. At the patient's side "Look for hazards" says it all at once.
const hazards = (...look) => ({ id: 'safe', tab: 0, t: 'Look for hazards', s: 1.5, look, all: 'The scene is safe.', r: look.map(q => q[1]).join(' ') });
const SIZE = [
  { id: 'ppe', tab: 0, t: 'Put on gloves and eye protection', s: 1, r: 'Gloves and eye protection on.' },
  { id: 'npt', tab: 0, t: 'How many patients?', s: 1, r: 'One patient.' }];
// Spots on the real island. Beach spots are measured from a stand, street spots from the nearest street, in the right lane.
const lot = (n, inland, along) => W.beach(n, -inland, along), curb = (x, z, south, at) => { const q = W.road(x, z, 4, e => e.big), h = Math.cos(q.h) > 0 === south ? q.h : q.h + Math.PI; return { x: q.x - Math.cos(h) * 2.9, z: q.z + Math.sin(h) * 2.9, h, at }; };
// Which beach a stand is on, for the tower list and the radio.
const beachOf = n => n === 1 ? 'Manatee Beach' : n < 5 ? 'Cortez Beach' : 'Coquina Beach';
// Airway sizing: hold it to the face, and only a size that fits goes in. Each call sets its own patient's smallest and biggest fit in "fit".
const sizeUp = (s, id, how, fits) => { const [kind, n] = id.split('-'), [lo, hi] = s.call.fit[kind]; return Object.keys(s.used).some(k => k.startsWith(kind + '-')) ? ['One is already in.'] : +n < lo ? [`Too short, measured from the ${how}. Try a bigger one.`] : +n > hi ? [`Too long, measured from the ${how}. Try a smaller one.`] : fits; };
// How many NPAs are in, and whether the airway is ready for 30 to 2 breaths: an OPA, or an NPA on both sides (Joey's cardiac arrest chart, Dec 25).
const npas = s => Object.keys(s.used).filter(k => k.startsWith('npa-')).length, airwayIn = s => npas(s) > 1 || Object.keys(s.used).some(k => k.startsWith('opa-'));
const CALLS = {
  drown: {
    name: 'Man out of the water', place: 'Coquina Beach, Stand 8', blurb: 'Not breathing. Red lights, one careless walker and soft sand on the way.', level: 'Hard', clock: 851,
    start: curb(143, 659, true, 'Cortez Beach'), spot: { ...lot(8, 7, 10), r: 7 }, pt: lot(8, -17, 12),
    tone: 'Squad 4, respond to Coquina Beach, Stand 8. Caller reports a man pulled from the water, not breathing.',
    copy: 'Squad 4 copies. Coquina Beach, Stand 8, man out of the water, not breathing. Responding from Cortez Beach.',
    ack: 'Squad 4, copy. Time out fourteen twelve.',
    update: 'Squad 4, update. Stand 8 has him on the sand now, no CPR yet.', need: ['ems'], fine: ['fire', 'sq', 'mso'],
    bags: ['air', 'aed'], arrive: "Stand 8 guard: He's not breathing. I just got him up the beach!",
    who: { shirt: '#1f7fbf', lying: true }, title: 'Man, about 50, lying on the sand',
    acts: [
      hazards(['Water', 'Dry sand, no waves reaching you.'], ['Crowd', 'The crowd is standing back.']), ...SIZE,
      { id: 'dive', tab: 0, t: 'Did he dive or hit his head?', s: 1.5, r: 'His wife says no. He was swimming, then went under.' },
      { id: 'avpu', tab: 1, t: 'Tap and shout', s: 1.5, r: 'No response at all.' },
      { id: 'abc', tab: 1, t: 'Open airway, check breathing and pulse', s: 3, r: 'Not breathing. No pulse.', r2: 'Pulse is back, 88. He is taking slow breaths. The pads stay on.', set: { Breathing: 'None', Pulse: 'None' }, set2: { Breathing: '8, slow', Pulse: '88' } },
      { id: 'bp', tab: 1, t: 'Take a blood pressure', s: 6, r: 'No reading. With no pulse there is nothing to measure.', bad: ['Took a blood pressure during cardiac arrest', 'It cost six seconds without CPR. Save it for after the pulse is back.', 8], r2: 'BP 102 over 64.', set2: { BP: '102/64' } },
      { id: 'lungs', tab: 1, t: 'Listen to lung sounds', bag: 'aed', s: 2, r: 'Slow breaths, wet on both sides.', if: s => s.back, no: 'No breath sounds. He is not breathing.' },
      { id: 'hx', tab: 2, t: 'Ask his wife about his health', s: 2, r: 'He is 54, takes a blood pressure pill, no allergies. Under for about three minutes.' },
      { id: 'side', tab: 3, t: 'Roll him to drain the water', s: 5, r: 'A little water runs out. Nothing changes.', bad: ['Tried to drain water', 'Draining the lungs does not work and delays breaths and CPR.', 15] },
      { id: 'breaths', tab: 3, t: 'Give 2 breaths, BVM and oxygen', bag: 'air', s: 3, r: 'Chest rises twice. Oxygen is flowing.' },
      { id: 'cpr', tab: 3, t: 'Start CPR', game: 'cpr', r: 'One round done. Stand 8 guard takes over compressions.' },
      { id: 'aed', tab: 3, t: 'Put on the AED', bag: 'aed', s: 4, game: 'aed', r: () => (CALLS.drown.shocked ? 'One shock given.' : 'No shock advised.') + ' Compressions are going again.' },
      { id: 'thirty', tab: 3, t: 'CPR with breaths, 30 to 2', bag: 'air', s: 4, r: 'Thirty compressions, two breaths. His chest rises each time.', if: s => s.done.cpr && airwayIn(s), no: 'Start CPR, then put in an OPA, or an NPA on both sides. They are in the Airway Kit.' },
      { id: 'warm', tab: 3, t: 'Take off wet clothes, dry and warm him', s: 3, r: 'Wet shirt off, dried, emergency blanket on.', if: s => s.back, no: 'CPR comes first. Do this once his pulse is back.' },
      { id: 'support', tab: 3, t: 'Keep helping him breathe', bag: 'air', s: 2, r: 'You match his breaths with the bag. His color is better.', if: s => s.back, no: 'He has no pulse. He needs CPR.' }],
    fit: { npa: [28, 32], opa: [10, 10] }, // samples until this patient's measurements are set
    kit: { blank: 'warm', wrap: 'warm', bvmA: s => s.back ? 'support' : s.done.breaths ? 'thirty' : 'breaths', nrbA: ['He is not breathing. A mask alone does nothing. Use the BVM.', 'He is breathing too slowly for a mask alone. Keep using the BVM.'], canA: ['He is not breathing. Use the BVM.', 'He is breathing too slowly for a cannula. Keep using the BVM.'], opa: (s, id) => sizeUp(s, id, 'corner of his mouth to his jaw', s.back ? ['He is breathing now and may gag. Leave it out.'] : ['It fits and it is in. It keeps his tongue out of the way.', 0, 0, 1]), npa: (s, id) => npas(s) > 1 ? ['Both sides are in.'] : sizeUp({ ...s, used: {} }, id, 'nostril to his earlobe', s.used.lube ? [npas(s) || Object.keys(s.used).some(k => k.startsWith('opa-')) ? 'It fits and it is in. His airway stays open.' : 'It fits and one side is in. Put one in the other side too.', 0, 0, 1] : ['Good size. Put lubricant on it first.']), lube: ['Lubricant is ready for the NPA.', 0, 0, 1], cuff: 'bp', cuffA: 'bp', pads: 'aed', razor: ['His chest is bare. The pads will stick without it.'], ox: ['No reading. With no pulse there is nothing to measure.', 'Oxygen 94 percent with the bag-mask.', { Oxygen: '94%' }], steth: 'lungs', gluc: ['That can wait. He has no pulse.', 'Blood sugar 126.'], sugar: ['He is not awake. Nothing goes in his mouth.'] },
    back: s => s.done.aed && s.done.cpr && s.done.breaths && s.done.thirty, backAfter: 7, backSay: 'Partner: Two minutes of CPR done. Check a pulse.',
    next: s => !s.done.ppe ? 'Gloves first.' : !s.done.safe ? 'Look around. Is it safe here?' : !s.done.avpu ? 'See if he responds.' : !s.done.abc ? 'Airway, breathing, pulse.' : !s.done.breaths ? 'He drowned, so he needs air. Two breaths with oxygen.' : !s.done.cpr ? 'No pulse. Start CPR.' : !s.done.aed ? 'Get the AED on him.' : !airwayIn(s) ? 'Open the Airway Kit. He needs an OPA, or an NPA on both sides.' : !s.done.thirty ? 'Now CPR with breaths, 30 to 2.' : !s.back ? 'Keep CPR going a little longer.' : !s.recheck ? 'Check his breathing and pulse again.' : !s.done.support ? 'Keep helping him breathe.' : !s.done.warm ? 'He is wet. Dry him off and warm him.' : !s.done.lungs ? 'Listen to his lungs.' : !s.req.ems ? 'We still need EMS. Use the radio.' : !s.done.als ? 'Do the ALS upgrade check under Radio.' : 'Nice work. Watch him until EMS gets here.',
    ready: s => s.recheck && s.done.support && s.done.warm,
    order: [['abc', 'breaths', 'Checked breathing and pulse before treating', 'You need to know what is missing before you treat it.', 10], ['breaths', 'aed', 'Gave breaths before the AED', 'In a drowning the heart stopped from lack of oxygen. Air and CPR come first, and the AED never delays them.', 12], ['cpr', 'aed', 'Started CPR before the AED', 'Do not hold CPR while you set up the AED.', 12]],
    als: s => [[s.back ? 'resp' : 'pulse'], ['pulse', 'air', 'resp', 'rr', 'gcs']],
    must: [['avpu', 'Checked for a response', 'It is the first check on any patient.', 8], ['dive', 'Asked about a dive or head injury', 'A dive or a hit would mean protecting the neck.', 5], ['hx', 'Got his history', 'EMS will ask for age, medicines and time under water.', 5], ['lungs', 'Listened to lung sounds', 'Vital signs, lung sounds and where it hurts are the least you check on every patient.', 8], ['als', 'Checked if the patient needs ALS', 'Ask for ALS as early as you can. The upgrade check under Radio tells you when.', 5], ['thirty', 'Gave 30 to 2 breaths with an OPA or two NPAs', 'The airway needs an OPA, or an NPA on both sides, while you give breaths.', 10], ['warm', 'Dried him and kept him warm', 'Wet clothes come off as soon as his pulse is back.', 6]],
    get report() { return [['54 year old man, under water about three minutes', 1], ['No pulse and no breathing when we got there', 1], [`Breaths with oxygen, CPR, AED gave ${this.shocked ? 'one' : 'no'} shock`, 1], ['Pulse is back, 88, breathing about 8', 1], ['Blood pressure pill, no allergies', 1], ['The beach was busy today', 0], ['He probably had a heart attack', 0], ['He is fine now', 0]]; } },
  chest: {
    name: 'Chest pain at the cafe', place: 'Manatee Beach, Stand 1', blurb: 'Starts in the driver\u2019s seat. Awake and scared: ask the right questions and watch for two traps.', level: 'Medium', cab: true, clock: 500, time: 'morning',
    start: curb(-530, -1600, false, 'Gulf Drive, by 27th Street'), spot: { ...lot(1, 24, -34), r: 8 }, pt: lot(1, 12, -22),
    tone: 'Squad 4, respond to Manatee Beach, near Stand 1. Woman, sixty two, chest pain, awake and breathing.',
    copy: 'Squad 4 copies. Manatee Beach near Stand 1, 62 year old woman, chest pain. Responding from 27th Street.',
    ack: 'Squad 4, copy. Time out fifteen forty.',
    update: 'Squad 4, update. Caller says she is sweating and short of breath.', need: ['ems'], fine: ['fire'],
    bags: ['air', 'aed'], arrive: 'Patient: It feels like someone is sitting on my chest.',
    who: { shirt: '#f07fa0', lying: false }, title: 'Woman, 62, sitting in the shade',
    acts: [
      hazards(['Ground', 'Shaded and flat.'], ['Crowd', 'People are giving her room.']), ...SIZE,
      { id: 'avpu', tab: 1, t: 'Talk to her, is she alert?', s: 1.5, r: 'Alert. She knows her name, the day and where she is.' },
      { id: 'abc', tab: 1, t: 'Airway, breathing, pulse and skin', s: 3, r: 'Airway clear. Breathing fast, 24. Pulse 104. Skin pale and sweaty.', set: { Breathing: '24', Pulse: '104' } },
      { id: 'bp', tab: 1, t: 'Blood pressure and oxygen level', bag: 'aed', s: 4, r: 'BP 92 over 58. Oxygen 88 percent on room air.', set: { BP: '92/58', Oxygen: '88%' } },
      { id: 'lungs', tab: 1, t: 'Listen to lung sounds', bag: 'aed', s: 2, r: 'Clear on both sides.' },
      { id: 'onset', tab: 2, t: 'When did it start?', s: 1.5, r: '"Twenty minutes ago, walking back from the water."' },
      { id: 'feel', tab: 2, t: 'What does it feel like? Does it move?', s: 1.5, r: '"Pressure. It goes into my left arm. Eight out of ten."' },
      { id: 'allergy', tab: 2, t: 'Any allergies?', s: 1.5, r: '"Penicillin. Aspirin is fine, no bleeding problems."' },
      { id: 'hx', tab: 2, t: 'Medicines and health history?', s: 1.5, r: '"I had a stent two years ago. I carry nitroglycerin."' },
      { id: 'pos', tab: 3, t: 'Keep her resting, sitting how she likes', s: 1.5, r: 'She leans back and her breathing eases a little.' },
      { id: 'o2', tab: 3, t: 'Give oxygen', bag: 'air', s: 2, r: 'Oxygen on. Her level climbs to 95 percent.', set: { Oxygen: '95%' } },
      { id: 'asa', tab: 3, t: 'Have her chew aspirin', bag: 'aed', s: 2, r: 'She chews the aspirin.' },
      { id: 'nitro', tab: 3, t: 'Help her take her nitroglycerin', s: 2, r: 'She gets dizzy. BP drops to 74 over 40. You lay her back.', set: { BP: '74/40' }, bad: ['Gave nitroglycerin with a low blood pressure', 'Her top number was 92. Nitroglycerin drops it further.', 30, 1] },
      { id: 'walk', tab: 3, t: 'Walk her to the truck', s: 3, r: 'Three steps in she nearly faints. You sit her back down.', bad: ['Made a chest pain patient walk', 'Walking makes the heart work harder. Bring the help to her.', 25, 1] },
      { id: 'aed', tab: 3, t: 'Keep the AED beside her', bag: 'aed', s: 1, r: 'AED is open and next to her, just in case.' }],
    kit: { green: 'aed', steth: 'lungs', gluc: ['Blood sugar 118.'] },
    next: s => !s.done.ppe ? 'Gloves first.' : !s.done.safe ? 'Look around. Is it safe here?' : !s.done.avpu ? 'Talk to her first.' : !s.done.abc ? 'Airway, breathing, pulse, skin.' : !s.done.bp ? 'Get a blood pressure and an oxygen level.' : !s.done.o2 ? 'Her oxygen is low.' : !s.done.lungs ? 'Listen to her lungs.' : !s.done.pos ? 'Keep her still and comfortable.' : !s.done.allergy ? 'Ask about allergies before you give anything.' : !s.done.asa ? 'Aspirin, since she can have it.' : !s.done.hx ? 'Ask about her health history.' : !s.done.onset ? 'EMS will want to know when it started.' : !s.req.ems ? 'We still need EMS. Use the radio.' : !s.done.als ? 'Do the ALS upgrade check under Radio.' : 'Nice work. Watch her until EMS gets here.',
    ready: s => s.done.abc && s.done.bp && s.done.o2 && s.done.asa && s.done.hx && s.done.onset,
    order: [['allergy', 'asa', 'Asked about allergies before aspirin', 'Some people cannot take it. Always ask first.', 25, 1], ['abc', 'hx', 'Checked airway, breathing and pulse before the long questions', 'Anything that can kill her quickly gets checked first.', 10]],
    als: s => [['chest'], ['pain', ...(s.done.nitro ? ['bp'] : [])]],
    must: [['avpu', 'Checked if she was alert', 'It tells you how much time you have.', 8], ['feel', 'Asked what the pain feels like and where it goes', 'Pressure into the left arm points to the heart.', 6], ['pos', 'Kept her resting', 'Rest lowers the work on her heart.', 8], ['aed', 'Kept the AED next to her', 'Chest pain can turn into cardiac arrest.', 6], ['lungs', 'Listened to lung sounds', 'Vital signs, lung sounds and where it hurts are the least you check on every patient.', 8], ['als', 'Checked if the patient needs ALS', 'Ask for ALS as early as you can. The upgrade check under Radio tells you when.', 5]],
    report: [['62 year old woman, chest pressure into the left arm, 8 of 10', 1], ['Started 20 minutes ago while walking', 1], ['BP 92/58, pulse 104, oxygen was 88 percent', 1], ['Oxygen on, aspirin given', 1], ['Stent two years ago, allergic to penicillin', 1], ['She is probably just hot', 0], ['She had a sandwich from the cafe', 0], ['No history of anything', 0]] },
  gulf: {
    name: 'Kayak over in the Gulf', place: 'One mile off Coquina Beach', blurb: 'Take the jet ski out past the swimmers, find him, bring him in.', level: 'Hard', water: true, unit: 'Ski 4', time: 'golden',
    start: { ...W.surf(8, 7, 26), h: Math.atan2(...W.stands[7].out), at: 'Coquina Beach, Stand 8' }, spot: { ...W.beach(8, 1690, 260), r: 11 }, land: { ...W.surf(8, 5, 10), r: 9 }, pt: W.surf(8, -10, 10),
    tone: 'Ski 4, respond one mile west of Coquina Beach, Stand 8. Overturned kayak, one man in the water, holding on.',
    copy: 'Ski 4 copies. One mile west of Coquina Stand 8, overturned kayak, one man in the water. Responding.',
    ack: 'Ski 4, copy. Time out thirteen twenty.',
    update: 'Ski 4, update. Caller on a boat says he let go of the kayak and went under once. He is tired and coughing.', need: ['ems'], fine: ['marine', 'sq', 'fire'],
    pickup: [
      { t: 'How do you come in?', ok: 'Came in slowly and stopped short of him', no: 'Came in badly on a person in the water', why: 'Come in slowly, keep him on the side you can see, and have the engine off before he can reach the ski.', pts: 20, crit: 1, a: [['Slow down early, engine off beside him', 1, 'He grabs the sled handle.'], ['Fast, then turn hard next to him', 0, 'Your wake goes over his head.'], ['Come straight at him, engine running', 0, 'He has to push off the front of the ski.']] },
      { t: 'What first?', ok: 'Gave him something that floats first', no: 'Did not give him something that floats first', why: 'He is worn out. Give him a rescue tube or life jacket before anything else.', pts: 12, a: [['Pass him the rescue tube', 1, 'He holds the tube and catches his breath.'], ['Ask him to climb on by himself', 0, 'He slips off, too tired to climb.'], ['Go and get the kayak', 0, 'He drifts away from you. The kayak can wait.']] },
      { t: 'How does he ride in?', ok: 'Brought him in on the sled, face up, held on', no: 'Moved him in an unsafe way', why: 'On the sled you can see his face and he cannot fall off.', pts: 15, a: [['On the sled, face up, holding the handles', 1, 'He is on the sled. You can see his face.'], ['Towed behind on a rope', 0, 'He swallows more water. You stop and put him on the sled.'], ['Sitting behind you, no life jacket', 0, 'He nearly slides off. You stop and put him on the sled.']] }],
    aboard: 'Patient: I swallowed a lot of water. I just could not hold on.', back2: 'Coquina Beach, Stand 8', landed: ['Ski 4 is back on the beach at Coquina Stand 8', 'awake and coughing'], // said once you are back: where you are, then how the patient is
    bags: ['air', 'aed'], arrive: 'Stand 8 guard: I have your kits. He looks pale.',
    who: { shirt: '#ff8a3c', lying: false }, title: 'Man, about 35, coughing',
    acts: [
      hazards(['Water', 'He is up on dry sand, away from the waves.'], ['Crowd', 'The crowd is standing back.']), ...SIZE,
      { id: 'dive', tab: 0, t: 'Did he hit his head?', s: 1.5, r: '"No. A wave rolled me over and I could not get back in."' },
      { id: 'avpu', tab: 1, t: 'Talk to him, is he alert?', s: 1.5, r: 'Alert but worn out. He knows his name and the day.' },
      { id: 'abc', tab: 1, t: 'Airway, breathing, pulse and skin', s: 3, r: 'Airway open. Breathing 26, wet cough. Pulse 112. Skin cool and pale.', set: { Breathing: '26, wet', Pulse: '112' } },
      { id: 'bp', tab: 1, t: 'Blood pressure and oxygen level', bag: 'aed', s: 4, r: 'BP 128 over 78. Oxygen 89 percent on room air.', set: { BP: '128/78', Oxygen: '89%' } },
      { id: 'lungs', tab: 1, t: 'Listen to lung sounds', bag: 'aed', s: 2, r: 'Wet crackles on both sides.' },
      { id: 'under', tab: 2, t: 'Did he go under? For how long?', s: 1.5, r: '"Once, maybe ten seconds. I breathed some in."' },
      { id: 'long', tab: 2, t: 'How long was he in the water?', s: 1.5, r: '"Forty minutes, I think. I was holding the kayak."' },
      { id: 'hx', tab: 2, t: 'Medicines, allergies, health history?', s: 1.5, r: '"I had asthma as a kid. No medicines, no allergies."' },
      { id: 'pos', tab: 3, t: 'Let him sit up, however he breathes best', s: 1.5, r: 'He leans forward and the cough eases a little.' },
      { id: 'o2', tab: 3, t: 'Give oxygen', bag: 'air', s: 2, r: 'Oxygen on. His level climbs to 95 percent.', set: { Oxygen: '95%' } },
      { id: 'warm', tab: 3, t: 'Dry him off and cover him', s: 2, r: 'Wet shirt off, towels around him. He stops shivering.' },
      { id: 'again', tab: 3, t: 'Check his breathing again', s: 2, r: 'Breathing 22, still a wet cough. He needs to be watched.', set: { Breathing: '22, wet' } },
      { id: 'drink', tab: 3, t: 'Have him drink a bottle of water', s: 3, r: 'He coughs it back up and his breathing gets worse for a minute.', bad: ['Gave a drink to a man who is coughing up water', 'He could choke or vomit. Nothing by mouth until EMS has seen him.', 12] },
      { id: 'home', tab: 3, t: 'He feels better, let him go', s: 2, r: 'He stands, coughs hard and has to sit back down.', bad: ['Tried to let a near-drowning patient leave', 'Anyone who breathed in water and is still coughing can get worse for hours. EMS has to see him.', 30, 1] }],
    kit: { blank: 'warm', wrap: 'warm', steth: 'lungs', gluc: ['Blood sugar 104.'] },
    next: s => !s.done.ppe ? 'Gloves first.' : !s.done.safe ? 'Look around. Is it safe here?' : !s.done.avpu ? 'Talk to him first.' : !s.done.abc ? 'Airway, breathing, pulse, skin.' : !s.done.bp ? 'Get a blood pressure and an oxygen level.' : !s.done.o2 ? 'His oxygen is low.' : !s.done.lungs ? 'Listen to his lungs.' : !s.done.pos ? 'Let him sit up.' : !s.done.under ? 'Ask if he went under.' : !s.done.warm ? 'He is wet and cold.' : !s.done.hx ? 'Ask about his health history.' : !s.done.again ? 'Check his breathing again. It can change.' : !s.req.ems ? 'We still need EMS. Use the radio.' : !s.done.als ? 'Do the ALS upgrade check under Radio.' : 'Nice work. Watch him until EMS gets here.',
    ready: s => s.done.abc && s.done.bp && s.done.o2 && s.done.under && s.done.hx && s.done.again,
    order: [['abc', 'hx', 'Checked airway, breathing and pulse before the long questions', 'Anything that can kill him quickly gets checked first.', 10], ['o2', 'warm', 'Oxygen before blankets', 'Low oxygen is the bigger danger.', 6]],
    als: () => [['air'], ['resp']],
    must: [['avpu', 'Checked if he was alert', 'It tells you how much time you have.', 8], ['dive', 'Asked about a head injury', 'A hit would mean protecting the neck.', 5], ['pos', 'Let him sit up to breathe', 'Lying flat makes a wet cough harder.', 6], ['warm', 'Dried him and kept him warm', 'Forty minutes in the water takes heat even in Florida.', 6], ['long', 'Asked how long he was in the water', 'EMS will want to know.', 5], ['lungs', 'Listened to lung sounds', 'Vital signs, lung sounds and where it hurts are the least you check on every patient.', 8], ['als', 'Checked if the patient needs ALS', 'Ask for ALS as early as you can. The upgrade check under Radio tells you when.', 5]],
    report: [['35 year old man, kayak rolled, 40 minutes in the water', 1], ['Went under once and breathed in water', 1], ['Oxygen was 89 percent, 95 now on oxygen', 1], ['Breathing 22 with a wet cough, pulse 112', 1], ['Asthma as a child, no medicines, no allergies', 1], ['He is fine, just tired', 0], ['The kayak is orange', 0], ['He probably drank too much', 0]] },
  // {P} is the full place and {S} the short one, filled in once you pick your tower.
  atv: {
    name: 'UTV beach call', place: 'Pick your tower', blurb: 'Start at any stand, patrol the sand in the UTV, then drive to a sting that turns serious.', level: 'Medium', atv: true, unit: 'UTV 4',
    tone: 'UTV 4, respond to {P}. Woman stung by a stingray, foot injury, awake.',
    copy: 'UTV 4 copies. {P}, woman with a stingray sting, awake. Responding on the sand.',
    ack: 'UTV 4, copy. Time out fifteen ten.',
    update: 'UTV 4, update. Caller says her lips are swelling and she feels faint.', need: ['ems'], fine: ['sq', 'fire'],
    bags: ['air', 'aed', 'hot'], arrive: 'Patient: My foot is on fire, and my throat feels tight.',
    who: { shirt: '#2fae8f', lying: false }, title: 'Woman, 28, stung on the foot',
    acts: [
      hazards(['Water', 'She is out of the water on flat sand.'], ['Crowd', 'People are giving her room.']), ...SIZE,
      { id: 'avpu', tab: 1, t: 'Talk to her, is she alert?', s: 1.5, r: 'Alert, scared, and speaking in short sentences.' },
      { id: 'abc', tab: 1, t: 'Airway, breathing, pulse and skin', s: 3, r: 'Lips swollen, wheezing, 26 breaths. Pulse 118. Hives on her arms and neck.', r2: '', set: { Breathing: '26, wheeze', Pulse: '118' } },
      { id: 'bp', tab: 1, t: 'Blood pressure and oxygen level', bag: 'aed', s: 4, r: 'BP 94 over 60. Oxygen 91 percent on room air.', set: { BP: '94/60', Oxygen: '91%' } },
      { id: 'lungs', tab: 1, t: 'Listen to lung sounds', bag: 'aed', s: 2, r: s => s.done.epi ? 'Only a soft wheeze now.' : 'Wheezing on both sides.' },
      { id: 'foot', tab: 1, t: 'Look at the wound', s: 2, r: 'A small cut on top of her foot, oozing. No barb in it.' },
      { id: 'allergy', tab: 2, t: 'Any allergies?', s: 1.5, r: '"Bee stings. I carry an EpiPen, it is in my beach bag."' },
      { id: 'when', tab: 2, t: 'When did it happen?', s: 1.5, r: '"Ten minutes ago. The swelling started just now."' },
      { id: 'hx', tab: 2, t: 'Medicines and health history?', s: 1.5, r: '"Just the EpiPen. No heart problems."' },
      { id: 'epi', tab: 3, t: 'Help her use her own EpiPen', s: 3, r: 'Into the outer thigh, held in place. In a minute the wheeze is softer.', set: { Breathing: '20', Pulse: '110' } },
      { id: 'o2', tab: 3, t: 'Give oxygen', bag: 'air', s: 2, r: 'Oxygen on. Her level climbs to 97 percent.', set: { Oxygen: '97%' } },
      { id: 'pos', tab: 3, t: 'Keep her resting, no standing up', s: 1.5, r: 'She stays put and breathes easier.' },
      { id: 'hot', tab: 3, t: 'Put the foot in hot water, as hot as she can stand', bag: 'hot', s: 3, r: 'You test the water first. The pain starts to drop.' },
      { id: 'cover', tab: 3, t: 'Cover the cut with gauze and tape', bag: 'aed', s: 3, r: 'Clean gauze over the cut, taped down. The oozing stops.', if: s => s.done.foot && s.done.hot, no: 'Look at the wound and get it in hot water first. Then cover it.' },
      { id: 'ice', tab: 3, t: 'Put ice on the foot', s: 2, r: 'The pain gets worse.', bad: ['Put ice on a stingray sting', 'Heat eases stingray pain. Cold does not.', 8] },
      { id: 'cut', tab: 3, t: 'Squeeze the wound to get the venom out', s: 3, r: 'She yells, and it bleeds more.', bad: ['Squeezed the wound', 'It does not remove venom and makes the wound worse.', 12] },
      { id: 'walk', tab: 3, t: 'Walk her up to the parking lot', s: 3, r: 'She nearly passes out. You sit her back down.', bad: ['Made a patient with a severe reaction walk', 'Standing up can drop her blood pressure fast. Bring the help to her.', 25, 1] }],
    kit: { cold: 'ice', pad4: 'cover', rollS: 'cover', rollP: 'cover', steth: 'lungs', gluc: ['Blood sugar 98.'] },
    next: s => !s.done.ppe ? 'Gloves first.' : !s.done.safe ? 'Look around. Is it safe here?' : !s.done.avpu ? 'Talk to her first.' : !s.done.abc ? 'Airway, breathing, pulse, skin.' : !s.done.allergy ? 'Swollen lips and hives. Ask about allergies.' : !s.done.epi ? 'This is a severe reaction. She has her own EpiPen.' : !s.done.o2 ? 'Get her on oxygen.' : !s.done.bp ? 'Get a blood pressure and an oxygen level.' : !s.done.lungs ? 'Listen to her lungs.' : !s.done.pos ? 'Keep her down and resting.' : !s.done.foot ? 'Now look at the foot.' : !s.done.hot ? 'Hot water for the pain.' : !s.done.when ? 'Ask when it happened.' : !s.req.ems ? 'We still need EMS. Use the radio.' : !s.done.als ? 'Do the ALS upgrade check under Radio.' : 'Nice work. Watch her breathing until EMS gets here.',
    ready: s => s.done.abc && s.done.epi && s.done.o2 && s.done.bp && s.done.hot,
    order: [['abc', 'foot', 'Checked her breathing before the foot', 'The foot hurts, but the airway is what can kill her.', 12], ['epi', 'hot', 'EpiPen before hot water', 'Treat the severe reaction first, then the pain.', 20, 1], ['allergy', 'epi', 'Asked about allergies before the EpiPen', 'Make sure it is hers and that she has used one before.', 6]],
    als: () => [['air'], ['resp', 'pain']],
    must: [['avpu', 'Checked if she was alert', 'It tells you how much time you have.', 6], ['foot', 'Looked at the wound', 'You need to know if a barb is still in it.', 6], ['pos', 'Kept her resting', 'Standing can drop her blood pressure.', 8], ['when', 'Asked when it happened', 'EMS will want the time.', 5], ['lungs', 'Listened to lung sounds', 'Vital signs, lung sounds and where it hurts are the least you check on every patient.', 8], ['als', 'Checked if the patient needs ALS', 'Ask for ALS as early as you can. The upgrade check under Radio tells you when.', 5]],
    report: [['28 year old woman, stingray sting on the foot, 10 minutes ago', 1], ['Lips swelling, hives and wheezing', 1], ['BP 94/60, oxygen was 91 percent', 1], ['Her own EpiPen used, oxygen on', 1], ['Allergic to bee stings, no other history', 1], ['She stepped on a shell', 0], ['It only hurts a little', 0], ['She can walk to the UTV', 0]] }
};
