const options = document.getElementById('install-options');
const installButton = document.getElementById('install-app');
let installPrompt;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
});

installButton.addEventListener('click', async () => {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = undefined;
  installButton.hidden = true;
  try {
    await prompt.prompt();
  } catch (error) {
    console.warn('The browser could not show the installation prompt.', error);
  }
});

window.addEventListener('appinstalled', () => {
  options.hidden = true;
});

if (window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => {
    console.warn('Offline setup failed.', error);
  });
}
