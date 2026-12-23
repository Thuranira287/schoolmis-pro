const FIREBASE_VERSION = '10.13.0';
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-app.js`);
const { getFirestore, collection, doc, getDocs, writeBatch } = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-firestore.js`);
const { getAuth, signInWithEmailAndPassword } = await import(`https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}/firebase-auth.js`);

export { collection, doc, getDocs, writeBatch };

// TODO: replace with your project's real config (see .env.example)
const firebaseConfig = {
  apiKey:            "YOUR_API_KEY",
  authDomain:        "YOUR_PROJECT.firebaseapp.com",
  projectId:         "YOUR_PROJECT_ID",
  storageBucket:     "YOUR_PROJECT.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId:             "YOUR_APP_ID"
};

export const firebaseApp = initializeApp(firebaseConfig);
export const firestoreDB = getFirestore(firebaseApp);
export const auth = getAuth(firebaseApp);

export let currentSchoolId = null;

export async function firebaseSignIn(email, password, schoolId) {
  try {
    await signInWithEmailAndPassword(auth, email, password);
    currentSchoolId = schoolId;
    return true;
  } catch {
    return false;
  }
}
