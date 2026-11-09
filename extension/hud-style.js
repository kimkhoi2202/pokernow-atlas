/* PokerNow Atlas: in-game HUD stylesheet, applied inside the HUD's Shadow DOM.
 * Same system as the journal: one sans typeface with tabular numerals, sentence-case labels,
 * no accent stripes, colour only where it carries meaning. Sizes are em-based so the HUD
 * follows the browser's default font size (capped at 18px so an overlay never swamps the
 * table) and Atlas's own text-size setting, never PokerNow's viewport-scaled root size. */
globalThis.AtlasHudCSS = String.raw`
:host{all:initial}
*,*::before,*::after{box-sizing:border-box}
[hidden]{display:none!important}
.atlas{
  --bg:#F5F1E8;--surface:#FBF9F4;--field:#FFFDF9;--ink:#17191E;--ink-2:#474C56;--ink-3:#5F646D;
  --rule:#E5DED0;--line:#D2C9B6;--hover:rgba(23,25,30,.05);--selected:rgba(23,25,30,.08);--track:rgba(23,25,30,.12);--cell:rgba(23,25,30,.06);
  --focus:#2557C7;
  --t-fold:#8C8E95;--t-check:#0F7A72;--t-call:#2F62C8;--t-size1:#EFA338;--t-size2:#E4702C;--t-size3:#C4441A;--t-allin:#9F1D4B;
  --win:#1A7230;--loss:#B42318;--warn:#8F5A00;--solved:#1A7230;--estimate:#8A6100;
  --dot-ok:#2F8A47;--dot-warn:#D38B1C;--dot-bad:#C8342A;--dot-rec:#D2551F;--dot-idle:#9A968C;
  --suit-s:#17191E;--suit-c:#17191E;--suit-h:#C8102E;--suit-d:#C8102E;
  --shadow:0 16px 40px -12px rgba(6,8,12,.55),0 2px 8px rgba(6,8,12,.22);
  --sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
  position:fixed;inset:0;pointer-events:none;
  font:400 min(calc(.875em * var(--scale,1)),calc(18px * var(--scale,1)))/1.4 var(--sans);color:var(--ink);
  font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;color-scheme:light;text-align:left;letter-spacing:normal;
}
.atlas[data-theme=night]{
  --bg:#12161E;--surface:#181D27;--field:#1B212C;--ink:#ECE8DF;--ink-2:#BCB7AC;--ink-3:#979288;
  --rule:#272E3A;--line:#363E4D;--hover:rgba(236,232,223,.06);--selected:rgba(236,232,223,.1);--track:rgba(236,232,223,.16);--cell:rgba(236,232,223,.07);
  --focus:#8DB0FF;
  --t-fold:#7F848E;--t-check:#3CC2B6;--t-call:#7EA4FF;--t-size1:#F5BE62;--t-size2:#FF8F4F;--t-size3:#FF6438;--t-allin:#F0679A;
  --win:#62CF80;--loss:#FF8077;--warn:#F3BE64;--solved:#62CF80;--estimate:#F2C94C;
  --dot-ok:#4FBF6E;--dot-warn:#E8A93F;--dot-bad:#FF6B61;--dot-rec:#FF8A50;--dot-idle:#6F7480;
  --suit-s:#ECE8DF;--suit-c:#ECE8DF;--suit-h:#FF7A85;--suit-d:#FF7A85;
  --shadow:0 16px 40px -12px rgba(0,0,0,.75),0 2px 8px rgba(0,0,0,.4);color-scheme:dark;
}
.atlas[data-suits=four]{--suit-d:#1D5FC4;--suit-c:#1D7F38}
.atlas[data-theme=night][data-suits=four]{--suit-d:#6FA0FF;--suit-c:#5BC77A}
/* PokerNow look (default): PokerNow's font, its dark chat-panel grey and its outlined buttons, so the card
   reads as part of the table. Colours are taken from PokerNow's stylesheet. */
.atlas[data-theme=pokernow]{
  --bg:#262626;--surface:#2f2f2f;--field:#262626;--ink:#fff;--ink-2:#c7c7c7;--ink-3:#9b9b9b;
  --rule:#3d3d3d;--line:#4e4e4e;--hover:rgba(255,255,255,.06);--selected:#4e4e4e;--track:rgba(255,255,255,.16);--cell:rgba(255,255,255,.07);
  --focus:#8DB0FF;--green:#62a973;
  --t-fold:#8C8C8C;--t-check:#3CC2B6;--t-call:#7EA4FF;--t-size1:#F5BE62;--t-size2:#FF8F4F;--t-size3:#FF6438;--t-allin:#F0679A;
  --win:#62CF80;--loss:#FF8077;--warn:#F3BE64;--solved:#62CF80;--estimate:#F2C94C;
  --dot-ok:#4FBF6E;--dot-warn:#E8A93F;--dot-bad:#FF6B61;--dot-rec:#FF8A50;--dot-idle:#6F7480;
  --suit-s:#fff;--suit-c:#fff;--suit-h:#FF6B6B;--suit-d:#FF6B6B;
  --shadow:0 0 2.5rem rgba(0,0,0,.55);
  --sans:Mulish,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color-scheme:dark;
}
.atlas[data-theme=pokernow][data-suits=four]{--suit-d:#6FA0FF;--suit-c:#5BC77A}
.atlas[data-theme=pokernow] :is(.panel,.ticker){border:0;border-radius:.35em}
.atlas[data-theme=pokernow] .ctx{font-weight:700;text-transform:uppercase;letter-spacing:.03em}
.atlas[data-theme=pokernow] .ctx b{font-weight:800}
.atlas[data-theme=pokernow] .verdict{font-weight:800}
/* PokerNow buttons: a thin outline with a heavier bottom edge, a bold uppercase label, grey fill when selected. */
.atlas[data-theme=pokernow] :is(.tab,.btn,.seg button){border:1px solid var(--line);border-bottom-width:2px;border-radius:.3em;background:transparent;color:var(--ink-2);font-weight:700;text-transform:uppercase;letter-spacing:.03em}
.atlas[data-theme=pokernow] .tab{font-size:.6875em}
.atlas[data-theme=pokernow] .dock{gap:.35em;padding:.45em}
.atlas[data-theme=pokernow] .seg{gap:.3em;padding:0;background:none}
.atlas[data-theme=pokernow] :is(.tab[aria-expanded=true],.seg button[aria-pressed=true]){background:var(--line);border-color:var(--line);border-bottom-color:#3a3a3a;color:#fff;box-shadow:none}
.atlas[data-theme=pokernow] .btn.primary{background:transparent;border-color:var(--green);color:var(--green)}
button,input,select,textarea{font:inherit;color:inherit;letter-spacing:inherit}
button{cursor:pointer;-webkit-tap-highlight-color:transparent}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
p,h2,h3,h4,dl,dd,ul,ol{margin:0}
ul,ol{padding:0;list-style:none}
.ico{width:1.15em;height:1.15em;flex:none;display:block}
.sr{position:absolute!important;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap}
.muted{color:var(--ink-3)}

/* Surfaces: card (wide), ticker (narrow), pill (minimised). All placed by script. */
.panel,.ticker,.pill{position:fixed;left:var(--x,8px);top:var(--top,8px);bottom:var(--bottom,auto);pointer-events:auto;background:var(--surface);color:var(--ink);border:1px solid var(--line);box-shadow:var(--shadow)}
.atlas:not([data-placed]) .panel,.atlas:not([data-placed]) .ticker,.atlas:not([data-placed]) .pill{visibility:hidden}
.panel{width:min(var(--w,20em),calc(100vw - 16px));max-height:var(--mh,calc(100vh - 16px));display:flex;flex-direction:column;border-radius:.875em;overflow:hidden}
.panel[data-tray]{--w:24em}
.atlas[data-docked] .panel{width:var(--dw,20em);transform-origin:top right}
.atlas[data-layout=narrow] .panel{width:min(36em,calc(100vw - 12px))}

/* Header: context (also the drag handle on wide windows), your cards, window controls. The handle has no hover
   fill, so it never reads as a button; the grab cursor alone says it can be dragged. */
.bar{display:flex;align-items:center;gap:.5em;min-height:2.75em;padding:.3em .3em .3em .9em}
.ctx{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;align-content:center;gap:0 .6em;min-height:max(24px,2em);padding:0;border:0;border-radius:.4em;background:none;color:var(--ink-3);font:500 .8125em/1.3 var(--sans);text-align:left}
.ctx b{font-weight:650;color:var(--ink)}
.hole{flex:none;font:650 .9375em/1 var(--sans)}
.ib{flex:none;display:grid;place-items:center;width:max(26px,2.15em);height:max(26px,2.15em);padding:0;border:0;border-radius:.5em;background:transparent;color:var(--ink-3)}
.ib .ico{width:1.1em;height:1.1em}

/* Live decision */
.body{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.body>.live,.body>.math,.body>.boardline{flex:none}
.boardline{display:flex;flex-wrap:wrap;align-items:baseline;gap:.2em .6em;padding:0 calc(.9em/.875) calc(.45em/.875);font-size:.875em}
.boardline>.lbl{color:var(--ink-3)}
.boardline .ci{font-weight:650}
.live{display:grid;gap:.45em;padding:.2em .9em .9em}
.verdict{display:flex;flex-wrap:wrap;align-items:baseline;gap:.1em .5em;font:700 1.75em/1.15 var(--sans);letter-spacing:-.02em;color:var(--ink);overflow-wrap:anywhere}
.verdict small{font:500 .55em/1.2 var(--sans);letter-spacing:0;color:var(--ink-3)}
.verdict.quiet{font-size:1.25em;font-weight:650;letter-spacing:-.01em;line-height:1.25}
/* A play's colour says how it was worked out, and the method word under it says the same in words: green when
   solved (the solver's finished strategy, or the preflop chart), yellow for an estimate (the Simple guide, the
   multiway model, a solve that did not converge) or a play standing in while the solver works. */
:is(.verdict,.tk-verdict,.detail b,.pill span).solved{color:var(--solved)}
:is(.verdict,.tk-verdict,.detail b,.pill span).estimate{color:var(--estimate)}
.sub{font-size:.8125em;color:var(--ink-3)}
.detail{font-size:.8125em;line-height:1.45;color:var(--ink-2)}
.detail.warn{color:var(--warn)}
.notice{font-size:.8125em;line-height:1.4;color:var(--ink-2)}
.mix{display:flex;gap:2px;height:.4em;margin-top:.15em;border-radius:99em;overflow:hidden}
.mix i{display:block;min-width:3px;background:var(--tone)}
.legend{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:baseline;gap:.25em .55em;font-size:.875em}
.legend li{display:contents}
.sw{width:.5em;height:.5em;border-radius:50%;background:var(--tone);align-self:center}
.legend .nm{min-width:0;color:var(--ink-2);overflow-wrap:anywhere}
.legend .nm em{margin-left:.35em;font-style:normal;color:var(--ink-3)}
.legend .fq{font-weight:600;text-align:right}
.tone-fold{--tone:var(--t-fold)}.tone-check{--tone:var(--t-check)}.tone-call{--tone:var(--t-call)}.tone-size1{--tone:var(--t-size1)}.tone-size2{--tone:var(--t-size2)}.tone-size3{--tone:var(--t-size3)}.tone-allin{--tone:var(--t-allin)}
/* Starting-hand grid in the Model tray: 13×13 classes, pairs on the diagonal, suited above it, offsuit below.
   Colour is meaning only: the play mix (strategy and chart grids) or how much of a class a range holds. */
/* Your last decision, reviewed between turns: the table's state above it, then where the decision was, Atlas's
   play and what you did. The verdict is spelled out; colour only repeats it. */
/* One gap between every line of the review, the same as the live card's, and the rule halfway between the table's
   state and the review: its top padding is smaller by the room the arrow buttons already leave above their text. */
.status{margin:0;color:var(--ink-3);font-size:.8125em}
.review{display:grid;gap:.45em;margin-top:.35em;padding-top:.35em;border-top:1px solid var(--rule)}
.rnav{display:flex;align-items:center;gap:.25em;margin:0 -.4em;font-size:.8125em;color:var(--ink-2)}
.rnav .rpos{flex:1;min-width:0;display:flex;flex-wrap:wrap;align-items:baseline;justify-content:center;gap:0 .55em;text-align:center}
.rnav .ib:disabled{opacity:.35;cursor:default}
.review .you{font-size:.8125em;color:var(--ink-2)}
.review .you.v-same{color:var(--win)}.review .you.v-differs{color:var(--loss)}
.grid13{display:grid;grid-template-columns:repeat(13,minmax(0,1fr));gap:1px;margin:.45em 0 .3em;font:700 .5em/1 var(--sans);letter-spacing:-.04em;user-select:none}
.grid13 i{display:flex;align-items:center;justify-content:center;aspect-ratio:1;min-width:0;overflow:hidden;font-style:normal;color:#fff;text-shadow:0 0 .3em rgba(0,0,0,.65);background:var(--cell);border-radius:1px}
.grid13 i.off{color:var(--ink-3);text-shadow:none;opacity:.7}
.grid13 i.me{outline:.2em solid var(--ink);outline-offset:-.1em;position:relative;z-index:1;opacity:1!important}
.gkey{display:flex;flex-wrap:wrap;gap:.15em .9em;margin:0 0 .35em;color:var(--ink-2);font-size:.8125em}
.gkey>span{display:inline-flex;align-items:center;gap:.35em}
.gview{margin:.2em 0 .1em}
.progress{position:relative;height:2px;border-radius:99em;background:var(--track);overflow:hidden}
.progress::after{content:"";position:absolute;inset:0 auto 0 0;width:35%;background:var(--ink);animation:slide 1.2s ease-in-out infinite}
@keyframes slide{0%{transform:translateX(-100%)}100%{transform:translateX(290%)}}
.actions{display:flex;flex-wrap:wrap;gap:.4em;margin-top:.2em}

/* Table math */
.math{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75em;padding:.65em .9em .75em;border-top:1px solid var(--rule)}
.math>div{min-width:0}
.math dt{font-size:.8125em;color:var(--ink-3)}
.math dd{margin-top:.1em;font:600 1.0625em/1.2 var(--sans);overflow-wrap:anywhere}
.math dd.long{font-size:.875em}

/* Tray and dock */
.tray{flex:1 1 auto;min-height:min(12em,40vh);overflow-y:auto;overscroll-behavior:contain;border-top:1px solid var(--rule);padding:0 .9em 1em;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.dock{flex:none;display:flex;gap:.15em;padding:.3em;border-top:1px solid var(--rule)}
.tab{flex:1 1 0;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:.4em;min-height:max(28px,2.4em);padding:0 .3em;border:0;border-radius:.5em;background:transparent;color:var(--ink-3);font:550 .8125em/1.1 var(--sans);text-align:center}
.tab[aria-expanded=true]{background:var(--selected);color:var(--ink)}
.dot{display:inline-block;flex:none;width:.5em;height:.5em;border-radius:50%;background:var(--dot-idle)}
.dot.ok{background:var(--dot-ok)}.dot.rec{background:var(--dot-rec)}.dot.warn{background:var(--dot-warn)}.dot.bad{background:var(--dot-bad)}

/* Tray content */
.tray h3{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:0 .75em;margin:1.5em 0 .4em;font:650 .875em/1.3 var(--sans);color:var(--ink)}
.tray>h3:first-child,.tray>.status:first-child{margin-top:1em}
.tray h4{margin:1.1em 0 .25em;font:600 .8125em/1.3 var(--sans);color:var(--ink-2)}
.tray h3 span+span{font-weight:450;font-size:.93em;color:var(--ink-3)}
.tray p.note{margin-top:.6em;font-size:.8125em;line-height:1.5;color:var(--ink-3)}
.tray p.note.warn{color:var(--warn)}
.kv{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:.1em .8em;padding:.28em 0;font-size:.8125em}
.kv>span:first-child{min-width:0;color:var(--ink-2);overflow-wrap:anywhere}
.kv>b{min-width:0;font-weight:600;text-align:right;overflow-wrap:anywhere}
.kv>b.warn{color:var(--warn)}
.kv small{grid-column:1/-1;font-size:1em;line-height:1.4;color:var(--ink-3)}
.strat{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;align-items:baseline;gap:.3em .7em;font-size:.8125em}
.strat li{display:contents}
.strat .nm{min-width:0;overflow-wrap:anywhere}
.strat .fq,.strat .ev{text-align:right;white-space:nowrap}
.strat .ev{color:var(--ink-3)}
.strat .head>span{color:var(--ink-3)}
.strat .pick>.nm,.strat .pick>.fq{font-weight:700}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:.45em;min-height:max(28px,2.4em);padding:.35em .85em;border:1px solid var(--line);border-radius:.5em;background:transparent;color:var(--ink);font:550 .8125em/1.2 var(--sans);text-align:center}
.btn.primary{background:var(--ink);border-color:var(--ink);color:var(--surface)}
.btn.wide{width:100%}
.btn.danger{color:var(--loss)}
.btn:disabled{opacity:.45;cursor:default}
.row-actions{display:flex;flex-wrap:wrap;gap:.4em;margin-top:.8em}
.links{display:grid;justify-items:start;gap:.1em;margin-top:.5em;margin-left:-.4em}
.textbtn{display:inline-flex;align-items:center;min-height:max(26px,2.1em);padding:0 .4em;border:0;border-radius:.4em;background:none;color:var(--ink);font:550 .8125em/1.3 var(--sans);text-align:left;text-decoration:underline;text-decoration-color:var(--line);text-underline-offset:.2em}
.textbtn.danger{color:var(--loss)}
.tray .status{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:baseline;gap:.1em .55em;margin-top:.9em;font-size:.8125em;color:inherit}
.tray .status .dot{transform:translateY(-.05em)}
.tray .status b{font-weight:600}
.tray .status .detail{grid-column:2;font-size:1em;color:var(--ink-3)}

/* Players */
.plist,.hlist{display:grid;gap:.1em;margin:0 -.4em}
.pitem{border-radius:.5em}
.pitem.open{background:var(--selected)}
.prow{display:grid;grid-template-columns:3.6em minmax(0,1fr) auto;grid-template-areas:"seat name hands" ". stats stats";align-items:baseline;gap:.1em .6em;width:100%;padding:.45em .4em;border:0;border-radius:.5em;background:none;color:inherit;text-align:left}
.prow .seat{grid-area:seat;font-size:.8125em;color:var(--ink-3);overflow-wrap:anywhere}
.prow .nm{grid-area:name;min-width:0;font-weight:600;overflow-wrap:anywhere}
.prow .hands{grid-area:hands;font-size:.8125em;color:var(--ink-3);white-space:nowrap}
.prow .stats{grid-area:stats;display:flex;flex-wrap:wrap;gap:0 .9em;font-size:.8125em;color:var(--ink-3)}
.prow .stats b{font-weight:600;color:var(--ink)}
.pdetail{padding:.2em .4em .7em 4.6em}
.pdetail .sample{font-size:.8125em;color:var(--ink-3)}
.pdetail .sample.thin{color:var(--warn)}
.mgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5em .9em;margin-top:.5em}
.mgrid>div{min-width:0}
.mgrid dt{font-size:.8125em;color:var(--ink-3)}
.mgrid dd{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 .4em;font-weight:600;font-size:.9375em}
.mgrid dd small{font-size:calc(.8125em / .9375);font-weight:450;color:var(--ink-3)}
.net-pos{color:var(--win)}.net-neg{color:var(--loss)}

/* Hands */
.hrow{display:grid;grid-template-columns:2.6em minmax(0,1fr) auto;grid-template-areas:"num cards net" ". meta meta";align-items:baseline;gap:.05em .5em;width:100%;padding:.45em .4em;border:0;border-radius:.5em;background:none;color:inherit;text-align:left;font-size:.875em}
.hrow .num{grid-area:num;font-weight:600}
.hrow .cs{grid-area:cards;min-width:0;font-weight:600}
.hrow .none{font-weight:400;color:var(--ink-3)}
.hrow .netv{grid-area:net;font-weight:600;text-align:right;white-space:nowrap}
.hrow .meta{grid-area:meta;display:flex;flex-wrap:wrap;gap:0 .7em;font-size:.93em;color:var(--ink-3)}

/* Settings */
.field{display:grid;gap:.3em;margin-top:.75em}
.field label,.field .lbl{font-size:.8125em;font-weight:500;color:var(--ink-2)}
.field small{font-size:.8125em;line-height:1.4;color:var(--ink-3)}
.field input[type=text],.field input[type=number],.field textarea,.field select{width:100%;min-height:max(28px,2.35em);padding:.35em .55em;border:1px solid var(--line);border-radius:.45em;background:var(--field);color:var(--ink);font:450 .875em/1.35 var(--sans)}
.field textarea{min-height:max(28px,2.35em);field-sizing:content;resize:none}
/* A field shows focus on its own border, with no gap, whether you click or tab into it. */
.field input:focus-visible,.field textarea:focus-visible{outline:none;border-color:var(--focus);box-shadow:0 0 0 1px var(--focus)}
.field ::placeholder{color:var(--ink-3);opacity:1}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.6em}
.seg{display:flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:.55em;background:var(--selected)}
.seg button{flex:1 1 0;min-width:max-content;min-height:max(26px,2.1em);padding:0 .6em;border:0;border-radius:.4em;background:transparent;color:var(--ink-2);font:550 .8125em/1.2 var(--sans)}
.seg button[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:0 1px 2px rgba(0,0,0,.14),0 0 0 .5px rgba(0,0,0,.06)}
.toggle{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:.75em;margin-top:.9em;font-size:.8125em;font-weight:500;color:var(--ink-2)}
.toggle input{width:1.15em;height:1.15em;margin:0;accent-color:var(--ink)}
.toggle small{display:block;margin-top:.1em;font-weight:400;font-size:1em;color:var(--ink-3)}
details.more{margin-top:.9em}
details.more summary{display:flex;align-items:center;gap:.35em;width:max-content;max-width:100%;min-height:max(26px,2.1em);cursor:pointer;list-style:none;font:600 .875em/1.3 var(--sans);color:var(--ink)}
details.more summary::-webkit-details-marker{display:none}
details.more summary .ico{width:.95em;height:.95em;color:var(--ink-3);transition:transform .15s}
details.more[open] summary .ico{transform:rotate(90deg)}
.glossary dt{margin-top:.6em;font-weight:600;font-size:.8125em}
.glossary dd{margin-top:.1em;font-size:.8125em;line-height:1.5;color:var(--ink-2)}
.msg{min-height:1.2em;margin-top:.4em;font-size:.8125em;color:var(--ink-2)}

/* Narrow ticker */
.ticker{width:min(36em,calc(100vw - 12px));display:flex;align-items:center;gap:.2em;padding-right:.3em;border-radius:.75em;overflow:hidden}
.tk-open{flex:1;min-width:0;display:flex;align-items:center;gap:.75em;min-height:3.2em;padding:.45em .5em .45em .85em;border:0;background:none;color:inherit;text-align:left}
.tk-text{flex:1;min-width:0;display:grid;gap:.05em}
.tk-verdict{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 .45em;font:650 1.0625em/1.25 var(--sans);overflow-wrap:anywhere}
.tk-verdict small{font:500 .82em/1.2 var(--sans);color:var(--ink-3)}
.tk-sub{display:flex;flex-wrap:wrap;gap:0 .85em;font-size:.8125em;color:var(--ink-3)}
.tk-sub b{font-weight:600;color:var(--ink-2)}
.tk-sub .rough{color:var(--warn)}

/* Atlas's button at the foot of PokerNow's control column. Position, size, outline and corners come from
   PokerNow's own buttons (set by script), so it matches them in every Atlas look. */
.launch{position:fixed;left:var(--lx,auto);top:var(--ly,auto);width:var(--lw,34px);height:var(--lh,34px);pointer-events:auto;font-family:Mulish,var(--sans)}
.atlas:not([data-placed]) .launch{visibility:hidden}
.lb{display:grid;place-items:center;width:100%;height:100%;padding:0;border:var(--pn-bw,1px) solid var(--pn-bc,#4e4e4e);border-bottom-width:var(--pn-bbw,2px);border-radius:var(--pn-r,4px);background:var(--pn-bg,transparent);color:var(--pn-fg,#696969)}
.lb .ico{width:58%;height:58%}
.lb[aria-expanded=true]{background:#4e4e4e;border-color:#4e4e4e;border-bottom-color:#3a3a3a;color:#fff}
/* PokerNow-style tip to the left of the button: the name on hover, or the current play while minimised. */
.ltip,.lread{position:absolute;right:100%;top:50%;transform:translateY(-50%);border-radius:3px 0 0 3px;white-space:nowrap;pointer-events:none}
.ltip{display:none;padding:3px 6px;background:rgba(0,0,0,.5);color:#bcbcbc;font:600 11px/1.2 Mulish,var(--sans)}
.launch:hover .ltip{display:block}
.lread{display:flex;align-items:baseline;gap:.4em;padding:5px 8px;background:rgba(0,0,0,.72);color:#fff;font:800 13px/1.2 Mulish,var(--sans)}
.lread small{font-weight:600;font-size:11px;color:#bcbcbc}
.lread.solved{color:#62CF80}.lread.estimate{color:#F2C94C}
/* Docked, the open card sits on the button, so the button hides under it until the card folds back into it. */
.atlas[data-docked] .launch{visibility:hidden}
.atlas[data-col=row] .ltip{display:none!important}
.atlas[data-col=row] .lread{right:0;top:calc(100% + 4px);transform:none;border-radius:3px}

/* Minimised pill (when PokerNow's control column is not on screen) */
.pill{display:inline-flex;align-items:baseline;gap:.5em;padding:.75em 1.05em;border-radius:99em;font:650 .875em/1.1 var(--sans);white-space:nowrap}
.pill small{font-weight:500;color:var(--ink-3)}

/* Seat tags */
.tag{position:fixed;transform:translateX(-50%);display:inline-flex;align-items:center;gap:.4em;min-height:24px;padding:.35em .55em;border:1px solid var(--line);border-radius:.45em;background:var(--surface);box-shadow:0 2px 6px rgba(0,0,0,.25);font:500 .8125em/1.25 var(--sans);color:var(--ink-3);pointer-events:auto;white-space:nowrap}
.tag b{font-weight:600;color:var(--ink)}
.tag span{margin-left:.2em}

/* Inline cards: rank and suit in suit colour. */
.ci{white-space:nowrap}.ci+.ci{margin-left:.3em}
.s-h{color:var(--suit-h)}.s-d{color:var(--suit-d)}.s-c{color:var(--suit-c)}.s-s{color:var(--suit-s)}

@media (hover:hover){.lb[aria-expanded=false]:hover{color:#bcbcbc}.ib:hover,.tab:hover,.prow:hover,.hrow:hover,.btn:not(:disabled):not(.primary):hover,.textbtn:hover,.tk-open:hover,.pill:hover,.seg button[aria-pressed=false]:hover{background:var(--hover)}.ib:hover,.tab:hover{color:var(--ink)}.pitem.open .prow:hover{background:none}.tab[aria-expanded=true]:hover{background:var(--selected)}.btn.primary:not(:disabled):hover{opacity:.88}}
@media (pointer:coarse){.ib{width:3.2em;height:3.2em}.tab{min-height:3.2em}.btn,.seg button{min-height:3.2em}.prow,.hrow{min-height:3.2em}.tk-open{min-height:3.4em}.pill{padding:1.05em 1.2em}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}.progress::after{width:100%;opacity:.45}}
@media (forced-colors:active){.panel,.ticker,.pill,.tag{border:1px solid CanvasText}.mix i,.sw,.dot{forced-color-adjust:none}.tab[aria-expanded=true],.prow[aria-expanded=true]{outline:2px solid Highlight}}
`;
