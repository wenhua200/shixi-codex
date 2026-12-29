"""Generate launcher, splash and Windows icons from the in-app orbit-and-star brand mark."""
from __future__ import annotations

import math
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
PACKAGING = HERE.parent
# Build tooling may stage writes in a temp directory when run under a restricted Python token.
OUTPUT_ROOT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else PACKAGING
ANDROID_RES = OUTPUT_ROOT / "android" / "res"
WIN_ASSETS = OUTPUT_ROOT / "windows" / "assets"

NAVY_TOP = (35, 54, 84)
NAVY_BOTTOM = (18, 29, 49)
GOLD = (243, 213, 138, 255)
CYAN = (143, 211, 232, 255)
SOFT_CYAN = (143, 211, 232, 205)
ORBIT_LINE = (143, 211, 232, 180)
MASTER = 1024


def gradient_background(size: int, rounded: bool = True) -> Image.Image:
    image = Image.new("RGBA", (size, size))
    top = Image.new("RGB", (size, size), NAVY_TOP)
    bottom = Image.new("RGB", (size, size), NAVY_BOTTOM)
    mask = Image.new("L", (size, size))
    gradient = Image.linear_gradient("L").resize((size, size))
    mask = gradient.copy()
    image = Image.composite(bottom.convert("RGBA"), top.convert("RGBA"), mask)
    shape = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(shape)
    if rounded:
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=int(size * 0.225), fill=255)
    else:
        draw.ellipse((0, 0, size - 1, size - 1), fill=255)
    image.putalpha(shape)
    border = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(border)
    inset = max(2, int(size * 0.012))
    if rounded:
        draw.rounded_rectangle((inset, inset, size - 1 - inset, size - 1 - inset), radius=int(size * 0.215), outline=(110, 160, 195, 120), width=max(1, int(size * 0.006)))
    else:
        draw.ellipse((inset, inset, size - 1 - inset, size - 1 - inset), outline=(110, 160, 195, 120), width=max(1, int(size * 0.006)))
    return Image.alpha_composite(image, border)


def art_layer(size: int, scale: float = 0.78) -> Image.Image:
    """The orbit-and-star mark, rendered on a large transparent master and downsampled."""
    canvas = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    draw = ImageDraw.Draw(canvas)
    k = MASTER / 48.0 * scale
    cx = cy = MASTER / 2.0

    def pt(x: float, y: float) -> tuple[float, float]:
        return (cx + (x - 24.0) * k, cy + (y - 24.0) * k)

    # Thin circular meridian.
    r = 16.0 * k
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(143, 211, 232, 130), width=max(2, int(1.05 * k)))

    # Tilted planetary orbit, drawn separately and rotated like the SVG.
    orbit = Image.new("RGBA", (MASTER, MASTER), (0, 0, 0, 0))
    od = ImageDraw.Draw(orbit)
    rx, ry = 21.0 * k, 8.0 * k
    od.ellipse((cx - rx, cy - ry, cx + rx, cy + ry), outline=ORBIT_LINE, width=max(2, int(1.1 * k)))
    orbit = orbit.rotate(28, resample=Image.Resampling.BICUBIC, center=(cx, cy))
    canvas = Image.alpha_composite(canvas, orbit)
    draw = ImageDraw.Draw(canvas)

    # Four-point star from the existing in-app brand SVG.
    star = [(24, 7), (27.2, 18.3), (38.5, 22), (27.2, 25.7), (24, 37), (20.8, 25.7), (9.5, 22), (20.8, 18.3)]
    draw.polygon([pt(x, y) for x, y in star], fill=GOLD)
    # A tiny highlight at the star's core.
    core = 1.75 * k
    draw.ellipse((cx - core, cy - core, cx + core, cy + core), fill=(255, 236, 176, 255))
    # Satellite bead.
    bx, by = pt(38, 11)
    br = 1.8 * k
    draw.ellipse((bx - br, by - br, bx + br, by + br), fill=(205, 239, 247, 255))
    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def make_icon(size: int, foreground: bool = False, round_shape: bool = False) -> Image.Image:
    if foreground:
        return art_layer(size, 0.78)
    base = gradient_background(MASTER, rounded=not round_shape)
    base = Image.alpha_composite(base, art_layer(MASTER, 0.86 if not round_shape else 0.78))
    return base.resize((size, size), Image.Resampling.LANCZOS)


