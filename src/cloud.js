import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  onAuthStateChanged,
  signOut,
} from "firebase/auth";
import {
  initializeFirestore,
  memoryLocalCache,
  collection,
  doc,
  getDocFromServer,
  setDoc,
  onSnapshot,
  runTransaction,
  Bytes,
} from "firebase/firestore";
import { db, all, content, scoped, blobFor } from "./data.js";
import { destination } from "./revision.js";

export function connect(config, onUser) {
  const app = initializeApp(config),
    auth = getAuth(app),
    fire = initializeFirestore(app, {
      localCache: memoryLocalCache(),
      ignoreUndefinedProperties: true,
    });
  onAuthStateChanged(auth, (u) => onUser(u, fire));
  return {
    login: () => signInWithPopup(auth, new GoogleAuthProvider()),
    loginEmail: (email, password) =>
      signInWithEmailAndPassword(auth, email, password),
    registerEmail: (email, password) =>
      createUserWithEmailAndPassword(auth, email, password),
    logout: () => signOut(auth),
  };
}
export function synchronize(fire, user, space, changed, status) {
  const root = doc(fire, "users", user.uid),
    notes = collection(root, "notes"),
    images = collection(root, "images"),
    versions = collection(root, "versions");
  let active = true,
    serial = Promise.resolve(),
    timer,
    accessError = "",
    quotaUntil = 0,
    needsRetry = false;
  const pendingRemote = new Map();
  const queue = (task) => {
    serial = serial
      .then(async () => {
        if (active) await task();
      })
      .catch((e) => {
        if (active) status("同期エラー：" + e.message);
      });
  };
  const imageRefs = (n) =>
    new Map([n, ...n.history].flatMap((s) => s.images).map((i) => [i.id, i]));
  async function unpack(data) {
    const history = [];
    for (const key of data.versions || []) {
      const cacheKey = scoped(space, "version-" + key);
      let snapshot = await db.get("prefs", cacheKey);
      if (!snapshot) {
        snapshot = (await getDocFromServer(doc(versions, key))).data();
        if (!snapshot) throw Error("履歴を取得できませんでした");
        await db.put("prefs", snapshot, cacheKey);
      }
      history.push(snapshot);
    }
    const n = {
      ...content(data),
      history,
      base: data.rev,
      edit: data.rev,
      dirty: false,
    };
    for (const [id] of imageRefs(n)) {
      if (await blobFor(space, id)) continue;
      const image = (await getDocFromServer(doc(images, id))).data();
      if (!image) throw Error("画像を取得できませんでした");
      await db.put(
        "images",
        new Blob([image.bytes.toUint8Array()], { type: image.type }),
        scoped(space, id),
      );
      await db.put("prefs", true, scoped(space, "uploaded-" + id));
    }
    return n;
  }
  async function pull(id, data) {
    const k = scoped(space, id),
      known = await db.get("notes", k);
    if (known?.dirty || known?.base === data.rev) return;
    const n = await unpack(data),
      tx = db.transaction("notes", "readwrite"),
      current = await tx.store.get(k);
    if (!current?.dirty) await tx.store.put(n, k);
    await tx.done;
  }
  async function push(n) {
    for (const [id] of imageRefs(n)) {
      const cacheKey = scoped(space, "uploaded-" + id);
      if (await db.get("prefs", cacheKey)) continue;
      const blob = await blobFor(space, id);
      if (!blob) throw Error("送信する画像が見つかりません");
      await setDoc(doc(images, id), {
        type: blob.type,
        bytes: Bytes.fromUint8Array(new Uint8Array(await blob.arrayBuffer())),
      });
      await db.put("prefs", true, cacheKey);
    }
    const refs = [];
    for (const snapshot of n.history) {
      const bytes = new TextEncoder().encode(JSON.stringify(content(snapshot)));
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const key = Array.from(hash, (n) => n.toString(16).padStart(2, "0")).join(
        "",
      );
      const cacheKey = scoped(space, "version-" + key);
      if (!(await db.get("prefs", cacheKey))) {
        await setDoc(doc(versions, key), content(snapshot));
        await db.put("prefs", snapshot, cacheKey);
      }
      refs.push(key);
    }
    const ref = doc(notes, n.id);
    const { prior, targetId, write } = await runTransaction(
      fire,
      async (tx) => {
        const snap = await tx.get(ref),
          prior = snap.data(),
          targetId = destination(n, prior?.rev);
        const write = { ...content(n), versions: refs, rev: n.edit };
        if (targetId !== n.id) {
          write.id = targetId;
          write.title = (n.title || "無題のメモ") + "（競合コピー）";
          write.trash = false;
        }
        tx.set(doc(notes, targetId), write);
        return { prior, targetId, write };
      },
    );
    const restored = targetId !== n.id ? await unpack(prior) : null;
    const tx = db.transaction("notes", "readwrite"),
      key = scoped(space, n.id),
      latest = await tx.store.get(key);
    if (latest) {
      if (restored) {
        await tx.store.put(
          {
            ...latest,
            id: targetId,
            title: write.title,
            trash: false,
            base: n.edit,
            dirty: latest.edit !== n.edit,
          },
          scoped(space, targetId),
        );
        await tx.store.put(restored, key);
      } else if (latest.base === n.base)
        await tx.store.put(
          { ...latest, base: n.edit, dirty: latest.edit !== n.edit },
          key,
        );
    }
    await tx.done;
  }
  async function flush() {
    if (!navigator.onLine) {
      status("オフライン");
      return;
    }
    if (Date.now() < quotaUntil) {
      status(
        "同期待ち：Firebaseの利用上限。端末の内容を保ち、後で再試行します",
      );
      return;
    }
    status("同期中");
    const overQuota = (e) => {
      if (e.code !== "resource-exhausted") return false;
      quotaUntil = Date.now() + 15 * 60 * 1000;
      status(
        "同期待ち：Firebaseの利用上限。端末の内容を保ち、後で再試行します",
      );
      needsRetry = true;
      return true;
    };
    const errors = [];
    for (const [id, data] of pendingRemote) {
      try {
        await pull(id, data);
        if (pendingRemote.get(id) === data) pendingRemote.delete(id);
      } catch (e) {
        if (overQuota(e)) return;
        errors.push(e.message);
      }
    }
    for (const n of (await all(space)).filter((n) => n.dirty)) {
      if (!active) return;
      try {
        await push(n);
      } catch (e) {
        if (overQuota(e)) return;
        errors.push((n.title || "無題のメモ") + "：" + e.message);
      }
    }
    if (active) {
      await changed();
      const dirty = (await all(space)).filter((n) => n.dirty).length;
      needsRetry = !!(dirty || pendingRemote.size || errors.length);
      status(
        accessError || errors.length
          ? "同期エラー：" + (accessError || errors[0])
          : firstServerSnapshot || pendingRemote.size || dirty
            ? "同期待ち" + (dirty ? " " + dirty + "件" : "")
            : "同期済み",
      );
    }
  }
  function schedule() {
    if (active) {
      clearTimeout(timer);
      timer = setTimeout(() => queue(flush), 1100);
    }
  }
  let firstServerSnapshot = true;
  const unsubscribe = onSnapshot(
    notes,
    { includeMetadataChanges: true },
    (snap) => {
      if (snap.metadata.fromCache) return;
      const docs = firstServerSnapshot
        ? snap.docs
        : snap.docChanges({ includeMetadataChanges: true }).map((ch) => ch.doc);
      firstServerSnapshot = false;
      for (const s of docs)
        if (!s.metadata.hasPendingWrites) pendingRemote.set(s.id, s.data());
      schedule();
    },
    (e) => {
      accessError = e.message;
      status("同期エラー：" + e.message);
    },
  );
  window.addEventListener("online", schedule);
  const retry = setInterval(() => {
    if (needsRetry && navigator.onLine && Date.now() >= quotaUntil) schedule();
  }, 60000);
  schedule();
  return {
    schedule,
    stop() {
      active = false;
      clearTimeout(timer);
      clearInterval(retry);
      unsubscribe();
      window.removeEventListener("online", schedule);
    },
  };
}
