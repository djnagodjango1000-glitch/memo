import { inAndroidApp } from "./android.js";

export const reminderSounds = {
  standard: "端末の通知音",
  chime: "チャイム",
  bell: "ベル",
  silent: "音なし",
};

export function validReminder(value) {
  return value &&
    Number.isSafeInteger(value.at) &&
    value.at > 0 &&
    Object.hasOwn(reminderSounds, value.sound)
    ? {
        at: value.at,
        sound: value.sound,
        ...(["day", "week", "month"].includes(value.repeat)
          ? { repeat: value.repeat }
          : {}),
      }
    : null;
}

// Always calculate relative to the initial local date. Jan 31 → Feb 28 → Mar 31.
export function occurrence(r, from) {
  if (!r.repeat || r.at >= from) return r.at;
  const start = new Date(r.at),
    d = new Date(from);
  if (r.repeat === "month") {
    const month =
      (d.getFullYear() - start.getFullYear()) * 12 +
      d.getMonth() -
      start.getMonth();
    for (let i = month; i <= month + 1; i++) {
      const next = new Date(start);
      next.setMonth(start.getMonth() + i + 1, 0);
      next.setDate(Math.min(start.getDate(), next.getDate()));
      if (+next >= from) return +next;
    }
  }
  const stride = r.repeat === "week" ? 7 : 1;
  const midnight = (d) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const days =
    Math.floor((midnight(d) - midnight(start)) / 86400000 / stride) * stride;
  const next = new Date(start);
  next.setDate(start.getDate() + days);
  if (+next < from) next.setDate(next.getDate() + stride);
  return +next;
}
export function reminderRecords(notes, from) {
  return notes.flatMap((note) => {
    const reminder = validReminder(note.reminder);
    if (!reminder || note.trash) return [];
    return [
      {
        ...reminder,
        at: from === undefined ? reminder.at : occurrence(reminder, from),
        id: note.id,
        title: (
          note.title.trim() ||
          note.body.trim().split("\n")[0] ||
          "無題のメモ"
        ).slice(0, 120),
      },
    ];
  });
}

let previousSchedule;
export function updateAndroidAlarms(space, notes) {
  if (!inAndroidApp) return;
  const data = JSON.stringify({ space, reminders: reminderRecords(notes) });
  if (data !== previousSchedule && androidReminder("replace", data) === "ok")
    previousSchedule = data;
}

export function androidReminder(action, data = "") {
  return inAndroidApp
    ? window.prompt("tsuzuri-reminder:" + action, data)
    : null;
}

export function previewReminderSound(sound) {
  if (sound === "silent") return;
  if (inAndroidApp) androidReminder("preview", sound);
  else
    new Audio("/sounds/" + (sound === "bell" ? "bell" : "chime") + ".wav")
      .play()
      .catch(() => {});
}

export function localDateParts(at) {
  const dt = new Date(at);
  const pad = (n) => String(n).padStart(2, "0");
  return {
    date: [dt.getFullYear(), pad(dt.getMonth() + 1), pad(dt.getDate())].join(
      "-",
    ),
    time: pad(dt.getHours()) + ":" + pad(dt.getMinutes()),
  };
}
