const PERCENT = 100
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ENTITIES[character])
const title = feature => escapeHtml(feature.replaceAll('-', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase()))
const total = counts => Object.values(counts).reduce((sum, value) => sum + value, 0)
const percent = value => `${(PERCENT * value).toFixed(1)}%`

const HEAD = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Wheeligans · Environment paint</title>
<style>
*{box-sizing:border-box}body{margin:auto;max-width:1800px;background:#111417;color:#f4f1e9;font:15px/1.5 system-ui,sans-serif;padding:clamp(15px,3vw,52px)}
h1,h2,h3,p,figure{margin:0}h1{font-size:clamp(30px,4vw,54px);letter-spacing:-.045em;line-height:1.2}
h2{margin:38px 0 5px;font-size:23px;letter-spacing:-.025em}h3{font-size:17px;overflow-wrap:anywhere}
strong{color:#ffaf5f;letter-spacing:.12em;text-transform:uppercase;font-size:12px}
p,small,figcaption{color:#bbc3c9}p{margin-top:6px}small{font-size:13px}
.row,.grid{display:grid;gap:10px}.grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));margin:18px 0}
article{padding:14px 18px;background:#20252a;border-left:3px solid #f99949;border-radius:4px}
nav{display:flex;flex-wrap:wrap;gap:8px;margin:22px 0}a{display:inline-block;color:#f5efe6;text-underline-offset:4px;padding:11px 13px;background:#242b31;border-radius:6px}
section{scroll-margin-top:10px}.label{display:flex;gap:12px;align-items:baseline;flex-wrap:wrap;margin:12px 0 6px}
.sheet{border-top:1px solid #353d44;margin-top:14px;padding-bottom:6px}
.row{grid-auto-flow:column;grid-auto-columns:minmax(102px,1fr);overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:6px}
figure{min-width:0;scroll-snap-align:start}img{width:100%;display:block;background:#252c32;border-radius:6px;object-fit:contain;aspect-ratio:1}
figcaption{margin-top:4px;font-weight:550;font-size:13px}.used{color:#ffbc76;font-weight:700}
.used img{outline:2px solid #ed993d;outline-offset:-2px}.used figcaption{color:inherit}
.bad{color:#ffa5a5}.fixed img{aspect-ratio:2;background:#1c2227}.fixed figcaption{font-weight:400}
@media(max-width:700px){.row{grid-auto-columns:30%}.fixed{grid-template-columns:repeat(2,minmax(0,1fr))}figcaption{overflow-wrap:anywhere}h2{margin-top:24px}}
</style><main id="top"><strong>Wheeligans / Art QA</strong><h1>Environment paint</h1>`

function trackCard(track) {
  const placed = track.finishes.reduce((sum, row) => sum + row.count, 0)
  return `<article><h3>${escapeHtml(track.name)}</h3><p>${track.zoneCells} zone cells · ${track.paintChunks} texture chunks</p>
<p>${total(track.placementsByKind)} generated objects · ${track.trees + total(track.propsByKind)} hand-placed</p>
<p class="used">${placed ? `${placed} painted objects · ${track.finishes.length} combinations` : 'Fixed colors only'}</p></article>`
}

function image(src, label, count = 0) {
  return `<figure class="${count ? 'used' : ''}"><img loading="lazy" src="${src}" alt="${escapeHtml(label)}"><figcaption>${escapeHtml(label)}${count ? ` · ×${count}` : ''}</figcaption></figure>`
}

function paintRow(feature, cell, references) {
  const { variant, coverage, bakedCoverage, overlap, artwork, finishes } = cell
  const uses = references.flatMap(track => track.finishes.filter(row => row.feature === feature && row.variant === variant))
  const colors = finishes.map((label, index) => {
    const count = uses.reduce((sum, row) => sum + (row.finish === index ? row.count : 0), 0)
    return image(artwork.colors[index], `${index + 1} · ${label}`, count)
  })
  return `<div class="sheet"><div class="label"><b>Variant ${variant + 1}</b>
<small>Paint coverage ${percent(coverage)} source · ${percent(bakedCoverage)} baked · ${percent(overlap)} mask overlap</small></div>
<div class="row">${image(artwork.source, 'Original')}${image(artwork.baked, 'Baked')}${image(artwork.mask, 'Paint mask')}${colors.join('')}</div></div>`
}

function sheet(asset, index, references) {
  const { feature, path, cells } = asset
  return `<section id="sheet-${index}"><h2>${title(feature)}</h2><small>${escapeHtml(path)}</small>
${cells.map(cell => paintRow(feature, cell, references)).join('')}<a href="#top">Back to overview</a></section>`
}

export function paintGallery({ counts, issues, assets }, references) {
  const keyed = assets.filter(asset => asset.mode === 'magenta')
  const fixed = assets.filter(asset => asset.mode === 'fixed')
  const anchors = keyed.map((asset, index) => `<a href="#sheet-${index}">${title(asset.feature)}</a>`)
  const tracks = references.length ? `<div class="grid">${references.map(trackCard).join('')}</div>
<p>Orange outlines show finishes used on the reference tracks. Counts include repeated placements.</p>` : ''
  const status = issues.length ? `<ul class="bad">${issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join('')}</ul>` : ''
  return `${HEAD}<p>${counts.sources} source sheets · ${counts.bakes} baked copies · ${counts.paintable} paintable variants · ${counts.finishes} finish checks</p>
${status}${tracks}<nav>${anchors.join('')}<a href="#fixed">Fixed artwork</a></nav>
<p>White marks the paint mask. Finishes are shown before night lighting. Some materials reuse colors. Swipe a row to see all finishes.</p>
${keyed.map((asset, index) => sheet(asset, index, references)).join('')}
<section id="fixed"><h2>Fixed artwork</h2><p>${fixed.length} sources retain their authored colors. Pink flowers and colored shadows have no paint mask.</p>
<div class="grid fixed">${fixed.map(asset => image(asset.sample, asset.path)).join('')}</div><a href="#top">Back to overview</a></section></main></html>`
}
