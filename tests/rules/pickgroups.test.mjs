// Firestore rules tests for pick'em groups: members only, join with the invite code, leave, owner tools, group chat.
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, writeBatch, deleteDoc, collection, getDocs, query, where, serverTimestamp, Timestamp, arrayUnion } from "firebase/firestore";

let env;
before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-scoreline-pickgroups", firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8") } });
});
after(() => env?.cleanup());
const G = "abcdefghij12", CODE = "k3y9x2m4q7";
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (c) => {
    const db = c.firestore();
    for (const u of ["ann", "bob", "cat"]) { await setDoc(doc(db, "chatOk/" + u), { at: Timestamp.now() }); await setDoc(doc(db, "ages/" + u), { is13plus: true, at: Timestamp.now() }); }
    await setDoc(doc(db, "pickgroups/" + G), { name: "Sunday crew", owner: "ann", members: ["ann", "bob"], code: CODE, createdAt: Timestamp.now(), updatedAt: Timestamp.now() });
    await setDoc(doc(db, "pgcodes/" + CODE), { gid: G, name: "Sunday crew", owner: "ann" });
    await setDoc(doc(db, "pickgroups/" + G + "/rec/bob"), { w: 3, l: 1 });
  });
});
const as = (uid) => env.authenticatedContext(uid).firestore();
const join = (uid, code = CODE) => updateDoc(doc(as(uid), "pickgroups/" + G), { members: ["ann", "bob", uid], joined: code + ":" + uid, updatedAt: serverTimestamp() });
function create(uid, gid = "zyxwvutsrq98", code = "abcde12345", name = "My group") {
  const db = as(uid), b = writeBatch(db);
  b.set(doc(db, "pickgroups/" + gid), { name, owner: uid, members: [uid], code, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  b.set(doc(db, "pgcodes/" + code), { gid, name, owner: uid });
  return b.commit();
}
function say(uid, text) {
  const db = as(uid), b = writeBatch(db);
  b.set(doc(db, "gcLast/" + uid), { at: serverTimestamp() });
  b.set(doc(db, "pickgroups/" + G + "/msgs/m" + Math.random().toString(36).slice(2)), { from: uid, text, at: serverTimestamp() });
  return b.commit();
}

test("create a group with its invite code", () => assertSucceeds(create("cat")));
test("can't create a group owned by someone else", () => {
  const db = as("cat"), b = writeBatch(db);
  b.set(doc(db, "pickgroups/zyxwvutsrq98"), { name: "x", owner: "ann", members: ["ann"], code: "abcde12345", createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  b.set(doc(db, "pgcodes/abcde12345"), { gid: "zyxwvutsrq98", name: "x", owner: "ann" });
  return assertFails(b.commit());
});
test("name is 30 characters max", () => assertFails(create("cat", "zyxwvutsrq98", "abcde12345", "x".repeat(31))));
test("members can read their group", () => assertSucceeds(getDoc(doc(as("bob"), "pickgroups/" + G))));
test("outsiders can't read a group", () => assertFails(getDoc(doc(as("cat"), "pickgroups/" + G))));
test("list your own groups", () => assertSucceeds(getDocs(query(collection(as("bob"), "pickgroups"), where("members", "array-contains", "bob")))));
test("anyone signed in with the link can look up the code", () => assertSucceeds(getDoc(doc(as("cat"), "pgcodes/" + CODE))));
test("signed out can't look up a code", () => assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), "pgcodes/" + CODE))));
test("join with the code", () => assertSucceeds(join("cat")));
test("can't join with a wrong code", () => assertFails(join("cat", "wrongcode1")));
test("can't add someone else", () => assertFails(updateDoc(doc(as("cat"), "pickgroups/" + G), { members: ["ann", "bob", "dan"], joined: CODE + ":cat", updatedAt: serverTimestamp() })));
test("can't change the name while joining", () => assertFails(updateDoc(doc(as("cat"), "pickgroups/" + G), { members: ["ann", "bob", "cat"], joined: CODE + ":cat", name: "mine", updatedAt: serverTimestamp() })));
test("a member can leave", () => assertSucceeds(updateDoc(doc(as("bob"), "pickgroups/" + G), { members: ["ann"], updatedAt: serverTimestamp() })));
test("a member can't remove others", async () => {
  await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), "pickgroups/" + G), { members: ["ann", "bob", "cat"] }));
  await assertFails(updateDoc(doc(as("bob"), "pickgroups/" + G), { members: ["ann", "bob"], updatedAt: serverTimestamp() }));
});
test("the owner can remove someone", () => assertSucceeds(updateDoc(doc(as("ann"), "pickgroups/" + G), { members: ["ann"], updatedAt: serverTimestamp() })));
test("only the owner can delete the group", async () => {
  await assertFails(deleteDoc(doc(as("bob"), "pickgroups/" + G)));
  await assertSucceeds(deleteDoc(doc(as("ann"), "pickgroups/" + G)));
});
test("members can read the records", () => assertSucceeds(getDoc(doc(as("ann"), "pickgroups/" + G + "/rec/bob"))));
test("outsiders can't read the records", () => assertFails(getDoc(doc(as("cat"), "pickgroups/" + G + "/rec/bob"))));
test("nobody can write records (the worker does)", () => assertFails(setDoc(doc(as("bob"), "pickgroups/" + G + "/rec/bob"), { w: 99, l: 0 })));
test("members can chat", () => assertSucceeds(say("bob", "Lock of the week 🔒")));
test("outsiders can't chat", () => assertFails(say("cat", "hi")));
test("no links in group chat", () => assertFails(say("bob", "look at www.example.com")));
test("outsiders can't read the chat", () => assertFails(getDocs(collection(as("cat"), "pickgroups/" + G + "/msgs"))));
