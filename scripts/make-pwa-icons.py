"""Generate PWA icons from public/logo.webp. Run: python3 scripts/make-pwa-icons.py"""
from pathlib import Path
from PIL import Image

PUBLIC = Path(__file__).resolve().parent.parent / "public"
PAPER = (246, 243, 234, 255)  # #f6f3ea


def fit(logo: Image.Image, box: int) -> Image.Image:
    scale = box / max(logo.size)
    return logo.resize((max(1, round(logo.width * scale)), max(1, round(logo.height * scale))), Image.LANCZOS)


def render(logo: Image.Image, size: int, fraction: float, background) -> Image.Image:
    canvas = Image.new("RGBA", (size, size), background)
    art = fit(logo, round(size * fraction))
    canvas.alpha_composite(art, ((size - art.width) // 2, (size - art.height) // 2))
    return canvas


def main() -> None:
    logo = Image.open(PUBLIC / "logo.webp").convert("RGBA")
    for size in (192, 512):
        render(logo, size, 0.9, (0, 0, 0, 0)).save(PUBLIC / f"icon-{size}.png", optimize=True)
        # Maskable: art stays inside the central 80% safe zone.
        render(logo, size, 0.7, PAPER).save(PUBLIC / f"icon-maskable-{size}.png", optimize=True)


if __name__ == "__main__":
    main()
