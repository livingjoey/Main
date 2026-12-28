"""Records the On Call voices: lines.mjs -> oncall/voice-<pack>.bin (the clips, one after the other) and oncall/voice-lines.js (where each one is).

  python3 -m venv v && v/bin/pip install kokoro-onnx soundfile     (needs ffmpeg too)
  download kokoro-v1.0.onnx and voices-v1.0.bin from github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0 into WORK
  v/bin/python build.py WORK           only lines that are not in WORK/clips yet are recorded

The voices are Kokoro 82M (Apache 2.0), made by computer: nobody's real voice."""
import hashlib, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np, soundfile as sf
import onnxruntime as ort
from kokoro_onnx import Kokoro

here, work = os.path.dirname(os.path.abspath(__file__)), os.path.abspath(sys.argv[1])
part, parts = (int(x) for x in sys.argv[2].split('/')) if len(sys.argv) > 2 else (0, 0)  # "0/2" records half of the lines and stops
clips, game = os.path.join(work, 'clips'), os.path.join(here, '..', '..', 'oncall')
os.makedirs(clips, exist_ok=True)
VOICE = {'e': ('af_heart', 1.04), 'p': ('am_michael', 1.04), 'm': ('am_fenrir', 1.04), 'g0': ('am_fenrir', 1.06), 'g1': ('am_puck', 1.06), 'g2': ('am_michael', 1.06)}
PATIENT = {'It feels like someone is sitting on my chest.': 'af_bella', 'My foot is on fire, and my throat feels tight.': 'af_sarah'}  # the women; the kayaker is a man
SPELL = [(r'[ˈˌ]ɛmz', 'ˌiːˌɛmˈɛs'), (r'[ˈˌ]ʌɾiːv[ˈˌ]iː', 'jˌuːtˌiːvˈiː'), (r'[ˈˌ]ɛk(?![\w])', 'ˌiːsˌiːsˈiː')]  # EMS, UTV and ECC are said letter by letter

def who(role, text): return VOICE.get(role) or (PATIENT.get(text, 'am_puck'), 1.0)
def path(role, text):
    return os.path.join(clips, hashlib.sha256(json.dumps([who(role, text), text]).encode()).hexdigest()[:20] + '.wav')

lines = json.loads(subprocess.check_output(['node', os.path.join(here, 'lines.mjs')]))
todo = sorted({(path(r, t), r, t) for l in lines.values() for r, t in l if not os.path.exists(path(r, t))})
if parts: todo = todo[part::parts]
if todo:
    o = ort.SessionOptions(); o.intra_op_num_threads = max(1, (os.cpu_count() or 2) // (parts or 1))
    k = Kokoro.from_session(ort.InferenceSession(os.path.join(work, 'kokoro-v1.0.onnx'), o, providers=['CPUExecutionProvider']), os.path.join(work, 'voices-v1.0.bin'))
    for i, (f, r, t) in enumerate(todo):
        ph = k.tokenizer.phonemize(t.replace('911', 'nine one one'), 'en-us')
        for a, b in SPELL: ph = re.sub(a, b, ph)
        v, speed = who(r, t); a, sr = k.create(ph, voice=v, speed=speed, is_phonemes=True)
        on = np.flatnonzero(np.abs(a) > .012); a = a[max(0, on[0] - int(.03 * sr)):on[-1] + int(.07 * sr)]  # no dead air around it
        loud = np.sqrt(np.mean(a[np.abs(a) > .02] ** 2)); a = a * min(.13 / loud, .95 / np.abs(a).max())  # every clip as loud as the next
        n = int(.01 * sr); a[:n] *= np.linspace(0, 1, n); a[-n:] *= np.linspace(1, 0, n)
        sf.write(f + '.tmp.wav', a, sr); os.replace(f + '.tmp.wav', f)
        if i % 25 == 0: print(i, len(todo), flush=True)
if parts: sys.exit()

def mp3(f): return subprocess.check_output(['ffmpeg', '-v', 'error', '-i', f, '-ac', '1', '-b:a', '40k', '-map_metadata', '-1', '-f', 'mp3', '-'])
index = {}
for pack, l in lines.items():
    with ThreadPoolExecutor() as ex: data = list(ex.map(lambda x: mp3(path(*x)), l))
    at, index[pack] = 0, {}
    for (r, t), d in zip(l, data): index[pack].setdefault(r, {})[t] = [at, len(d)]; at += len(d)
    open(os.path.join(game, f'voice-{pack}.bin'), 'wb').write(b''.join(data)); print(pack, len(l), 'lines', at // 1024, 'KB')
with open(os.path.join(game, 'voice-lines.js'), 'w') as f:
    f.write('// Made by tools/oncall-voices/build.py. For each pack and role: the words, then where the recording starts in voice-<pack>.bin and how long it is.\nconst VOICE_LINES = {\n')
    for pack, roles in index.items():
        f.write(f'{pack}: {{\n')
        for role, said in roles.items(): f.write(f' {role}: {{\n' + ''.join(f'  {json.dumps(t, ensure_ascii=False)}: {json.dumps(v)},\n' for t, v in said.items()) + ' },\n')
        f.write('},\n')
    f.write('};\n')
