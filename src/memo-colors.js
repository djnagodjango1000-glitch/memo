export const memoColors = {
  sky: "水色",
  honey: "はちみつ",
  leaf: "若草",
  coral: "コーラル",
  lavender: "藤色",
  cream: "生成り",
};

const palette = Object.keys(memoColors);

export function validMemoColor(value) {
  return Object.hasOwn(memoColors, value) ? value : "";
}

export function memoColor(note) {
  const saved = validMemoColor(note.color);
  if (saved) return saved;
  // Preserve recognizable colors for the example notes, including older installs.
  if (/^sample-[0-7]$/.test(note.id))
    return palette[Number(note.id.slice(7)) % palette.length];
  let hash = 0;
  for (let i = 0; i < note.id.length; i++) {
    hash = (Math.imul(hash, 31) + note.id.charCodeAt(i)) | 0;
  }
  return palette[(hash >>> 0) % palette.length];
}
