import json, re, subprocess, os, sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
F = 'final'
narr = json.load(open('narration.json'))
dur = json.load(open('dur.json'))
order = [f's{i}' for i in range(1, 11)]
TARGET = {'s5': 30.0}  # compress the replay to this many seconds
LEAD = 0.35            # narration starts this long into each scene
FONT = '/usr/share/fonts/noto/NotoSans-Regular.ttf'

def probe(p):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p],
                                capture_output=True, text=True).stdout)

def run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode:
        print(r.stderr[-2000:]); sys.exit(1)

segs, offsets, t = [], [], 0.0
for s in order:
    raw = f'{F}/{s}/raw.mp4'
    # expand the variable-rate screencast into a constant 30 fps sequence of symlinks
    lines = open(f'{F}/{s}/list.txt').read().split('\n')
    items, cur = [], None
    for ln in lines:
        if ln.startswith('file '): cur = ln[6:-1]
        elif ln.startswith('duration '): items.append((cur, float(ln[9:])))
    seq = f'{F}/{s}/seq'; subprocess.run(['rm', '-rf', seq]); os.makedirs(seq)
    acc, k = 0.0, 0
    for name, d in items:
        acc += d
        while k < round(acc * 30):
            os.symlink(os.path.abspath(f'{F}/{s}/{name}'), f'{seq}/{k:05d}.jpg'); k += 1
    run(['ffmpeg', '-y', '-v', 'error', '-framerate', '30', '-i', f'{seq}/%05d.jpg',
         '-vf', 'scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', raw])
    L = probe(raw)
    f = L / TARGET[s] if s in TARGET else 1.0
    out = f'{F}/{s}/seg.mp4'
    vf = f'setpts=PTS/{f:.4f},fps=30'
    if f > 1.01:
        vf += (f",drawtext=fontfile={FONT}:text='Replay at {f:.1f}× speed':"
               "x=36:y=h-th-36:fontsize=26:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=12")
    run(['ffmpeg', '-y', '-v', 'error', '-i', raw, '-vf', vf, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out])
    d = probe(out)
    need = dur[s] + LEAD + 0.3
    if d < need:  # freeze the last frame if footage is shorter than the narration
        run(['ffmpeg', '-y', '-v', 'error', '-i', out, '-vf', f'tpad=stop_mode=clone:stop_duration={need - d + 0.05:.2f}',
             '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', out + '.mp4'])
        os.replace(out + '.mp4', out); d = probe(out)
    segs.append(out); offsets.append(t); t += d
    print(s, f'{d:.1f}s', f'speed {f:.2f}')
total = t
print('total', round(total, 1))

# captions: split each scene's narration into short lines, time them by length
def ts(x):
    h, m = divmod(x, 3600); m, s = divmod(m, 60)
    return f'{int(h):02}:{int(m):02}:{s:06.3f}'.replace('.', ',')
srt, n = [], 1
for s, off in zip(order, offsets):
    text = narr[s].replace('C I', 'CI')
    parts = []
    for sent in re.split(r'(?<=[.:?!])\s+', text):
        while len(sent) > 70:
            cut = max(sent.rfind(', ', 0, 70), sent.rfind(' ', 0, 60))
            parts.append(sent[:cut + 1].strip()); sent = sent[cut + 1:].strip()
        parts.append(sent)
    total_chars = sum(len(p) + 6 for p in parts)
    cur = off + LEAD
    for p in parts:
        d = dur[s] * (len(p) + 6) / total_chars
        srt.append(f'{n}\n{ts(cur)} --> {ts(cur + d - 0.05)}\n{p}\n'); n += 1; cur += d
open(f'{F}/captions.srt', 'w').write('\n'.join(srt))

open(f'{F}/segs.txt', 'w').write(''.join(f"file '{os.path.basename(os.path.dirname(p))}/seg.mp4'\n" for p in segs))
run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', f'{F}/segs.txt', '-c', 'copy', f'{F}/video_only.mp4'])

# narration track
inputs, filt = [], []
for i, (s, off) in enumerate(zip(order, offsets)):
    inputs += ['-i', f'audio/{s}.wav']
    ms = int((off + LEAD) * 1000)
    filt.append(f'[{i}]aresample=48000,adelay={ms}|{ms}[a{i}]')
filt.append(''.join(f'[a{i}]' for i in range(len(order))) + f'amix=inputs={len(order)}:normalize=0,apad,atrim=0:{total:.2f},loudnorm=I=-16:TP=-1.5[out]')
run(['ffmpeg', '-y', '-v', 'error', *inputs, '-filter_complex', ';'.join(filt), '-map', '[out]', '-ac', '2', f'{F}/narration.wav'])

style = 'FontName=Noto Sans,FontSize=20,PrimaryColour=&H00FFFFFF,BackColour=&H99000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=36'
run(['ffmpeg', '-y', '-v', 'error', '-i', f'{F}/video_only.mp4', '-i', f'{F}/narration.wav',
     '-vf', f"subtitles={F}/captions.srt:force_style='{style}'", '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
     '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-shortest', 'longcon-demo.mp4'])
print('done', round(probe('longcon-demo.mp4'), 1), 's')
