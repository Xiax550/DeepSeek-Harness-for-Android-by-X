"""Crop the existing character art into the core overlay's transparent bust icon."""
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
web = root / "payload/opt/dsh/android/ball-web"
image = Image.open(web / "reference/stand-front.png").convert("RGBA")
# Preserve the ears, hair, face, shoulders and apron; exclude the legs and skirt.
image = image.crop((0, 0, 357, 310))
image = image.crop(image.getchannel("A").getbbox())
image.thumbnail((240, 240), Image.Resampling.LANCZOS)
portrait = Image.new("RGBA", (256, 256))
portrait.alpha_composite(image, ((256 - image.width) // 2, (256 - image.height) // 2))
target = web / "builtin-portrait.png"
portrait.save(target, optimize=True)
print(f"Built {target}: {target.stat().st_size} bytes")
