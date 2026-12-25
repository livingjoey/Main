// The calls. Everything a guard says, hears, checks and is graded on lives here, so a new call is a new entry, not new code.
// Radio wording, limits and medical steps are samples until Beach Patrol replaces them with its own protocols.
const UNITS = {
  ems: { name: 'EMS (Alpha 11)', short: 'Alpha 11', kind: 'ems', eta: 85 }, fire: { name: 'West Manatee Fire', short: 'West Manatee', kind: 'fire', eta: 70 },
  sq: { name: 'Squad 11', short: 'Squad 11', kind: 'sq', eta: 60 }, mso: { name: 'Sheriff (MSO)', short: 'MSO', kind: 'law', eta: 65 }, marine: { name: 'MSO Marine', short: 'MSO Marine', eta: 95 } };
const BAGS = { air: ['Airway Kit', 'Oxygen, bag-mask'], aed: ['Trauma/AED Kit', 'AED, BP cuff, aspirin'], board: ['Backboard', 'Collar, straps'], can: ['Rescue tube', 'For the water'], hot: ['Hot water jug', 'For stings'] };
const TABS = ['Size up', 'Check', 'Ask', 'Treat', 'Radio'];
const SIZE = [
  { id: 'ppe', tab: 0, t: 'Put on gloves and eye protection', s: 1, r: 'Gloves and eye protection on.' },
  { id: 'npt', tab: 0, t: 'How many patients?', s: 1, r: 'One patient.' }];
