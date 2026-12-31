export function validarEmuladores(env) {
  const project = 'demo-express-entregas-browser';
  if (env.GCLOUD_PROJECT !== project ||
      (env.GOOGLE_CLOUD_PROJECT && env.GOOGLE_CLOUD_PROJECT !== project)) {
    throw Error('Inicie o navegador pelo projeto demo-express-entregas-browser.');
  }
  for (const key of ['FIREBASE_DATABASE_EMULATOR_HOST', 'FIREBASE_AUTH_EMULATOR_HOST']) {
    if (!/^(localhost|127\.0\.0\.1):[1-9]\d{0,4}$/.test(env[key] || '')) {
      throw Error('Emulador local obrigatório em ' + key);
    }
  }
}
