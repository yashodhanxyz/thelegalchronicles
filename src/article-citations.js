// Restrict automatic links to parenthetical references to the judgment itself.
// Dated follow-up orders and narrative numbers require their own source targets.
const citation = /\((?:Judgment, [^().]*?\b)?[Pp]aras?\.\s+((?:[^()]|\([ivxlcdm]+\))*)\)/gi;
const number = /\d+(?:\.\d+)*(?:\([ivxlcdm]+\))?|\([ivxlcdm]+\)/gi;

export function articleCitationTokens(text) {
  const tokens = [];
  for (const match of text.matchAll(citation)) {
    const reference = match[1];
    const referenceStart = match.index + match[0].length - reference.length - 1;
    let parent;
    for (const item of reference.matchAll(number)) {
      const label = item[0].startsWith('(') ? parent && parent + item[0] : item[0];
      if (!label) continue;
      parent = label.split('(')[0];
      tokens.push({ label: label.toLowerCase(), text: item[0], start: referenceStart + item.index });
    }
  }
  return tokens;
}
