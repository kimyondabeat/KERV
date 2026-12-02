#!/usr/bin/env python3
"""Build a KERV expansion (.kervx) from a folder of sounds.

Folder layout (the sub-folder name is the drum category):

    My Expansion/
        kick/      *.wav / *.flac / *.aif / *.mp3
        snare/
        rim/  clap/  hihat/  cymbal/  crash/  conga/  cowbell/  percs/  tom/  fx/
        kits/      optional *.kervpreset files saved with KERV's SAVE button

Usage:
    python3 tools/make_expansion.py "My Expansion" --name "Kompa Heat" --version 1.0
    -> Kompa Heat.kervx  (sell this file on the site; buyers click IMPORT EXPANSION in KERV)
"""
import argparse, os, sys, zipfile
from xml.sax.saxutils import quoteattr

CATEGORIES = ["kick", "snare", "rim", "clap", "hihat", "cymbal", "crash", "conga", "cowbell", "percs", "tom", "fx"]
AUDIO = (".wav", ".flac", ".aif", ".aiff", ".mp3", ".ogg")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("folder")
    ap.add_argument("--name", help="expansion name shown in KERV (default: folder name)")
    ap.add_argument("--author", default="kimyondabeat")
    ap.add_argument("--version", default="1.0")
    ap.add_argument("--out", help="output file (default: <name>.kervx)")
    a = ap.parse_args()

    src = os.path.abspath(a.folder)
    name = (a.name or os.path.basename(src.rstrip("/\\"))).strip()
    out = a.out or name + ".kervx"
    folders = {d.lower(): os.path.join(src, d) for d in os.listdir(src) if os.path.isdir(os.path.join(src, d))}

    unknown = [d for d in folders if d not in CATEGORIES and d != "kits"]
    if unknown:
        sys.exit(f"Unknown folder(s): {', '.join(unknown)}\nUse: {', '.join(CATEGORIES)}, kits")

    manifest = f'<?xml version="1.0" encoding="UTF-8"?>\n<KERVEXPANSION name={quoteattr(name)} author={quoteattr(a.author)} version={quoteattr(a.version)}/>\n'
    total, per_cat = 0, {}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("expansion.xml", manifest)
        for cat in CATEGORIES:
            d = folders.get(cat)
            if not d:
                continue
            for f in sorted(os.listdir(d)):
                if f.lower().endswith(AUDIO) and not f.startswith("."):
                    z.write(os.path.join(d, f), f"Sounds/{cat}/{f}")
                    per_cat[cat] = per_cat.get(cat, 0) + 1
                    total += 1
        kits = 0
        if "kits" in folders:
            for f in sorted(os.listdir(folders["kits"])):
                if f.endswith(".kervpreset"):
                    z.write(os.path.join(folders["kits"], f), f"Kits/{f}")
                    kits += 1

    if total == 0:
        os.remove(out)
        sys.exit("No sounds found. Put them in category folders (kick, snare, ...).")
    print(f"{out}: {total} sounds, {kits} kits")
    for cat, n in per_cat.items():
        print(f"  {cat:8} {n}")


if __name__ == "__main__":
    main()
