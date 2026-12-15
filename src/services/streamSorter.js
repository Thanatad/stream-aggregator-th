function audioPriority(stream) {
  const label = `${stream.audioType || ''} ${stream.name || ''} ${stream.title || ''}`;
  if (/พากย์ไทย/i.test(label)) return 0;
  if (/ซับไทย/i.test(label)) return 1;
  return 2;
}

/**
 * Sort streams so Thai-dubbed ("พากย์ไทย") streams always appear first.
 */
export function sortStreams(streams) {
  return streams
    .map((stream, index) => ({ stream, index, priority: audioPriority(stream) }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(({ stream }) => {
      const { audioType, ...stremioStream } = stream;
      return stremioStream;
    });
}
