#!/usr/bin/env python3
"""Builds docs/brand/index.html from the concept list. Run: python3 docs/brand/build_board.py"""
import json, html, pathlib
HERE = pathlib.Path(__file__).parent
C = json.loads((HERE / "concepts.json").read_text())

cards = []
for c in C:
    i, n, b = c["id"], html.escape(c["name"]), html.escape(c["blurb"])
    s = lambda v: f"svg/concept-{i}-{v}.svg"
    cards.append(f'''
<section class="concept" id="c{i}">
  <header class="ch"><span class="num">{i}</span><h2>{n}</h2></header>
  <p class="blurb">{b}</p>
  <div class="ways">
    <figure class="way light"><img src="{s('primary')}" alt="{n} logo, full colour on white"><figcaption>On white</figcaption></figure>
    <figure class="way dark"><img src="{s('reverse')}" alt="{n} logo, reversed on navy"><figcaption>On navy</figcaption></figure>
    <figure class="way light"><img src="{s('mono')}" alt="{n} logo, one colour"><figcaption>One colour (stamp, engrave, fax)</figcaption></figure>
  </div>
  <div class="marks">
    <div class="msizes">
      <img src="{s('mark-primary')}" width="96" height="96" alt="{n} mark, app icon size">
      <img src="{s('mark-primary')}" width="64" height="64" alt="">
      <img src="{s('mark-primary')}" width="32" height="32" alt="">
      <img src="{s('mark-primary')}" width="16" height="16" alt="">
      <span class="dk"><img src="{s('mark-reverse')}" width="64" height="64" alt="{n} mark on navy"></span>
      <img src="{s('mark-mono')}" width="64" height="64" alt="{n} mark, one colour">
    </div>
    <p class="cap">Mark by itself at app-icon, 64, 32 and 16 px (browser tab size), then on navy and in one colour.</p>
  </div>
  <div class="bar"><img src="{s('reverse')}" alt="{n} logo in the site's top bar"><span class="fake">Catalog · Order · Sign in</span></div>
  <p class="cap">{html.escape(c.get("bar_note","How it would sit in the site's navy top bar."))}</p>
  <p class="files">Files: <a href="{s('primary')}">colour</a> · <a href="{s('reverse')}">reverse</a> · <a href="{s('mono')}">one colour</a> · <a href="{s('mark-primary')}">mark</a></p>
</section>''')

nav = " ".join(f'<a href="#c{c["id"]}">{c["id"]}. {html.escape(c["name"])}</a>' for c in C)

page = f'''<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>Phat Rigging: logo concepts</title>
<style>
@font-face{{font-family:"Archivo Black";src:url(../../fonts/archivo-black-400.woff2) format("woff2");font-display:swap}}
@font-face{{font-family:"IBM Plex Sans";src:url(../../fonts/ibm-plex-sans-400.woff2) format("woff2");font-weight:400;font-display:swap}}
@font-face{{font-family:"IBM Plex Sans";src:url(../../fonts/ibm-plex-sans-600.woff2) format("woff2");font-weight:600;font-display:swap}}
@font-face{{font-family:"IBM Plex Mono";src:url(../../fonts/ibm-plex-mono-500.woff2) format("woff2");font-weight:500;font-display:swap}}
:root{{--ink:#0B2545;--steel:#4A5568;--plate:#F2F4F7;--amber:#F5813A;--amber-ink:#C2560F}}
*{{box-sizing:border-box}}
html{{-webkit-text-size-adjust:100%}}
body{{margin:0;font:16.5px/1.6 "IBM Plex Sans",system-ui,sans-serif;color:var(--ink);background:var(--plate);overflow-x:hidden}}
.wrap{{max-width:1080px;margin:0 auto;padding:24px 16px 64px}}
h1{{font:28px/1.15 "Archivo Black",sans-serif;margin:0 0 8px}}
h2{{font:22px/1.2 "Archivo Black",sans-serif;margin:0}}
.lede{{margin:0 0 16px;max-width:62ch}}
.toc{{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 24px}}
.toc a{{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border-radius:8px;background:#fff;border:1px solid #D5DBE3;color:var(--ink);text-decoration:none;font-weight:600}}
.toc a:hover{{border-color:var(--amber)}}
.concept{{background:#fff;border-radius:14px;padding:20px 16px;margin:0 0 24px;box-shadow:0 1px 3px rgba(11,37,69,.08)}}
.ch{{display:flex;align-items:center;gap:12px}}
.num{{display:inline-grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--amber);color:var(--ink);font:18px "Archivo Black",sans-serif}}
.blurb{{margin:10px 0 16px;max-width:66ch}}
.ways{{display:grid;grid-template-columns:1fr;gap:12px}}
@media(min-width:820px){{.ways{{grid-template-columns:repeat(3,1fr)}}}}
.way{{margin:0;border-radius:10px;padding:20px 14px 10px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;min-height:180px}}
.way.light{{background:#fff;border:1px solid #E1E6EC}}
.way.dark{{background:var(--ink)}}
.way img{{width:100%;max-width:300px;height:auto;max-height:150px;object-fit:contain}}
figcaption,.cap{{font-size:14px;color:var(--steel);margin:8px 0 0}}
.way.dark figcaption{{color:#C9D3E0}}
.marks{{margin:18px 0 0}}
.msizes{{display:flex;flex-wrap:wrap;align-items:flex-end;gap:16px}}
.msizes img{{display:block}}
.dk{{background:var(--ink);border-radius:10px;padding:8px;display:inline-block}}
.bar{{margin:18px 0 0;background:var(--ink);border-radius:10px;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}}
.bar img{{height:44px;width:auto;max-width:100%}}
.fake{{color:#E6ECF3;font:500 14px "IBM Plex Mono",monospace}}
.files{{font-size:15px;margin:12px 0 0}}
.files a{{color:var(--amber-ink);font-weight:600;display:inline-block;padding:10px 2px}}
.next{{background:#fff;border-left:5px solid var(--amber);border-radius:10px;padding:16px}}
.next h2{{font-size:20px;margin-bottom:6px}}
.next ul{{margin:0;padding-left:20px}}
</style></head><body><div class="wrap">
<h1>Phat Rigging: logo concepts</h1>
<p class="lede">Six first-round ideas built in the site's navy and safety orange, using the same typefaces as the website. Each one is shown full colour, on navy, in one colour, as a small icon, and in the site's top bar. These are starting points: pick the one or two you like and we'll refine them.</p>
<nav class="toc" aria-label="Concepts">{nav}</nav>
{"".join(cards)}
<section class="next"><h2>What to send back</h2><ul>
<li>The number(s) you like, and anything you'd change (shape, wording, which colour is dominant).</li>
<li>Whether "Paducah, KY" should be part of the logo or kept separate.</li>
<li>Where it'll be used first (shirts, truck, tags, sign) so we can tune the detail level.</li></ul></section>
</div></body></html>
'''
(HERE / "index.html").write_text(page)
print("wrote", HERE / "index.html")
