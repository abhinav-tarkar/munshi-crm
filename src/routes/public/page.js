'use strict';
// Shared layout for the public pages.
const { getSetting, getPlatform } = require('../../db');
const { esc } = require('../../services/quotes');

function page(title, inner, { narrow = true, script = '' } = {}) {
  const color = getSetting('brand_color', '') || '#7a3a44', logo = getSetting('brand_logo', ''), brand = getSetting('company_brand', '') || getPlatform('platform_name', '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg">
<title>${esc(title)}${brand ? ' · ' + esc(brand) : ''}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f5f7;color:#1b2230;min-height:100vh;padding:24px 16px}
.wrap{max-width:${narrow ? 460 : 760}px;margin:0 auto}.card{background:#fff;padding:28px;border-radius:14px;box-shadow:0 4px 24px rgba(20,30,50,.08)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:18px;font-weight:650}.brand img{max-height:36px;max-width:180px}
h1{font-size:22px;margin:0 0 6px}p{margin:0 0 14px;color:#5b6475;line-height:1.5}label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}
input,textarea,select{width:100%;padding:11px 12px;border:1px solid #d6dae2;border-radius:8px;font:inherit;background:#fff}textarea{min-height:90px;resize:vertical}
input:focus,textarea:focus{outline:2px solid ${esc(color)};border-color:transparent}button,.btn{display:inline-block;margin-top:18px;width:100%;padding:12px;border:0;border-radius:8px;background:${esc(color)};color:#fff;font:600 15px system-ui,sans-serif;cursor:pointer;text-align:center;text-decoration:none}
.btn.ghost{background:#fff;color:#1b2230;border:1px solid #d6dae2}.hp{position:absolute;left:-9999px}small{display:block;margin-top:14px;color:#8a92a3;text-align:center}
.ck{display:flex;gap:10px;align-items:flex-start;font-weight:400;color:#3d4659}.ck input{width:auto;margin-top:3px}.ok{color:#1d7f53}.err{color:#b9382a}
.days{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px}.day{flex:none;width:68px;margin:0;padding:10px 4px;border-radius:10px;background:#fff;color:#1b2230;border:1px solid #d6dae2;font-weight:600}
.day small{margin:2px 0 0;color:#8a92a3;font-weight:400}.day[aria-pressed=true]{background:${esc(color)};color:#fff;border-color:transparent}.day[aria-pressed=true] small{color:#fff}
.slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin-top:14px}.slot{margin:0;padding:10px;background:#fff;color:${esc(color)};border:1px solid ${esc(color)}}.slot[aria-pressed=true]{background:${esc(color)};color:#fff}
.muted{color:#8a92a3}</style></head><body><div class="wrap"><div class="brand">${logo ? `<img src="${esc(logo)}" alt="${esc(brand)}">` : esc(brand)}</div><div class="card">${inner}</div></div>${script}</body></html>`;
}

module.exports = { page };
