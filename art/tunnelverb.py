"""隧道の中の足音（se05_step_tunnel_*、se03_step_water_tunnel_*）に響きを焼き込む。
実行時に畳み込みをしないので、iPhone でも歩行中の負荷は増えない。

2026-12-23 案A：硬い高域を削り、壁間のフラッター（はね返りの連打）はなし。
控えめな初期反射と、高域から減衰する湿った余韻（RT60 約 1.3 秒）。
入力は _se_raw/steps2/trim の切り出し済み足音（Stable Audio 3 の出力、公開リポジトリには含めない）。
"""
import numpy as np, soundfile as sf, os
SR = 44100
R = os.path.join(os.path.dirname(__file__), "..", "_se_raw")
T = os.path.join(R, "steps2", "trim"); OUT = os.path.join(R, "tunnel3", "finalA"); os.makedirs(OUT, exist_ok=True)
rd = lambda p: (lambda x: x.mean(1) if x.ndim > 1 else x)(sf.read(p)[0])

def lowpass(x, fc):
    a = np.exp(-2*np.pi*fc/SR); y = np.zeros_like(x); s = 0.
    for i in range(len(x)): s = (1-a)*x[i] + a*s; y[i] = s
    return y

def ir(seed, rt60=1.3, length=1.5, er=.6, lp0=3500, lp1=900):
    rng = np.random.default_rng(seed); n = int(SR*length); t = np.arange(n)/SR; h = np.zeros(n)
    for d, g in ((.019, .5), (.028, .35), (.041, .3), (.058, .2)):
        h[int(SR*d)] += g*er*rng.choice([-1, 1])
    nz = rng.standard_normal(n)*np.exp(-6.91*t/rt60); nz[:int(SR*.02)] *= np.linspace(0, 1, int(SR*.02))
    fc = lp0*np.exp(-t/.35) + lp1; a = np.exp(-2*np.pi*fc/SR); y = np.zeros(n); s = 0.
    for i in range(n): s = (1-a[i])*nz[i] + a[i]*s; y[i] = s
    h += y*.055; h[-int(SR*.2):] *= np.linspace(1, 0, int(SR*.2)); return h

def conv(x, h):
    L = len(x)+len(h)-1; N = 1 << (L-1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, N)*np.fft.rfft(h, N), N)[:L]

IRS = [ir(7), ir(19)]
def make(src, cut, lp, dry, wet, k, name):
    x = rd(src)[:int(SR*cut)]; f = int(SR*.06); x[-f:] *= np.linspace(1, 0, f)**2
    x = lowpass(lowpass(x, lp), lp)*dry
    y = conv(x, IRS[k % 2])*wet; y[:len(x)] += x
    last = len(y)-1-np.argmax(np.abs(y)[::-1] > 10**(-66/20)); y = y[:last]
    f = int(SR*.12); y[-f:] *= np.linspace(1, 0, f)**2
    sf.write(os.path.join(OUT, name+".wav"), y.astype(np.float32), SR, subtype="PCM_16")

for i in range(1, 9):
    make(os.path.join(T, f"se05_step_tunnel_{i}.wav"), .3, 3200, .55, .45, i, f"se05_step_tunnel_{i}")
for j, i in enumerate([1, 2, 3, 5, 6, 8], 1):
    make(os.path.join(T, f"se03_step_water_{i}.wav"), .4, 3800, .9, .55, j, f"se03_step_water_tunnel_{j}")
# このあと ffmpeg でモノラルの .ogg（libvorbis q4）と .m4a（AAC 80k）にして public/ へ
