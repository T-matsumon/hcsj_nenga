#!/usr/bin/env python3
"""
Extract all Houchi Shoujo characters and download their icon images from a Safari .webarchive.

Usage:
  python3 scripts/extract_webarchive.py [path/to/archive.webarchive]
"""

from __future__ import annotations

import concurrent.futures
import html as htmllib
import json
import plistlib
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_WEBARCHIVE = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "502e1dbf-5b0a-4881-99ef-b0da56365f67/scratch/hcsj_chars.webarchive"
)
REPO_ROOT = Path(__file__).resolve().parent.parent
ICONS_DIR = REPO_ROOT / "assets" / "characters"
OUTPUT_JSON = REPO_ROOT / "data" / "characters.json"

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)

# All 47 external-IP / celebrity collaboration characters across 15 collabs
COLLAB_EXCLUDE_NAMES = {
    # 生徒会にも穴はある
    "照井有栖", "古都吹寿子", "陸奥こまろ",
    # 転生したらスライムだった件
    "シオン", "ミリム・ナーヴァ", "リムル＝テンペスト", "リムル=テンペスト",
    # らんま1/2
    "天道あかね", "らんま", "シャンプー",
    # SKE48
    "佐藤佳穂", "野村実代", "北川愛乃",
    # 今田美桜
    "今田美桜",
    # 五等分の花嫁
    "中野五月", "中野四葉", "中野三玖", "中野二乃", "中野一花",
    # 無職転生
    "ロキシー", "エリス",
    # サクラ大戦
    "真宮寺さくら", "真宫寺さくら", "神崎すみれ",
    # 橋本環奈
    "橋本環奈",
    # FAIRY TAIL
    "ルーシィ", "エルザ", "ウェンディ",
    # ブレイブルー
    "Es", "ノエル", "レイチェル",
    # KOF'98
    "不知火舞", "麻宮アテナ", "ユリ・サカザキ",
    # 閃乱カグラ
    "飛鳥", "雪泉",
    # 乖離性ミリオンアーサー
    "猛将型ｳｱｻﾊ", "再生型ﾆﾑｴ", "統合型三妖精", "歌姫ｱｰｻｰ", "武将型ｳｱｻﾊ",
    "猛将型ウアサハ", "再生型ニムエ", "歌姫アーサー", "武将型ウアサハ",
    # 一騎当千
    "孫策伯符", "諸葛亮孔明", "呂布奉先", "関羽雲長", "呂蒙子明", "趙雲子龍",
}


def is_collab_character(name: str) -> bool:
    base = re.sub(r"^［[^］]+］", "", name).strip()
    return name in COLLAB_EXCLUDE_NAMES or base in COLLAB_EXCLUDE_NAMES


def is_valid_image_bytes(raw: bytes) -> bool:
    if len(raw) < 16:
        return False
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return True
    if raw.startswith(b"\xff\xd8\xff"):
        return True
    if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        return True
    if raw.startswith(b"GIF87a") or raw.startswith(b"GIF89a"):
        return True
    return False


def detect_ext(url: str, raw: bytes | None = None) -> str:
    if raw:
        if raw.startswith(b"\x89PNG\r\n\x1a\n"):
            return "png"
        if raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
            return "webp"
        if raw.startswith(b"\xff\xd8\xff"):
            return "jpg"
        if raw.startswith(b"GIF8"):
            return "gif"
    lower = url.lower()
    if ".webp" in lower:
        return "webp"
    if ".jpg" in lower or ".jpeg" in lower:
        return "jpg"
    if ".gif" in lower:
        return "gif"
    return "png"


def save_normalized_icon(char_id: str, raw: bytes, url: str) -> str:
    try:
        import io
        from PIL import Image, ImageOps

        with Image.open(io.BytesIO(raw)) as im:
            fitted = ImageOps.fit(im.convert("RGBA"), (128, 128), method=Image.Resampling.LANCZOS)
            out_path = ICONS_DIR / f"{char_id}.webp"
            fitted.save(out_path, format="WEBP", quality=82, method=6)
        return f"assets/characters/{char_id}.webp"
    except ImportError:
        ext = detect_ext(url, raw)
        out_path = ICONS_DIR / f"{char_id}.{ext}"
        out_path.write_bytes(raw)
        return f"assets/characters/{char_id}.{ext}"


