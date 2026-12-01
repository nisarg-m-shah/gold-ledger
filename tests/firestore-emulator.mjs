// Isolated security rules integration test; NEVER point at a production project.
import assert from 'node:assert/strict';
import { initializeApp, deleteApp } from 'firebase/app';
import { getAuth, connectAuthEmulator, createUserWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, connectFirestoreEmulator, doc, getDocFromServer, setDoc, updateDoc, deleteDoc, serverTimestamp, terminate } from 'firebase/firestore';
const projectId='demo-gold-ledger-rules';
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Run this test with firebase emulators:exec.');
const [host,port]=process.env.FIRESTORE_EMULATOR_HOST.split(':');
const apps=[];
function client(name){
 const app=initializeApp({projectId,apiKey:'demo-key',authDomain:`${projectId}.firebaseapp.com`},name); const auth=getAuth(app),db=getFirestore(app);
 connectAuthEmulator(auth,`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}`,{disableWarnings:true});connectFirestoreEmulator(db,host,Number(port));apps.push({app,db});return {auth,db};
}
const denied=promise=>assert.rejects(promise,e=>e.code==='permission-denied');
try {
 const a=client('owner'),b=client('other'),anon=client('anon');
 const suffix=crypto.randomUUID();const owner=(await createUserWithEmailAndPassword(a.auth,`a-${suffix}@example.test`,'a long password 123')).user.uid;
 await createUserWithEmailAndPassword(b.auth,`b-${suffix}@example.test`,'a long password 123');
 const path=`users/${owner}/datasets/book-test`;
 const w={v:1,kv:1,kdf:'pbkdf2-sha256',iter:600000,salt:'A'.repeat(24),n:'A'.repeat(16),c:'A'.repeat(64)};
 const data={datasetId:'book-test',v:1,createdAt:123,wrappedKey:w,recoveryKey:w,keyFingerprint:'a'.repeat(64),revision:1};
 await denied(setDoc(doc(b.db,path),data)); await denied(setDoc(doc(anon.db,path),data));
 await denied(setDoc(doc(a.db,path),{...data,plaintext:'should not exist'}));
 await setDoc(doc(a.db,path),data);assert((await getDocFromServer(doc(a.db,path))).exists());
 await denied(getDocFromServer(doc(b.db,path)));await denied(getDocFromServer(doc(anon.db,path)));
 await denied(updateDoc(doc(a.db,path),{revision:3}));
 await denied(updateDoc(doc(a.db,path),{revision:2,keyFingerprint:'b'.repeat(64)}));
 await updateDoc(doc(a.db,path),{revision:2,wrappedKey:{...w,c:'B'.repeat(64)}});
 const eventPath=`${path}/events/event-test`; const ev={eventId:'event-test',v:1,kv:1,n:'A'.repeat(16),c:'ciphertext',serverTs:serverTimestamp()};
 await setDoc(doc(a.db,eventPath),ev);await denied(getDocFromServer(doc(b.db,eventPath)));await denied(updateDoc(doc(a.db,eventPath),{c:'other'}));await denied(deleteDoc(doc(a.db,eventPath)));await denied(deleteDoc(doc(a.db,path)));
 console.log('PASS owner-only access, exact wrapper schema, revision checks, immutable events, anonymous/other account denied');
} finally { await Promise.all(apps.map(async({app,db})=>{await terminate(db);await deleteApp(app)})); }
