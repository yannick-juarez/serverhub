import path from 'path';

/** Where the platform keeps its database and local secrets (relative to the backend's working directory). */
export const STORAGE_DIR = path.resolve(process.cwd(), 'storage');
export const DB_FILE = path.join(STORAGE_DIR, 'app.db');
/** Assets space of Files: 3D models, images and other media uploaded to be used by apps (Globe models, icons…). */
export const ASSETS_DIR = path.join(STORAGE_DIR, 'assets');
