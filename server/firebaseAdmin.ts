import admin from 'firebase-admin';
import { getFirestore } from 'firebase-admin/firestore';
import fs from 'fs';
import path from 'path';

const configPath = path.join(process.cwd(), 'firebase-applet-config.json');

let app: admin.app.App;
let dbInstance: admin.firestore.Firestore;
let authInstance: admin.auth.Auth;
let isInitialized = false;
let initPromise: Promise<void> | null = null;

export async function ensureInitialized() {
  if (isInitialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      if (!fs.existsSync(configPath)) {
        throw new Error('firebase-applet-config.json not found.');
      }

      const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      const projectId = firebaseConfig.projectId;
      const dbId = firebaseConfig.firestoreDatabaseId || '(default)';

      if (!projectId) {
        throw new Error('Project ID missing in firebase-applet-config.json');
      }

      // Initialize App if not already done
      if (admin.apps.length === 0) {
        console.log(`🔑 Initializing Firebase Admin for project: ${projectId}`);
        app = admin.initializeApp({
          credential: admin.credential.applicationDefault(),
          projectId: projectId
        });
      } else {
        app = admin.app();
      }

      authInstance = admin.auth(app);
      
      console.log(`📡 Targeting Firestore Database: ${dbId}`);
      dbInstance = getFirestore(app, dbId);

      // Verify connectivity once on startup
      try {
        await dbInstance.collection('_health_check_').doc('probe').get();
        console.log(`✅ Firestore connection verified for ${dbId}`);
        isInitialized = true;
      } catch (err: any) {
        console.error(`🚫 Firestore Connectivity Error on "${dbId}":`, err.message);
        
        if (dbId !== '(default)') {
          console.log('🔄 Attempting fallback to (default) database...');
          const fallbackDb = getFirestore(app, '(default)');
          try {
            await fallbackDb.collection('_health_check_').doc('probe').get();
            dbInstance = fallbackDb;
            console.log('✅ Fallback to (default) database successful');
            isInitialized = true;
          } catch (fallbackErr: any) {
            console.error('❌ Fallback failed:', fallbackErr.message);
            initPromise = null;
            throw new Error(`Permission Denied: Service account cannot access database ${dbId} or (default). Error: ${fallbackErr.message}`);
          }
        } else {
          initPromise = null;
          throw new Error(`Permission Denied: Service account cannot access project ${projectId}. Error: ${err.message}`);
        }
      }
    } catch (error: any) {
      console.error('❌ Failed to initialize Firebase Admin:', error.message);
      initPromise = null;
      throw error;
    }
  })();

  return initPromise;
}

// Initial call
ensureInitialized().catch(() => {});

export const db = new Proxy({} as admin.firestore.Firestore, {
  get(target, prop) {
    if (!dbInstance) {
      throw new Error(`Firestore not yet initialized. Please await ensureInitialized(). Accessing: ${String(prop)}`);
    }
    const value = (dbInstance as any)[prop];
    if (typeof value === 'function') {
      return value.bind(dbInstance);
    }
    return value;
  }
});

export const auth = new Proxy({} as admin.auth.Auth, {
  get(target, prop) {
    if (!authInstance) {
      throw new Error(`Auth not yet initialized. Please await ensureInitialized(). Accessing: ${String(prop)}`);
    }
    const value = (authInstance as any)[prop];
    if (typeof value === 'function') {
      return value.bind(authInstance);
    }
    return value;
  }
});

export { app };
