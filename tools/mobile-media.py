# 独立手机版素材压缩：把场景/立绘批量转为适合 iPhone 的 WebP。
# 用法：python tools/mobile-media.py <manifest.json> <summary.json>
import json
import sys
from pathlib import Path
from PIL import Image, ImageOps

def main():
    manifest_path = Path(sys.argv[1])
    summary_path = Path(sys.argv[2])
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    items = manifest.get("items", [])
    done = []
    errors = []
    total_src = 0
    total_dst = 0
    for item in items:
        src = Path(item["src"])
        dest = Path(item["dest"])
        try:
            if not src.exists():
                errors.append({"src": str(src), "error": "missing"})
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                if im.mode in ("P", "LA"):
                    im = im.convert("RGBA")
                max_w = int(item.get("maxWidth") or 0)
                max_h = int(item.get("maxHeight") or 0)
                width, height = im.size
                scale = 1.0
                if max_w and width > max_w:
                    scale = min(scale, max_w / width)
                if max_h and height > max_h:
                    scale = min(scale, max_h / height)
                if scale < 1.0:
                    size = (max(1, int(round(width * scale))), max(1, int(round(height * scale))))
                    im = im.resize(size, Image.LANCZOS)
                quality = int(item.get("quality") or 76)
                save_kwargs = {"format": "WEBP", "quality": quality, "method": 6}
                if im.mode == "RGBA":
                    save_kwargs["alpha_quality"] = 80
                im.save(dest, **save_kwargs)
            total_src += src.stat().st_size
            total_dst += dest.stat().st_size
            done.append({"src": str(src), "dest": str(dest), "bytes": dest.stat().st_size})
        except Exception as exc:
            errors.append({"src": str(src), "error": str(exc)})
    summary = {"done": len(done), "errors": errors, "sourceBytes": total_src, "outputBytes": total_dst, "items": done}
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"media: {len(done)} converted, {len(errors)} errors, {total_src/1048576:.1f}MB -> {total_dst/1048576:.1f}MB")
    if errors:
        for err in errors[:10]:
            print("  ERROR", err)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
