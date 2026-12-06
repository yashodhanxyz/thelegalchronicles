export function judgmentParagraphAnchors(blocks, prefix, { extendedNumbering = false } = {}) {
  const anchors = new Map();
  const occurrences = new Map();
  let parent = null;

  for (const block of blocks) {
    const marker = block.paragraphMarker;
    if (!marker || !block.text.startsWith(marker)) continue;
    const primary = block.className === 'Judgement_L1' ? (extendedNumbering ? /^(\d+)[.)]$/ : /^(\d+)\.$/).exec(marker) : null;
    if (primary) parent = primary[1];
    const subparagraph = extendedNumbering && /^Judgement_L[123]$/.test(block.className)
      ? /^(\d+(?:\.\d+)+)[.)]?$/.exec(marker) : null;
    const roman = extendedNumbering && parent && block.className === 'Judgement_L2'
      ? /^\(?([ivxlcdm]+)[.)]$/i.exec(marker) : null;
    const label = primary?.[1] || subparagraph?.[1] || (roman ? `${parent}(${roman[1].toLowerCase()})` : null);
    if (!label) continue;

    const occurrence = (occurrences.get(label) || 0) + 1;
    occurrences.set(label, occurrence);
    const suffix = label.replaceAll('.', '-sub-').replace('(', '-').replace(')', '');
    anchors.set(block, { label, id: `${prefix}-${suffix}${occurrence > 1 ? `-${occurrence}` : ''}` });
  }

  return anchors;
}
