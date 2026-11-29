# Kestrel Dev's icon: the Mac icon in grayscale with an amber DEV band, so the dev app never reads as the
# installed one in the Dock or the app switcher. Run after build-icons.py whenever the main icon changes.
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "app-icon.png"
OUT = ROOT / "src-tauri/icons/dev"
# The tile's footprint inside the 1024px canvas, as build-icons.py lays it out.
TILE = (100, 100, 924, 924)
AMBER = (245, 158, 11, 255)


def main():
    icon = Image.open(SOURCE).convert("RGBA")
    alpha = icon.getchannel("A")
    gray = ImageOps.grayscale(icon.convert("RGB")).convert("RGBA")
    gray.putalpha(alpha)

    # A band across the bottom of the tile, clipped to its rounded corners.
    band = Image.new("RGBA", icon.size)
    top = TILE[3] - 230
    ImageDraw.Draw(band).rectangle((TILE[0], top, TILE[2], TILE[3]), fill=AMBER)
    band.putalpha(ImageChops.multiply(band.getchannel("A"), alpha))
    out = Image.alpha_composite(gray, band)

    font = ImageFont.truetype("/System/Library/Fonts/HelveticaNeue.ttc", 150, index=1)
    draw = ImageDraw.Draw(out)
    cx, cy = (TILE[0] + TILE[2]) / 2, (top + TILE[3]) / 2 - 8
    draw.text((cx, cy), "DEV", font=font, fill=(24, 24, 24, 255), anchor="mm")

    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="kestrel-dev-icon-") as tmp:
        src = Path(tmp) / "dev.png"
        out.save(src)
        subprocess.run([str(ROOT / "node_modules/.bin/tauri"), "icon", str(src), "-o", str(Path(tmp) / "set")], cwd=ROOT, check=True, capture_output=True)
        for name in ("icon.icns", "icon.png"):
            shutil.copyfile(Path(tmp) / "set" / name, OUT / name)
    print(f"Kestrel Dev icon written to {OUT}")


if __name__ == "__main__":
    main()
