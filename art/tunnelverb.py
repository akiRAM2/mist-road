"""隧道（幅 4.2 m・高さ約 5 m のコンクリート／石積み、奥行き数十 m）の響きを足音に焼き込む。
実行時に畳み込みをしないので、iPhone でも負荷は増えない。"""
import numpy as np, soundfile as sf, os
SR = 44100
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "_se_raw")
OUT = os.path.join(D, "tunnelverb"); os.makedirs(OUT, exist_ok=True)

def ir(seed, rt60=1.7, length=1.9):
    rng = np.random.default_rng(seed)
    n = int(SR*length); h = np.zeros(n)
    t = np.arange(n)/SR
    # 初期反射：左右の壁の往復（約 12.5 ms ごとのフラッター）と天井・床
    for k in range(1, 14):
        for base, g in ((.0125, .55), (.0118, .45)):
            i = int(SR*(base*k + rng.uniform(-.0006, .0006)))
            if i < n: h[i] += g * (.80**k) * rng.choice([-1, 1])
    for d_, g in ((.022, .5), (.031, .35), (.047, .3), (.064, .22)):
        h[int(SR*d_)] += g * rng.choice([-1, 1])
    # 残響：指数減衰のノイズ。時間がたつほど高域を失う（湿ったコンクリート）
    noise = rng.standard_normal(n) * np.exp(-6.91*t/rt60)
    noise[:int(SR*.018)] *= np.linspace(0, 1, int(SR*.018))
    y = np.zeros(n); lp = 0.
    fc = 7000*np.exp(-t/0.55) + 1300
    a = np.exp(-2*np.pi*fc/SR)
    for i in range(n):
        lp = (1-a[i])*noise[i] + a[i]*lp; y[i] = lp
    # 低域の濁りを抑える（一次ハイパス 120 Hz）
    hp = np.zeros(n); px = py = 0.; b = np.exp(-2*np.pi*120/SR)
    for i in range(n):
        py = b*(py + y[i] - px); px = y[i]; hp[i] = py
    h += hp * .055
    h[-int(SR*.25):] *= np.linspace(1, 0, int(SR*.25))
    return h

def conv(x, h):
    L = len(x)+len(h)-1; N = 1 << (L-1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, N)*np.fft.rfft(h, N), N)[:L]

IRS = [ir(11), ir(23)]
def bake(src, dst, wet, dry_len):
    x, sr = sf.read(src); assert sr == SR
    x = x[:int(SR*dry_len)].copy()
    f = int(SR*.05); x[-f:] *= np.linspace(1, 0, f)**2
    w = conv(x, IRS[hash(dst) % 2])
    y = np.zeros(len(w)); y[:len(x)] += x
    y += w*wet
    # 末尾の無音を落として短いフェード
    env = np.abs(y); last = len(y)-1-np.argmax(env[::-1] > 10**(-60/20))
    y = y[:last]; f = int(SR*.15); y[-f:] *= np.linspace(1, 0, f)**2
    pk = np.abs(y).max(); y *= 10**(-3/20)/pk if pk > 10**(-3/20) else 1
    sf.write(os.path.join(OUT, dst+".wav"), y.astype(np.float32), SR, subtype="PCM_16")
    print(dst, round(len(y)/SR, 2))

T = os.path.join(D, "steps2", "trim")
for i in range(1, 9):
    bake(os.path.join(T, f"se05_step_tunnel_{i}.wav"), f"se05_step_tunnel_{i}", wet=1.0, dry_len=.32)
for j, i in enumerate([1, 2, 3, 5, 6, 8], 1):
    bake(os.path.join(T, f"se03_step_water_{i}.wav"), f"se03_step_water_tunnel_{j}", wet=0.85, dry_len=.40)
