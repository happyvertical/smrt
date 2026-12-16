#!/usr/bin/env python3
"""Outline the brand's fixed text into brand/source/outlines.json.

The masters must not depend on a font being installed, so every word in them is
a path. Run this only when the words change:

    uv run --with fonttools --with brotli --with uharfbuzz brand/source/outline-text.py

The fonts are the variable files smrt-ui already ships (SIL OFL 1.1, see
packages/smrt-ui/src/themes/fonts/LICENSE.md). Outlines drawn with an OFL font
are artwork, not the font, so they carry no font licence of their own.
"""
import io
import json
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

HERE = Path(__file__).resolve().parent
FONTS = HERE.parents[1] / "packages/smrt-ui/src/themes/fonts"

# id: (text, font file, weight, letter-spacing in em)
TEXT = {
    "wordmark": ("smrt", "space-grotesk-latin.woff2", 700, -1.67 / 147),
    "line": ("Agentic application framework", "inter-latin.woff2", 400, 0),
    "domain": ("smrt.happyvertical.com", "jetbrains-mono-latin.woff2", 400, 1 / 22),
}


def outline(text, file, weight, spacing):
    font = TTFont(FONTS / file)
    axes = {a.axisTag: a.defaultValue for a in font["fvar"].axes}
    font = instantiateVariableFont(font, {**axes, "wght": weight})
    font.flavor = None
    raw = io.BytesIO()
    font.save(raw)
    shaped = hb.Buffer()
    shaped.add_str(text)
    shaped.guess_segment_properties()
    # Browsers drop ligatures when letter-spacing is set.
    hb.shape(hb.Font(hb.Face(raw.getvalue())), shaped, {"liga": spacing == 0})
    upem = font["head"].unitsPerEm
    glyphs, names = font.getGlyphSet(), font.getGlyphOrder()
    pen_x, path = 0.0, ""
    for info, pos in zip(shaped.glyph_infos, shaped.glyph_positions):
        pen = SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
        scale = 1000 / upem
        glyphs[names[info.codepoint]].draw(
            TransformPen(pen, (scale, 0, 0, -scale, (pen_x + pos.x_offset) * scale, 0))
        )
        path += pen.getCommands()
        pen_x += pos.x_advance + spacing * upem
    return {
        "text": text,
        "font": file,
        "weight": weight,
        "advance": round(pen_x * 1000 / upem, 2),
        "d": path,
    }


result = {"unitsPerEm": 1000, **{key: outline(*spec) for key, spec in TEXT.items()}}
(HERE / "outlines.json").write_text(json.dumps(result, indent=2) + "\n")
print({k: v["advance"] for k, v in result.items() if isinstance(v, dict)})
