'use strict';
// Draws a Mermaid diagram to PNG inside the Forge function, with no browser
// (@mermanjs/node-wasm -> SVG with the resvg-safe pipeline -> @resvg/resvg-wasm -> PNG).
const fs = require('node:fs');
const path = require('node:path');

let ready;
async function init() {
  const { initWasm, Resvg } = require('@resvg/resvg-wasm');
  await initWasm(fs.readFileSync(require.resolve('@resvg/resvg-wasm/index_bg.wasm')));
  const { createNodeEngine } = await import('@mermanjs/node-wasm');
  const engine = await createNodeEngine();
  const dir = path.dirname(require.resolve('dejavu-fonts-ttf/package.json'));
  const fontBuffers = ['DejaVuSans.ttf', 'DejaVuSans-Bold.ttf'].map((f) => new Uint8Array(fs.readFileSync(path.join(dir, 'ttf', f))));
  return { Resvg, engine, fontBuffers };
}

const MAX_SOURCE = 50000;
const EDGE_LABEL_GREY = 'hsl(-120, 0%, 80%)';
const MAX_PIXELS = 4000 * 4000;

// Returns { png: Buffer, width, height } (width/height in CSS pixels, i.e. half the bitmap size).
async function drawPng(src, timeoutMs = 20000) {
  if (String(src).length > MAX_SOURCE) throw new Error('diagram source is longer than ' + MAX_SOURCE + ' characters');
  ready = ready || init().catch((e) => { ready = null; throw e; });
  const { Resvg, engine, fontBuffers } = await ready;
  const raw = await engine.renderSvg(src, { optionsJson: JSON.stringify({ svg: { pipeline: 'resvg-safe' } }), timeoutMs });
  // The engine paints edge labels on a solid grey box; white reads better on a Confluence page.
  const svg = raw.split(EDGE_LABEL_GREY).join('#ffffff');
  const resvg = new Resvg(svg, {
    background: '#ffffff', fitTo: { mode: 'zoom', value: 2 },
    font: { fontBuffers, defaultFontFamily: 'DejaVu Sans', sansSerifFamily: 'DejaVu Sans' },
  });
  if (resvg.width * resvg.height * 4 > MAX_PIXELS) throw new Error('diagram is too large to draw');
  const img = resvg.render();
  return { png: Buffer.from(img.asPng()), width: Math.round(img.width / 2), height: Math.round(img.height / 2) };
}

module.exports = { drawPng };