const CALLS = {
  drown: {
    name: 'Man out of the water', place: 'Coquina Beach, Stand 8', blurb: 'Not breathing. Red lights, one careless walker and soft sand on the way.', level: 'Hard',
    start: { x: 7, z: -535, h: 0, at: 'Manatee Beach' }, spot: { x: -14, z: 431, r: 6 }, pt: { x: -30, z: 446 }, via: [[7, -535], [7, 409], [-12, 415], [-14, 431]],
    tone: 'Squad 4, respond to Coquina Beach, Stand 8. Caller reports a man pulled from the water, not breathing.',
    reply: [['Squad 4 copies. Coquina Beach, Stand 8, man out of the water, not breathing. Responding from Manatee Beach.', 2], ['Squad 4 en route.', 1], ['Squad 4 copies. Cortez Beach, Stand 4, responding.', 0]],
    ack: 'Squad 4, copy. Time out fourteen twelve.', fix: 'Squad 4, negative. Coquina Beach, Stand 8. Eight.',
    update: 'Squad 4, update. Stand 8 has him on the sand now, no CPR yet. What do you need?', need: ['ems'], fine: ['fire', 'sq', 'mso'],
    bags: ['air', 'aed'], arrive: "Stand 8 guard: He's not breathing. I just got him up the beach!",
    who: { shirt: '#1f7fbf', lying: true }, title: 'Man, about 50, lying on the sand',
    acts: [
      { id: 'safe', tab: 0, t: 'Look for hazards', s: 1.5, r: 'Dry sand, no waves reaching you. The crowd is standing back.' }, ...SIZE,
      { id: 'dive', tab: 0, t: 'Did he dive or hit his head?', s: 1.5, r: 'His wife says no. He was swimming, then went under.' },
      { id: 'avpu', tab: 1, t: 'Tap and shout', s: 1.5, r: 'No response at all.' },
      { id: 'abc', tab: 1, t: 'Open airway, check breathing and pulse', s: 3, r: 'Not breathing. No pulse.', r2: 'Pulse is back, 88. He is taking slow breaths.', set: { Breathing: 'None', Pulse: 'None' }, set2: { Breathing: '8, slow', Pulse: '88' } },
      { id: 'bp', tab: 1, t: 'Take a blood pressure', s: 6, r: 'No reading. With no pulse there is nothing to measure.', bad: ['Took a blood pressure during cardiac arrest', 'It cost six seconds without CPR. Save it for after the pulse is back.', 8], r2: 'BP 102 over 64.', set2: { BP: '102/64' } },
      { id: 'hx', tab: 2, t: 'Ask his wife about his health', s: 2, r: 'He is 54, takes a blood pressure pill, no allergies. Under for about three minutes.' },
      { id: 'side', tab: 3, t: 'Roll him to drain the water', s: 5, r: 'A little water runs out. Nothing changes.', bad: ['Tried to drain water', 'Draining the lungs does not work and delays breaths and CPR.', 15] },
      { id: 'breaths', tab: 3, t: 'Give 2 breaths, bag-mask and oxygen', bag: 'air', s: 3, r: 'Chest rises twice. Oxygen is flowing.' },
      { id: 'cpr', tab: 3, t: 'Start CPR', game: 'cpr', r: 'One round done. Stand 8 guard takes over compressions.' },
      { id: 'aed', tab: 3, t: 'Put on the AED', bag: 'aed', s: 4, r: 'AED: No shock advised. Continue CPR.' },
      { id: 'support', tab: 3, t: 'Keep helping him breathe', bag: 'air', s: 2, r: 'You match his breaths with the bag. His color is better.', if: s => s.back, no: 'He has no pulse. He needs CPR.' }],
    back: s => s.done.aed && s.done.cpr && s.done.breaths, backAfter: 7, backSay: 'Partner: Two minutes of CPR done. Check him again.',
    next: s => !s.done.ppe ? 'Gloves first.' : !s.done.safe ? 'Look around. Is it safe here?' : !s.done.avpu ? 'See if he responds.' : !s.done.abc ? 'Airway, breathing, pulse.' : !s.done.breaths ? 'He drowned, so he needs air. Two breaths with oxygen.' : !s.done.cpr ? 'No pulse. Start CPR.' : !s.done.aed ? 'Get the AED on him.' : !s.back ? 'Keep CPR going a little longer.' : !s.recheck ? 'Check his breathing and pulse again.' : !s.done.support ? 'Keep helping him breathe.' : !s.req.ems ? 'We still need EMS. Use the radio.' : 'Nice work. Watch him until EMS gets here.',
    ready: s => s.recheck && s.done.support,
    order: [['abc', 'breaths', 'Checked breathing and pulse before treating', 'You need to know what is missing before you treat it.', 10], ['breaths', 'aed', 'Gave breaths before the AED', 'In a drowning the heart stopped from lack of oxygen. Air and CPR come first, and the AED never delays them.', 12], ['cpr', 'aed', 'Started CPR before the AED', 'Do not hold CPR while you set up the AED.', 12]],
    must: [['avpu', 'Checked for a response', 'It is the first check on any patient.', 8], ['dive', 'Asked about a dive or head injury', 'A dive or a hit would mean protecting the neck.', 5], ['hx', 'Got his history', 'EMS will ask for age, medicines and time under water.', 5]],
    report: [['54 year old man, under water about three minutes', 1], ['No pulse and no breathing when we got there', 1], ['Breaths with oxygen, CPR, AED gave no shock', 1], ['Pulse is back, 88, breathing about 8', 1], ['Blood pressure pill, no allergies', 1], ['The beach was busy today', 0], ['He probably had a heart attack', 0], ['He is fine now', 0]] },
  chest: {
    name: 'Chest pain at the cafe', place: 'Manatee Beach, Stand 1', blurb: 'Awake and scared. Ask the right questions and watch for two traps.', level: 'Medium',
    start: { x: 13, z: 125, h: Math.PI, at: 'Cortez Beach' }, spot: { x: 3.4, z: -566, r: 7 }, pt: { x: -19, z: -560 }, via: [[13, 125], [13, -540], [7, -553], [3.4, -566]],
    tone: 'Squad 4, respond to Manatee Beach, near Stand 1. Woman, sixty two, chest pain, awake and breathing.',
    reply: [['Squad 4 copies. Manatee Beach near Stand 1, 62 year old woman, chest pain. Responding from Cortez Beach.', 2], ['Squad 4 copies the call.', 1], ['Squad 4 copies. Cortez Beach, Stand 1, chest pain, responding.', 0]],
    ack: 'Squad 4, copy. Time out fifteen forty.', fix: 'Squad 4, negative. Manatee Beach, near Stand 1.',
    update: 'Squad 4, update. Caller says she is sweating and short of breath. What do you need?', need: ['ems'], fine: ['fire'],
    bags: ['air', 'aed'], arrive: 'Patient: It feels like someone is sitting on my chest.',
    who: { shirt: '#f07fa0', lying: false }, title: 'Woman, 62, sitting in the shade',
    acts: [
      { id: 'safe', tab: 0, t: 'Look for hazards', s: 1.5, r: 'Shaded, flat, people giving her room. It is safe.' }, ...SIZE,
      { id: 'avpu', tab: 1, t: 'Talk to her, is she alert?', s: 1.5, r: 'Alert. She knows her name, the day and where she is.' },
      { id: 'abc', tab: 1, t: 'Airway, breathing, pulse and skin', s: 3, r: 'Airway clear. Breathing fast, 24. Pulse 104. Skin pale and sweaty.', set: { Breathing: '24', Pulse: '104' } },
      { id: 'bp', tab: 1, t: 'Blood pressure and oxygen level', bag: 'aed', s: 4, r: 'BP 92 over 58. Oxygen 88 percent on room air.', set: { BP: '92/58', Oxygen: '88%' } },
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
    next: s => !s.done.ppe ? 'Gloves first.' : !s.done.safe ? 'Look around. Is it safe here?' : !s.done.avpu ? 'Talk to her first.' : !s.done.abc ? 'Airway, breathing, pulse, skin.' : !s.done.bp ? 'Get a blood pressure and an oxygen level.' : !s.done.o2 ? 'Her oxygen is low.' : !s.done.pos ? 'Keep her still and comfortable.' : !s.done.allergy ? 'Ask about allergies before you give anything.' : !s.done.asa ? 'Aspirin, since she can have it.' : !s.done.hx ? 'Ask about her health history.' : !s.done.onset ? 'EMS will want to know when it started.' : !s.req.ems ? 'We still need EMS. Use the radio.' : 'Nice work. Watch her until EMS gets here.',
    ready: s => s.done.abc && s.done.bp && s.done.o2 && s.done.asa && s.done.hx && s.done.onset,
    order: [['allergy', 'asa', 'Asked about allergies before aspirin', 'Some people cannot take it. Always ask first.', 25, 1], ['abc', 'hx', 'Checked airway, breathing and pulse before the long questions', 'Anything that can kill her quickly gets checked first.', 10]],
    must: [['avpu', 'Checked if she was alert', 'It tells you how much time you have.', 8], ['feel', 'Asked what the pain feels like and where it goes', 'Pressure into the left arm points to the heart.', 6], ['pos', 'Kept her resting', 'Rest lowers the work on her heart.', 8], ['aed', 'Kept the AED next to her', 'Chest pain can turn into cardiac arrest.', 6]],
    report: [['62 year old woman, chest pressure into the left arm, 8 of 10', 1], ['Started 20 minutes ago while walking', 1], ['BP 92/58, pulse 104, oxygen was 88 percent', 1], ['Oxygen on, aspirin given', 1], ['Stent two years ago, allergic to penicillin', 1], ['She is probably just hot', 0], ['She had a sandwich from the cafe', 0], ['No history of anything', 0]] }
};
