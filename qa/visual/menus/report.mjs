import presets from './devices.json' with { type: 'json' }

export const devices = {
  ...presets,
  compact: { width: 320, height: 568 },
  'compact-landscape': { width: 568, height: 320 },
}

export function select(list, filter) {
  if (filter === undefined) return list
  const entries = filter.split(',').map(item => item.trim())
  for (const name of entries) if (!list.includes(name)) throw new Error(`Unknown selection: ${name}`)
  return [...new Set(entries)]
}

function heading(id) {
  const { width, height } = devices[id]
  return `<th scope="col">${id.replace('-', ' ')}<br>${width} × ${height}</th>`
}

function cell({ file, name, device, visible, clipped }) {
  const issue = clipped.length ? `<strong>Check ${clipped.length} clipped</strong>` : ''
  return `<td><a href="${file}"><img loading="lazy" src="${file}" alt="${name} on ${device}"></a>
    ${visible} visible ${issue}</td>`
}

// All names come from the typed registry and validated device keys. Never interpolate player text.
export function report(columns) {
  const columnWidthRem = 14
  const titles = columns.map(column => heading(column[0].device))
  const rows = columns[0].map(({ name }, index) =>
    `<tr><th scope="row">${name.replaceAll('-', ' ')}</th>${columns.map(column => cell(column[index])).join('')}</tr>`)
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wheeligans · Menu review</title><style>
body{margin:1rem;background:#0c1118;color:#edf2f8;font:14px system-ui}table{border-spacing:0;table-layout:fixed;width:100%;min-width:${(columns.length + 1) * columnWidthRem}rem}
th,td{padding:.6rem;text-align:center;border-bottom:1px solid #34414e}th{background:#101821;text-transform:capitalize}
thead th{position:sticky;top:0;z-index:1}thead th:first-child{left:0;z-index:2}tbody th{position:sticky;left:0;text-align:left}td{min-width:12rem;color:#bcc8d6}
strong{color:#ff925c}img{display:block;width:100%;max-height:42vh;object-fit:contain;margin-bottom:.5rem}
</style><h1>Wheeligans · Menu review</h1>
<p>${rows.length} screens × ${columns.length} sizes. Open a frame at full size. Counts use visible control centers. Inspect clipping warnings in the live preview.</p>
<table><thead><tr><th>Screen</th>${titles.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></html>`
}