def font(size: int) -> ImageFont.FreeTypeFont | None:
    for name in ("msyhbd.ttc", "msyh.ttc", "simhei.ttf"):
        path = Path(r"C:\Windows\Fonts") / name
        if path.exists():
            try:
                return ImageFont.truetype(str(path), size)
            except OSError:
                pass
    return None


def make_splash(width: int, height: int) -> Image.Image:
    background = Image.new("RGB", (width, height), NAVY_BOTTOM).convert("RGBA")
    glow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    major = max(width, height)
    gd.ellipse((-major * 0.22, -major * 0.26, major * 0.72, major * 0.68), fill=(36, 61, 96, 90))
    glow = glow.filter(__import__("PIL.ImageFilter", fromlist=["GaussianBlur"]).GaussianBlur(max(20, major // 18)))
    background = Image.alpha_composite(background, glow)
    mark_size = max(96, int(min(width, height) * 0.40))
    mark = make_icon(mark_size, round_shape=False)
    glow2 = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow2)
    x = (width - mark_size) // 2
    y = int(height * 0.43) - mark_size // 2
    gd.ellipse((x - mark_size * 0.08, y - mark_size * 0.08, x + mark_size * 1.08, y + mark_size * 1.08), fill=(243, 213, 138, 28))
    glow2 = glow2.filter(__import__("PIL.ImageFilter", fromlist=["GaussianBlur"]).GaussianBlur(max(8, mark_size // 12)))
    background = Image.alpha_composite(background, glow2)
    background.alpha_composite(mark, (x, y))
    draw = ImageDraw.Draw(background)
    title = "时隙卡册"
    title_size = max(24, int(min(width, height) * 0.090))
    face = font(title_size)
    if face is not None:
        box = draw.textbbox((0, 0), title, font=face)
        tw = box[2] - box[0]
        draw.text(((width - tw) // 2, int(height * 0.43) + mark_size // 2 + int(title_size * 0.52)), title, font=face, fill=(244, 229, 190, 255))
    subtitle = "SPACETIME CODEX"
    small = font(max(11, int(title_size * 0.25)))
    if small is not None:
        tracking = " ".join(subtitle)
        box = draw.textbbox((0, 0), tracking, font=small)
        tw = box[2] - box[0]
        draw.text(((width - tw) // 2, int(height * 0.43) + mark_size // 2 + int(title_size * 1.95)), tracking, font=small, fill=(143, 211, 232, 210))
    return background.convert("RGB")


def main() -> None:
    WIN_ASSETS.mkdir(parents=True, exist_ok=True)
    make_icon(512).save(WIN_ASSETS / "icon.png")
    ico_assets = [make_icon(s) for s in (16, 24, 32, 48, 64, 128, 256)]
    ico_assets[-1].save(WIN_ASSETS / "icon.ico", format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)], append_images=ico_assets[:-1])

    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for density, size in densities.items():
        folder = ANDROID_RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        make_icon(size).save(folder / "ic_launcher.png")
        make_icon(size, round_shape=True).save(folder / "ic_launcher_round.png")
        foreground_size = round(size * 108 / 48)
        make_icon(foreground_size, foreground=True).save(folder / "ic_launcher_foreground.png")

    for path in sorted(ANDROID_RES.rglob("splash.png")):
        # Read sizes from the stock Capacitor template. All are replaced by the Shixi Codex splash.
        with Image.open(path) as existing:
            width, height = existing.size
        make_splash(width, height).save(path)
        print("splash", path.relative_to(ANDROID_RES), width, height)
    print("icons", WIN_ASSETS)


if __name__ == "__main__":
    main()