def fetch_icon(
    entry: dict[str, str],
    subresources: dict[str, bytes],
) -> tuple[dict[str, str], str, str | None]:
    img_url = entry["sourceUrl"]
    char_id = entry["id"]

    # Check if already downloaded on disk (prefer optimized .webp)
    for candidate_ext in ("webp", "png", "jpg", "gif"):
        existing = ICONS_DIR / f"{char_id}.{candidate_ext}"
        if existing.exists() and existing.stat().st_size > 16:
            raw = existing.read_bytes()
            if is_valid_image_bytes(raw):
                entry["icon"] = f"assets/characters/{char_id}.{candidate_ext}"
                return entry, "cached", None

    # Use embedded subresource bytes when available
    if img_url in subresources and is_valid_image_bytes(subresources[img_url]):
        entry["icon"] = save_normalized_icon(char_id, subresources[img_url], img_url)
        return entry, "embedded", None

    # Otherwise fetch from CDN with polite retries
    last_err = ""
    for attempt in range(1, 4):
        try:
            req = urllib.request.Request(
                img_url,
                headers={
                    "User-Agent": USER_AGENT,
                    "Referer": "https://game8.jp/",
                },
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                raw = resp.read()
            if not is_valid_image_bytes(raw):
                raise ValueError(f"Invalid image bytes (len={len(raw)})")
            entry["icon"] = save_normalized_icon(char_id, raw, img_url)
            return entry, "downloaded", None
        except (urllib.error.URLError, TimeoutError, ValueError, OSError) as exc:
            last_err = str(exc)
            if attempt < 3:
                time.sleep(0.8 * (2 ** (attempt - 1)))

    return entry, "failed", f"{char_id} ({entry['name']}): {img_url} -> {last_err}"


def parse_characters(archive_path: Path) -> tuple[list[dict[str, str]], dict[str, bytes]]:
    with archive_path.open("rb") as f:
        plist_data = plistlib.load(f)

    html = plist_data["WebMainResource"]["WebResourceData"].decode("utf-8", errors="replace")
    subresources: dict[str, bytes] = {}
    for sub in plist_data.get("WebSubresources", []):
        url = sub.get("WebResourceURL")
        data = sub.get("WebResourceData")
        if isinstance(url, str) and isinstance(data, (bytes, bytearray)):
            subresources[url] = bytes(data)

    tables = re.findall(r"<table\b[^>]*>.*?</table>", html, re.S)
    char_table = None
    for t in tables:
        if "副将名" in t and "レア度" in t and "職業" in t:
            char_table = t
            break
    if char_table is None:
        raise RuntimeError("Character table not found inside webarchive HTML.")

    rows = re.findall(r"<tr\b[^>]*>.*?</tr>", char_table, re.S)
    entries: list[dict[str, str]] = []
    seen_ids: set[str] = set()

    for idx, row in enumerate(rows[1:], start=1):
        tds = re.findall(r"<td\b[^>]*>(.*?)</td>", row, re.S)
        if len(tds) < 3:
            continue
        td_name, td_rarity, td_job = tds[0], tds[1], tds[2]

        m_img = re.search(
            r'data-src="(https://img\.game8\.jp/[^"]+)"', td_name
        ) or re.search(r'src="(https://img\.game8\.jp/[^"]+)"', td_name)
        if not m_img:
            continue

        img_url = htmllib.unescape(m_img.group(1))
        m_id = re.search(r"img\.game8\.jp/(\d+)/", img_url)
        char_id = m_id.group(1) if m_id else f"char_{idx}"
        if char_id in seen_ids:
            char_id = f"{char_id}_{idx}"
        seen_ids.add(char_id)

        name = re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", "", td_name))).strip()
        if is_collab_character(name):
            continue
        rarity = re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", "", td_rarity))).strip()
        job = re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", "", td_job))).strip()
        if not job or job == "-":
            job = "その他"

        entries.append(
            {
                "id": char_id,
                "name": name,
                "rarity": rarity,
                "job": job,
                "sourceUrl": img_url,
                "icon": f"assets/characters/{char_id}.{detect_ext(img_url)}",
            }
        )

    return entries, subresources


def main() -> int:
    archive_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_WEBARCHIVE
    if not archive_path.exists():
        print(f"ERROR: Webarchive not found: {archive_path}", file=sys.stderr)
        return 1

    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_JSON.parent.mkdir(parents=True, exist_ok=True)

    entries, subresources = parse_characters(archive_path)
    print(f"Parsed {len(entries)} non-collab characters from {archive_path.name}")

    stats = {"cached": 0, "embedded": 0, "downloaded": 0, "failed": 0}
    failures: list[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        futures = [pool.submit(fetch_icon, entry, subresources) for entry in entries]
        done_count = 0
        for fut in concurrent.futures.as_completed(futures):
            _, status, err = fut.result()
            stats[status] += 1
            if err:
                failures.append(err)
            done_count += 1
            if done_count % 100 == 0 or done_count == len(entries):
                print(f"  Progress: {done_count}/{len(entries)} {stats}")

    # Strip internal sourceUrl field before writing runtime JSON
    public_entries = [
        {
            "id": e["id"],
            "name": e["name"],
            "rarity": e["rarity"],
            "job": e["job"],
            "icon": e["icon"],
        }
        for e in entries
    ]

    OUTPUT_JSON.write_text(
        json.dumps(public_entries, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # Remove orphan icon files (e.g., excluded collab characters)
    kept_ids = {e["id"] for e in public_entries}
    removed_count = 0
    for icon_file in ICONS_DIR.iterdir():
        if icon_file.is_file() and icon_file.stem not in kept_ids:
            icon_file.unlink()
            removed_count += 1

    print(f"Wrote {len(public_entries)} records to {OUTPUT_JSON.relative_to(REPO_ROOT)}")
    print(f"Removed {removed_count} orphan/collab icon files from assets/characters/")
    print(f"Summary: {stats}")
    if failures:
        print("Failures:", file=sys.stderr)
        for msg in failures[:20]:
            print("  " + msg, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
