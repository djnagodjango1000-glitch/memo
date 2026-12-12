// A retry uses the revision ID again, so it writes the same conflict copy.
export function destination(note, remoteRevision) {
  return remoteRevision &&
    remoteRevision !== note.base &&
    remoteRevision !== note.edit
    ? "copy-" + note.edit
    : note.id;
}
