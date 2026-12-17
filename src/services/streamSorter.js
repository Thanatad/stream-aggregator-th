function audioPriority(stream) {
  const label = `${stream.audioType || ''} ${stream.name || ''} ${stream.title || ''}`;
  if (/พากย์ไทย/i.test(label)) return 0;
  if (/ซับไทย/i.test(label)) return 1;
  return 2;
}

function providerPriority(stream) {
  const name = String(stream.name || '');
  if (/^wowdrama\b/i.test(name)) return 0;
  return 1;
}

/**
 * Sort streams so Thai-dubbed ("พากย์ไทย") streams appear first, prioritizing wowdrama.
 */
export function sortStreams(streams) {
  return streams
    .map((stream, index) => ({
      stream,
      index,
      priority: audioPriority(stream),
      providerPriority: providerPriority(stream)
    }))
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        a.providerPriority - b.providerPriority ||
        a.index - b.index
    )
    .map(({ stream }) => {
      const { audioType, ...stremioStream } = stream;
      return stremioStream;
    });
}
