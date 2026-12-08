// Utilities to clean assistant output for display and natural speech.

/** Remove model/audio control tokens that should never appear or be spoken. */
export function stripAudioMarkers(text: string): string {
    .replace(/<\|(?:speaker|audio|text|end|start|channel|meta)[^|]*\|>/gi, "")
    .replace(/<\|[^|]{1,64}\|>/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\\s{2,}/g, " ")
    .trim();
}

/** Strip markdown so TTS never reads asterisks, backticks or link syntax. */
export function speakableText(text: string): string {
  return stripAudioMarkers(text)
    .replace(/```[\s\S]*?```/g, " — code omitted — ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/[*_~]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** Split text into TTS-friendly chunks at sentence boundaries. */
export function splitForSpeech(text: string, max = 400): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const sentences = clean.match(/[^.!?\n]+[.!?]*\s*/g) ?? [clean];
  const chunks: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + sentence).length <= max) {
      current += sentence;
    } else {
      if (current.trim()) chunks.push(current.trim());
      if (sentence.length > max) {
        for (let i = 0; i < sentence.length; i += max) {
          chunks.push(sentence.slice(i, i + max).trim());
        }
        current = "";
      } else {
        current = sentence;
      }
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}
