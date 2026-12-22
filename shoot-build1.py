import subprocess, os, time, signal, sys
from PIL import Image

CH = os.path.expanduser(
    "~/.cache/ms-playwright/chromium_headless_shell-1255/"
    "chrome-headless-shell-linux64/chrome-headless-shell"
)
ROOT = "/home/jarvis/work/vhdlcodes-astro"
OUT = os.path.join(ROOT, "shots")
os.makedirs(OUT, exist_ok=True)
PORT = 8971

server = subprocess.Popen(
    [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
    cwd=os.path.join(ROOT, "dist"),
    stdout=open(os.path.join(ROOT, "serve.log"), "w"),
    stderr=subprocess.STDOUT,
)
time.sleep(1.5)

pages = [
    ("home", "/", 3400, 4200),
    ("lab", "/lab/", 3900, 7800),
    ("read", "/blog/", 1700, 2200),
    ("post", "/post/clockdivider/", 2200, 3000),
    ("about", "/about/", 2000, 2800),
    ("ips", "/ips/", 3400, 6500),
    ("projects", "/projects/", 2800, 3800),
    ("processors", "/processors/", 2400, 3400),
    ("lab-arty", "/lab/?board=artya7", 3900, 7800),
]
try:
    for name, path, dh, mh in pages:
        for label, w, h in [("desktop", 1440, dh), ("mobile", 390, mh)]:
            png = os.path.join(OUT, f"build1-{name}-{label}.png")
            r = subprocess.run(
                [CH, "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
                 "--virtual-time-budget=8000", f"--window-size={w},{h}",
                 f"--screenshot={png}", f"http://127.0.0.1:{PORT}{path}"],
                capture_output=True, timeout=180,
            )
            size = Image.open(png).size
            print(f"build1-{name}-{label}.png", size, os.path.getsize(png), "rc", r.returncode)
finally:
    server.send_signal(signal.SIGTERM)
    server.wait(timeout=10)
print("server stopped")
