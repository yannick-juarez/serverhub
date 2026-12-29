import { app } from 'electron';

const en = {
  file: 'File', edit: 'Edit', view: 'View', go: 'Go', window: 'Window', help: 'Help',
  undo: 'Undo', redo: 'Redo', cut: 'Cut', copy: 'Copy', paste: 'Paste', pastePlain: 'Paste and match style', selectAll: 'Select all',
  back: 'Back', forward: 'Forward', home: 'Home', reload: 'Reload', hardReload: 'Reload without cache',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', zoomReset: 'Actual size', fullscreen: 'Full screen', devtools: 'Developer tools',
  close: 'Close window', quit: 'Quit Polarstar', about: 'About Polarstar', openInBrowser: 'Open in the browser', downloads: 'Open Downloads',
  minimize: 'Minimize', zoom: 'Zoom', front: 'Bring all to front', hide: 'Hide Polarstar', hideOthers: 'Hide others', showAll: 'Show all', services: 'Services',
  copyLink: 'Copy link', openLink: 'Open link in the browser', copyImage: 'Copy image', saveImage: 'Save image', learn: 'Add to dictionary', menu: 'Menu',
  leaveTitle: 'Leave this page?', leaveDetail: 'Changes you made may not be saved.', leave: 'Leave', stay: 'Stay',
  hungTitle: 'Polarstar is not responding', hungDetail: 'You can wait, or reload the page. Reloading loses unsaved changes.', wait: 'Wait',
  downloaded: 'Download complete', downloadFailed: 'Download failed',
  loading: 'Connecting…', slow: 'The connection is slow. Still trying…', retry: 'Try again', retrying: 'Trying again automatically',
  offlineTitle: 'You’re offline', offlineText: 'Check your network connection. Polarstar comes back by itself as soon as you’re online.',
  unreachableTitle: 'Polarstar can’t be reached', unreachableText: 'Your network works, but the server isn’t answering. It may be restarting.',
  maintenanceTitle: 'Polarstar is being updated', maintenanceText: 'It only takes a moment. The page opens by itself when the update is done.',
  crashedTitle: 'This page stopped working', crashedText: 'Reload it to continue. Your session is kept.',
  offlinePill: 'Offline', unreachablePill: 'Reconnecting…', maintenancePill: 'Server updating…', restoredPill: 'Back online',
};

const fr: typeof en = {
  file: 'Fichier', edit: 'Édition', view: 'Présentation', go: 'Aller', window: 'Fenêtre', help: 'Aide',
  undo: 'Annuler', redo: 'Rétablir', cut: 'Couper', copy: 'Copier', paste: 'Coller', pastePlain: 'Coller sans mise en forme', selectAll: 'Tout sélectionner',
  back: 'Précédent', forward: 'Suivant', home: 'Accueil', reload: 'Recharger', hardReload: 'Recharger sans le cache',
  zoomIn: 'Zoom avant', zoomOut: 'Zoom arrière', zoomReset: 'Taille réelle', fullscreen: 'Plein écran', devtools: 'Outils de développement',
  close: 'Fermer la fenêtre', quit: 'Quitter Polarstar', about: 'À propos de Polarstar', openInBrowser: 'Ouvrir dans le navigateur', downloads: 'Ouvrir les téléchargements',
  minimize: 'Réduire', zoom: 'Réduire/agrandir', front: 'Tout ramener au premier plan', hide: 'Masquer Polarstar', hideOthers: 'Masquer les autres', showAll: 'Tout afficher', services: 'Services',
  copyLink: 'Copier le lien', openLink: 'Ouvrir le lien dans le navigateur', copyImage: 'Copier l’image', saveImage: 'Enregistrer l’image', learn: 'Ajouter au dictionnaire', menu: 'Menu',
  leaveTitle: 'Quitter cette page ?', leaveDetail: 'Les modifications non enregistrées peuvent être perdues.', leave: 'Quitter', stay: 'Rester',
  hungTitle: 'Polarstar ne répond pas', hungDetail: 'Vous pouvez patienter ou recharger la page. Recharger perd les modifications non enregistrées.', wait: 'Patienter',
  downloaded: 'Téléchargement terminé', downloadFailed: 'Échec du téléchargement',
  loading: 'Connexion…', slow: 'La connexion est lente. Nouvel essai en cours…', retry: 'Réessayer', retrying: 'Nouvelle tentative automatique',
  offlineTitle: 'Vous êtes hors ligne', offlineText: 'Vérifiez votre connexion réseau. Polarstar revient tout seul dès que vous êtes en ligne.',
  unreachableTitle: 'Polarstar est injoignable', unreachableText: 'Votre réseau fonctionne, mais le serveur ne répond pas. Il redémarre peut-être.',
  maintenanceTitle: 'Mise à jour en cours', maintenanceText: 'Cela ne prend qu’un instant. La page s’ouvre toute seule une fois la mise à jour terminée.',
  crashedTitle: 'Cette page a cessé de fonctionner', crashedText: 'Rechargez-la pour continuer. Votre session est conservée.',
  offlinePill: 'Hors ligne', unreachablePill: 'Reconnexion…', maintenancePill: 'Mise à jour du serveur…', restoredPill: 'De retour en ligne',
};

export type Strings = typeof en;
/** Only after the app is ready: the locale is unknown before. */
export const getStrings = (): Strings => (app.getLocale().startsWith('fr') ? fr : en);
