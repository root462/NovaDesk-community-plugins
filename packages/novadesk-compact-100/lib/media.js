// Chat accepts replayed audio only as an input_audio part in wav or mp3.
// An assistant's server-owned audio id alone is not a replayable attachment.
export function chatAudioAttachment(audio, requestedFormat) {
  if (!audio || typeof audio !== "object" || typeof audio.data !== "string" || !audio.data) return null;
  const format = audio.format ?? requestedFormat;
  if (format !== "wav" && format !== "mp3") return null;
  return { type: "input_audio", input_audio: { data: audio.data, format } };
}
