import { startSplash } from './curtain';

// Only the opening screen is in this file, so that it shows before the public pages are downloaded.
startSplash();
void import('../site');
